const { beforeEach, describe, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
beforeEach((t) => {
  for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
    t.mock.method(lumine.shell, method, async () => {});
  t.mock.method(lumine.application, "openWindow", async () => {});
});

describe("Task commands in split editors", () => {
  let target, other;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("language-tasklist");
    await lumine.packages.activatePackage("tasklist-tools");
    target = await lumine.workspace.open();
    target.setGrammar(lumine.grammars.grammarForScopeName("text.tasklist"));
    target.setText("☐ first\n☐ second");
    target.setCursorBufferPosition([0, 0]);
    other = await lumine.workspace.open(undefined, { split: "right" });
    other.setGrammar(lumine.grammars.grammarForScopeName("text.tasklist"));
    other.setText("☐ other");
    assert.equal(lumine.workspace.getActiveTextEditor(), other);
  });

  afterEach(async () => {
    target?.destroy();
    other?.destroy();
    await lumine.fileWatchClient.settlePendingTeardown();
    target = other = null;
  });

  it("changes the task in the editor that dispatched the command", async () => {
    await lumine.commands.dispatch(target.getElement(), "tasklist-tools:set-as-done");
    assert.equal(target.getText(), "✔ first\n☐ second");
    assert.equal(other.getText(), "☐ other");
  });

  it("navigates the initiating tasklist while another grammar is active", async () => {
    other.setGrammar(lumine.grammars.nullGrammar);
    await lumine.commands.dispatch(target.getElement(), "tasklist-tools:go-to-next-todo");
    assert.equal(target.getCursorBufferPosition().row, 1);
    assert.equal(other.getCursorBufferPosition().row, 0);
  });

  it("declines a plain editor instead of modifying the active tasklist", async (t) => {
    target.setGrammar(lumine.grammars.nullGrammar);
    target.getElement().getComponent().updateSync();
    const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
    await lumine.commands.dispatch(target.getElement(), "tasklist-tools:set-as-done");
    assert.equal(target.getText(), "☐ first\n☐ second");
    assert.equal(other.getText(), "☐ other");
    assert.equal(
      lumine.commands.canDispatch(target.getElement(), "tasklist-tools:set-as-done"),
      false,
    );
    assert.equal(warning.mock.callCount(), 0);
  });

  it("does not redirect workspace dispatch into the active tasklist", async () => {
    await lumine.commands.dispatch(lumine.workspace.getElement(), "tasklist-tools:set-as-done");
    assert.equal(target.getText(), "☐ first\n☐ second");
    assert.equal(
      lumine.commands.canDispatch(lumine.workspace.getElement(), "tasklist-tools:set-as-done"),
      false,
    );
    assert.equal(other.getText(), "☐ other");
  });
  it("keeps navigation available on readonly tasklists without claiming editing shortcuts", () => {
    const element = target.getElement();
    assert.ok(
      lumine.keymaps.findKeyBindings({ target: element, command: "tasklist-tools:toggle-tick" })
        .length > 0,
    );
    element.setAttribute("readonly", "");
    assert.equal(lumine.commands.canDispatch(element, "tasklist-tools:go-to-next-tick"), true);
    assert.equal(lumine.commands.canDispatch(element, "tasklist-tools:toggle-tick"), false);
    assert.equal(
      lumine.keymaps.findKeyBindings({ target: element, command: "tasklist-tools:toggle-tick" })
        .length,
      0,
    );
  });
});
