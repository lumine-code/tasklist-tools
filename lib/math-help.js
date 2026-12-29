const { CompositeDisposable, Disposable, Range } = require("lumine");

function answer(range, tex, run) {
  // Hover and the dock may both materialize this immutable snapshot.
  return {
    range: Range.fromObject(range),
    contents: { render: () => lumine.tools.math.createElement(run, { tex, document }) },
  };
}

async function getHelp(editor, position, owner, requestSignal) {
  const buffer = editor.getBuffer();
  const revision = buffer.getTextRevision();
  const grammar = editor.getGrammar();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const signal = requestSignal
    ? AbortSignal.any([controller.signal, requestSignal])
    : controller.signal;
  const lease = new Disposable(abort);
  owner.add(lease);
  const subscriptions = new CompositeDisposable(
    lumine.config.onDidChange("tasklist-tools.previewEquations", abort),
    buffer.onDidChangeText(abort),
    editor.onDidChangeGrammar(abort),
    editor.onDidDestroy(abort),
  );
  const current = () =>
    !signal.aborted &&
    !editor.isDestroyed() &&
    editor.getBuffer() === buffer &&
    buffer.getTextRevision() === revision &&
    editor.getGrammar() === grammar;
  try {
    const formula = await editor.analyzeSyntax(
      require.resolve("./math-analysis"),
      "equationAtPosition",
      { position },
      { signal },
    );
    if (!formula || !current()) return null;

    const run = await lumine.tools.math.render(formula.tex, { signal });
    if (
      !current() ||
      !run.svg ||
      run.svg.length > 512 * 1024 ||
      run.svg.includes(" data-mjx-error=")
    )
      return null;
    return answer(formula.range, formula.tex, run);
  } catch (error) {
    if (!current() || error.code === "ERR_MATH_OUTPUT_LIMIT") return null;
    throw error;
  } finally {
    subscriptions.dispose();
    owner.remove(lease);
  }
}

module.exports = { getHelp };
