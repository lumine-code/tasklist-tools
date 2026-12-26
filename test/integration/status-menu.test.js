const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Tasklist status action menu", () => {
  let editor, tile;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("language-tasklist");
    await lumine.packages.activatePackage("status-bar");
    await lumine.packages.activatePackage("tasklist-tools");
    editor = await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.tasklist"));
    editor.setText("☐ first\n☐ second");
    editor.getElement().focus();
    tile = lumine.workspace.getElement().querySelector(".tasklist-status");
    await conditionPromise(() => tile.querySelector("#todo-counter").count === 2);
  });
  afterEach(async () => {
    await lumine.workspace.discardEditorWindows();
    await lumine.packages.deactivatePackage("tasklist-tools");
  });
  it("offers every gesture, specific task states, and navigation by type", (t) => {
    const menu = lumine.contextMenu.templateForElement(tile);
    assert.equal(menu[0].command, "tasklist-tools:go-to-next-tick");
    assert.equal(menu[1].command, "tasklist-tools:toggle-tick");
    const [tooltip] = lumine.tooltips.findTooltips(tile);
    assert.equal(tooltip.getTitle(), "Task counts. Click to go to the next task.");
    assert.equal(
      ((item) => item.size ?? item.length ?? Object.keys(item).length)(
        menu.find((item) => item.label === "Go to Next").submenu,
      ),
      5,
    );
    assert.equal(
      ((item) => item.size ?? item.length ?? Object.keys(item).length)(
        menu.find((item) => item.label === "Set Task State").submenu,
      ),
      5,
    );
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});
    tile.dispatchEvent(new MouseEvent("mouseup", { button: 2, bubbles: true }));
    lumine.contextMenu.templateForElement(tile);
    assert.equal(dispatch.mock.callCount(), 0);
    tile.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));
    tile.dispatchEvent(new MouseEvent("mouseup", { button: 1 }));
    assert.deepEqual(
      dispatch.mock.calls.map((call) => call.arguments),
      [
        [editor.getElement(), "tasklist-tools:go-to-next-tick"],
        [editor.getElement(), "tasklist-tools:toggle-tick"],
      ],
    );
  });
  it("acts on the tasklist of the window owning the menu", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    const other = lumine.workspace.buildTextEditor();
    other.setGrammar(editor.getGrammar());
    other.setText("☐ remote");
    extra.getEditorContainer().getActivePane().activateItem(other, { activatePane: true });
    other.getElement().focus();
    const remoteTile = extra.getElement().querySelector(".tasklist-status");
    remoteTile.dispatchEvent(new MouseEvent("mouseup", { button: 1 }));
    assert.equal(other.getText(), "✔ remote");
    assert.equal(editor.getText(), "☐ first\n☐ second");
    const keys = lumine.keymaps.add(
      "tasklist-status-owner-spec",
      {
        'lumine-text-editor[data-menu-owner="remote"]': {
          "ctrl-alt-1": "tasklist-tools:toggle-tick",
        },
      },
      100,
    );
    other.getElement().setAttribute("data-menu-owner", "remote");
    try {
      assert.equal(
        lumine.contextMenu.templateForElement(remoteTile)[1].keyBindingLabel,
        process.platform === "darwin" ? "⌃⌥1" : "Ctrl+Alt+1",
      );
      assert.equal(
        lumine.contextMenu.templateForElement(tile)[1].keyBindingLabel,
        process.platform === "darwin" ? "⌘K T" : "Ctrl+K T",
      );
    } finally {
      keys.dispose();
    }
  });
  it("shows the owned task shortcuts, including nested states, only for a tasklist", async () => {
    const menu = lumine.contextMenu.templateForElement(tile);
    const alt = process.platform === "darwin" ? "⌥" : "Alt+";
    assert.equal(menu[1].keyBindingLabel, process.platform === "darwin" ? "⌘K T" : "Ctrl+K T");
    assert.deepEqual(
      menu
        .find((item) => item.label === "Set Task State")
        .submenu.map((item) => item.keyBindingLabel),
      [
        `${alt}/`,
        `${alt}*`,
        process.platform === "darwin" ? "⌥⇧=" : "Alt+Shift+=",
        `${alt}-`,
        `${alt}.`,
      ],
    );
    const popup = lumine.contextMenu.show(tile, menu);
    try {
      assert.equal(popup.rootList.items[1].keystrokeElement.textContent, menu[1].keyBindingLabel);
      const submenu = popup.openSubmenu(
        popup.rootList.items.find((item) => item.template.label === "Set Task State"),
      );
      assert.deepEqual(
        submenu.items.map((item) => item.keystrokeElement.textContent),
        [
          `${alt}/`,
          `${alt}*`,
          process.platform === "darwin" ? "⌥⇧=" : "Alt+Shift+=",
          `${alt}-`,
          `${alt}.`,
        ],
      );
    } finally {
      popup.close();
    }
    await lumine.packages.activatePackage("language-text");
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.plain"));
    await editor.getElement().getNextUpdatePromise();
    assert.equal(lumine.contextMenu.templateForElement(tile)[1].keyBindingLabel, undefined);
    const preview = document.createElement("div");
    preview.tabIndex = -1;
    await lumine.workspace.open({
      getTitle: () => "Preview",
      element: preview,
    });
    preview.focus();
    assert.equal(lumine.contextMenu.templateForElement(tile)[1].keyBindingLabel, undefined);
  });
  it("disposes the menu and mouse listeners", async (t) => {
    await lumine.packages.deactivatePackage("tasklist-tools");
    const dispatch = t.mock.method(lumine.commands, "dispatch", () => {});
    tile.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));
    assert.equal(dispatch.mock.callCount(), 0);
    assert.deepEqual(lumine.contextMenu.templateForElement(tile), []);
  });
});
