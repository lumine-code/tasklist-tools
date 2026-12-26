const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("tasklist status window context", () => {
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("language-tasklist");
    await lumine.packages.activatePackage("status-bar");
    await lumine.packages.activatePackage("tasklist-tools");
    lumine.config.set("tasklist-tools.statusBar", true);
  });

  afterEach(async () => {
    await lumine.workspace.discardEditorWindows();
  });

  it("counts and navigates each window's tasklist independently", async (t) => {
    const workspace = lumine.workspace;
    const main = workspace.getMainWindow();
    const editor = await workspace.open();
    const grammar = lumine.grammars.grammarForScopeName("text.tasklist");
    editor.setGrammar(grammar);
    editor.setText("☐ first\n☐ second");
    const extra = await workspace.openEditorWindow({ show: false });
    const other = workspace.buildTextEditor();
    other.setGrammar(grammar);
    other.setText("☐ third");
    extra.getEditorContainer().getActivePane().activateItem(other, { activatePane: true });
    const local = main.getElement().querySelector(".tasklist-status");
    const remote = extra.getElement().querySelector(".tasklist-status");
    assert.equal(local.ownerDocument, main.getDocument());
    assert.equal(remote.ownerDocument, extra.getDocument());
    await conditionPromise(() => local.querySelector("#todo-counter").count === 2);
    assert.equal(local.querySelector("#todo-counter").count, 2);
    assert.equal(remote.querySelector("#todo-counter").count, 1);
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});
    local.onmouseup({ which: 1 });
    assert.deepEqual(
      dispatch.mock.calls.map((call) => call.arguments),
      [[editor.getElement(), "tasklist-tools:go-to-next-tick"]],
    );
    dispatch.mock.resetCalls();
    remote.onmouseup({ which: 2 });
    assert.deepEqual(
      dispatch.mock.calls.map((call) => call.arguments),
      [[other.getElement(), "tasklist-tools:toggle-tick"]],
    );
  });
});
