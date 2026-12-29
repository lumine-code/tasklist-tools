const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { Point } = require("lumine");

describe("Tasklist equation help", () => {
  let editor, provider;

  beforeEach(async () => {
    await lumine.packages.activatePackage("language-tasklist");
    const { mainModule } = await lumine.packages.activatePackage("tasklist-tools");
    editor = await lumine.workspace.open("notes.tasklist");
    provider = mainModule.provideContextHelp();
  });

  afterEach(() => editor.destroy());

  const help = (column, row = 0, signal) =>
    provider.getHelp(editor, new Point(row, column), { signal });

  it("delivers bounded, independent hover and panel snapshots through the help registry", async (t) => {
    const docs = (await lumine.packages.activatePackage("documentation-view")).mainModule;
    const registry = docs.provideContextHelpRegistry();
    const prefix = "☐ Compare 🌕 ";
    const tex = "\\mathbb{R} + x^2";
    const text = "Title:\r\n" + prefix + "$" + tex + "$ and $y$\r\n";
    editor.setText(text);
    await editor.whenGrammarSettled();
    const render = t.mock.method(lumine.tools.math, "render");
    const result = await registry.request(editor, [1, prefix.length + 2]);
    assert.deepEqual(result.range.serialize(), [
      [1, prefix.length],
      [1, prefix.length + tex.length + 2],
    ]);
    const hover = await registry.render(result, { autoWidth: true });
    const panel = await registry.render(result);
    t.after(() => panel.dispose());
    assert.notEqual(hover.element, panel.element);
    const getFormula = (view) => view.element.querySelector(".lumine-math-inline");
    assert.notEqual(getFormula(hover), getFormula(panel));
    assert.equal(getFormula(hover).dataset.tex, tex);
    hover.dispose();
    assert.ok(getFormula(panel).querySelector("svg path"));
    assert.equal(getFormula(panel).querySelector("[data-mjx-error]"), null);
    assert.equal(render.mock.callCount(), 1);
    assert.equal(editor.getText(), text);
  });

  it("accepts only nonempty math tokens, including their delimiters", async (t) => {
    editor.setText(
      ["☐ $x$ $y$", "☐ $$", "☐ `$x$`", "☐ *$x$*", "✔ $x$", "✘ $x$", "☐ $x", "☐ $ x $"].join("\n"),
    );
    await editor.whenGrammarSettled();
    const render = t.mock.method(lumine.tools.math, "render", async () => ({ svg: "<svg/>" }));
    for (let row = 1; row <= 7; row++) assert.equal(await help(3, row), null);
    assert.equal(await help(5), null);
    assert.equal(render.mock.callCount(), 0);
    for (const column of [2, 3, 4])
      assert.deepEqual((await help(column)).range.serialize(), [
        [0, 2],
        [0, 5],
      ]);
    assert.deepEqual((await help(7)).range.serialize(), [
      [0, 6],
      [0, 9],
    ]);
    assert.deepEqual(
      render.mock.calls.map(({ arguments: [tex] }) => tex),
      ["x", "x", "x", "y"],
    );
  });

  it("avoids a syntax lookup on ordinary lines and reads only the formula on long ones", async (t) => {
    const long = "☐ " + "x".repeat(8192) + " ";
    editor.setText("☐ ordinary\n" + long + "$k$\n☐ $" + "x".repeat(4097) + "$\n");
    await editor.whenGrammarSettled();
    const analyze = t.mock.method(editor, "analyzeSyntax");
    const render = t.mock.method(lumine.tools.math, "render", async () => ({ svg: "<svg/>" }));
    assert.equal(await help(3), null);
    assert.equal(await help(3, 1, AbortSignal.abort()), null);
    assert.equal(analyze.mock.callCount(), 0);
    const line = t.mock.method(editor, "lineTextForBufferRow");
    const text = t.mock.method(editor, "getText");
    assert.equal(await help(4, 2), null);
    assert.ok(await help(long.length + 1, 1));
    assert.equal(render.mock.callCount(), 1);
    assert.equal(render.mock.calls[0].arguments[0], "k");
    assert.equal(line.mock.callCount(), 0);
    assert.equal(text.mock.callCount(), 0);
  });

  it("drops obsolete syntax replies before calling MathJax", async (t) => {
    editor.setText("☐ $x$");
    const { promise, resolve } = Promise.withResolvers();
    const analyze = t.mock.method(editor, "analyzeSyntax", () => promise);
    const render = t.mock.method(lumine.tools.math, "render");
    const pending = help(3);
    editor.setGrammar(lumine.grammars.nullGrammar);
    assert.equal(analyze.mock.calls[0].arguments[3].signal.aborted, true);
    resolve({ tex: "x" });
    assert.equal(await pending, null);
    assert.equal(await help(3), null);
    assert.equal(render.mock.callCount(), 0);
  });

  it("cancels a pending lookup when previews are disabled and avoids further syntax requests", async (t) => {
    editor.setText("☐ $x$");
    const key = "tasklist-tools.previewEquations";
    t.after(() => lumine.config.unset(key));
    const { promise, resolve } = Promise.withResolvers();
    const analyze = t.mock.method(editor, "analyzeSyntax", () => promise);
    const render = t.mock.method(lumine.tools.math, "render");
    const pending = help(3);
    lumine.config.set(key, false);
    assert.ok(analyze.mock.calls[0].arguments[3].signal.aborted);
    assert.equal(await help(3), null);
    assert.equal(analyze.mock.callCount(), 1);
    lumine.config.set(key, true);
    resolve({ tex: "x" });
    assert.equal(await pending, null);
    assert.equal(render.mock.callCount(), 0);
  });

  it("keeps simultaneous requests independent and cancels work on changes and deactivation", async (t) => {
    editor.setText("☐ $x$");
    await editor.whenGrammarSettled();
    let started;
    t.mock.method(lumine.tools.math, "render", (_, { signal }) => {
      const job = Promise.withResolvers();
      started.resolve({ ...job, signal });
      return job.promise;
    });
    const submit = async (signal) => {
      started = Promise.withResolvers();
      const result = help(3, 0, signal);
      const request = await Promise.race([started.promise, result]);
      assert.ok(request?.signal);
      return { ...request, result };
    };
    const controller = new AbortController();
    const hover = await submit(controller.signal);
    const panel = await submit();
    controller.abort();
    assert.ok(hover.signal.aborted);
    assert.ok(!panel.signal.aborted);
    const reply = { svg: "<svg/>" };
    hover.resolve(reply);
    panel.resolve(reply);
    assert.equal(await hover.result, null);
    assert.ok(await panel.result);
    const old = await submit();
    editor.setText("☐ $y$");
    assert.ok(old.signal.aborted);
    old.resolve(reply);
    assert.equal(await old.result, null);
    const last = await submit();
    await lumine.packages.deactivatePackage("tasklist-tools");
    assert.ok(last.signal.aborted);
    last.resolve(reply);
    assert.equal(await last.result, null);
    assert.equal(await help(3), null);
  });

  it("declines malformed TeX and oversized preview results", async (t) => {
    editor.setText("☐ $\\frac{a}$");
    await editor.whenGrammarSettled();
    assert.equal(await help(3), null);
    t.mock.method(lumine.tools.math, "render", async () => ({ svg: "a".repeat(512 * 1024 + 1) }));
    assert.equal(await help(3), null);
  });
});
