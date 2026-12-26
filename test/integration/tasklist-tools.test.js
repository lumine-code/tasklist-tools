const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const windowService = require("../helpers/window-service");
describe("tasklist-tools", () => {
  let workspaceElement, editor, editorElement, mainModule;

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    // Every command declines outside a tasklist, so exercise the same
    // Tree-sitter grammar that provides the production scope.
    await lumine.packages.activatePackage("language-tasklist");
    editor = await lumine.workspace.open("notes.tasklist");
    editorElement = lumine.views.getView(editor);

    // The package defers activation until one of its commands is dispatched.
    const activation = lumine.packages.activatePackage("tasklist-tools");
    lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
    mainModule = (await activation).mainModule;
    editor.setText("");
  });

  describe("command registration", () => {
    it("registers all task commands on text editors", () => {
      const commands = lumine.commands
        .findCommands({ target: editorElement })
        .map((command) => command.name);
      for (const name of [
        "tasklist-tools:toggle-tick",
        "tasklist-tools:set-as-high",
        "tasklist-tools:set-as-todo",
        "tasklist-tools:set-as-done",
        "tasklist-tools:set-as-fail",
        "tasklist-tools:set-as-info",
        "tasklist-tools:go-to-next-tick",
        "tasklist-tools:translate-markdown",
        "tasklist-tools:move-items-to-next-header",
        "tasklist-tools:move-items-to-last-header",
        "tasklist-tools:move-to-next-header",
        "tasklist-tools:move-to-previous-header",
        "tasklist-tools:move-to-last-header",
      ]) {
        assert.ok(commands.includes(name));
      }
    });

    it("keeps task commands unavailable on the workspace", () => {
      const commands = lumine.commands
        .findCommands({ target: workspaceElement })
        .map((command) => command.name);

      assert.ok(!commands.includes("tasklist-tools:toggle-tick"));
    });

    it("keeps task commands unavailable on a different grammar", async () => {
      const other = await lumine.workspace.open("notes.txt");
      other.setText("plain text\n");
      const warnings = [];
      lumine.notifications.onDidAddNotification((notification) => warnings.push(notification));

      lumine.commands.dispatch(other.getElement(), "tasklist-tools:set-as-done");

      assert.equal(other.getText(), "plain text\n");
      assert.equal(warnings.length, 0);
      assert.equal(
        lumine.commands.canDispatch(other.getElement(), "tasklist-tools:set-as-done"),
        false,
      );
    });
  });

  describe("middle-click toggling", () => {
    function targetLineFor(targetEditor) {
      const targetElement = lumine.views.getView(targetEditor);
      targetElement.getComponent().updateSync();
      return targetElement.querySelector(".line[data-screen-row]");
    }

    function middleClick(testContext, target) {
      mainModule.eventHandler({
        which: 2,
        target,
        stopPropagation: testContext.mock.fn(),
      });
    }

    it("acts only on a non-mini tasklist editor", async (testContext) => {
      editor.setText("☐ task");
      const mutate = testContext.mock.method(mainModule, "tickMutate", () => {});

      middleClick(testContext, targetLineFor(editor));
      assert.equal(mutate.mock.callCount(), 1);

      const plainEditor = await lumine.workspace.open("notes.txt");
      plainEditor.setText("plain text");
      mutate.mock.resetCalls();
      middleClick(testContext, targetLineFor(plainEditor));
      assert.equal(mutate.mock.callCount(), 0);

      const miniEditor = lumine.workspace.buildTextEditor({ mini: true });
      miniEditor.setGrammar(editor.getGrammar());
      const miniElement = lumine.views.getView(miniEditor);
      const fakeLine = document.createElement("div");
      fakeLine.className = "line";
      fakeLine.dataset.screenRow = "0";
      miniElement.appendChild(fakeLine);
      mutate.mock.resetCalls();
      middleClick(testContext, fakeLine);
      assert.equal(mutate.mock.callCount(), 0);
      miniEditor.destroy();
      plainEditor.destroy();
    });
  });

  describe("tasklist-tools:toggle-tick", () => {
    it("inserts a todo tick on an unticked line", () => {
      editor.setText("  task\n");
      editor.setCursorBufferPosition([0, 3]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.lineTextForBufferRow(0), "  ☐ task");
      assert.equal(editor.getSelectedText(), "");
      assert.deepEqual(editor.getCursorBufferPosition().toArray(), [0, 5]);
    });

    it("leaves an empty selection after inserting a tick", () => {
      editor.setText("task");
      editor.setCursorBufferPosition([0, 2]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.getSelectedText(), "");
      assert.deepEqual(editor.getCursorBufferPosition().toArray(), [0, 4]);
    });

    it("inserts a tick on an empty final line without selecting it", () => {
      editor.setText("task\n");
      editor.setCursorBufferPosition([1, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.getText(), "task\n☐ ");
      assert.equal(editor.getSelectedText(), "");
      assert.deepEqual(editor.getCursorBufferPosition().toArray(), [1, 2]);
    });

    it("inserts a tick into an empty file without selecting it", () => {
      editor.setText("");
      editor.setCursorBufferPosition([0, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.getText(), "☐ ");
      assert.equal(editor.getSelectedText(), "");
      assert.deepEqual(editor.getCursorBufferPosition().toArray(), [0, 2]);
    });

    it("keeps every cursor empty when inserting ticks at multiple rows including EOF", () => {
      editor.setText("one\ntwo\n");
      editor.setCursorBufferPosition([0, 1]);
      editor.addCursorAtBufferPosition([1, 1]);
      editor.addCursorAtBufferPosition([2, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.getText(), "☐ one\n☐ two\n☐ ");
      assert.equal(
        editor.getSelections().every((selection) => selection.isEmpty()),
        true,
      );
      assert.deepEqual(
        editor.getCursorBufferPositions().map((point) => point.toArray()),
        [
          [0, 3],
          [1, 3],
          [2, 2],
        ],
      );
    });

    it("restores a clean cursor when undoing and redoing an EOF insertion", () => {
      editor.setText("task\n");
      editor.setCursorBufferPosition([1, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      editor.undo();
      assert.equal(editor.getText(), "task\n");
      assert.equal(editor.getSelectedText(), "");
      assert.deepEqual(editor.getCursorBufferPosition().toArray(), [1, 0]);
      editor.redo();
      assert.equal(editor.getText(), "task\n☐ ");
      assert.equal(editor.getSelectedText(), "");
      assert.deepEqual(editor.getCursorBufferPosition().toArray(), [1, 2]);
    });

    it("cycles todo -> done -> fail -> todo", () => {
      editor.setText("☐ task\n");
      editor.setCursorBufferPosition([0, 3]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.lineTextForBufferRow(0), "✔ task");
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.lineTextForBufferRow(0), "✘ task");
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.lineTextForBufferRow(0), "☐ task");
    });

    it("does not select text when the cursor touches an existing tick", () => {
      for (const { text, column } of [
        { text: "☐ task", column: 0 },
        { text: "☐ task", column: 1 },
        { text: "☐ task", column: 2 },
        { text: "☐", column: 0 },
        { text: "☐", column: 1 },
      ]) {
        editor.setText(text);
        editor.setCursorBufferPosition([0, column]);
        lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
        assert.equal(editor.getSelectedText(), "");
        assert.deepEqual(editor.getCursorBufferPosition().toArray(), [0, column]);
      }
    });

    it("toggles every line of a multi-line selection", () => {
      editor.setText("☐ one\n▷ two\n• three\n");
      editor.setSelectedBufferRange([
        [0, 0],
        [2, 7],
      ]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.getText(), "✔ one\n✔ two\n✔ three\n");
    });

    it("includes the final row of a selection at EOF without a trailing newline", () => {
      editor.setText("☐ one\n☐ two");
      editor.setSelectedBufferRange([
        [0, 0],
        [1, 5],
      ]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.getText(), "✔ one\n✔ two");
    });

    it("recognizes ticks after tab and mixed indentation", () => {
      editor.setText("\t☐ one\n \t ✔ two\n");
      editor.setSelectedBufferRange([
        [0, 0],
        [1, 6],
      ]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:toggle-tick");
      assert.equal(editor.getText(), "\t✔ one\n \t ✘ two\n");
    });
  });

  describe("set-as commands", () => {
    it("sets the tick to the requested symbol", () => {
      const cases = [
        ["set-as-high", "▷"],
        ["set-as-todo", "☐"],
        ["set-as-done", "✔"],
        ["set-as-fail", "✘"],
        ["set-as-info", "•"],
      ];
      for (const [command, symbol] of cases) {
        editor.setText("☐ task\n");
        editor.setCursorBufferPosition([0, 3]);
        lumine.commands.dispatch(editorElement, `tasklist-tools:${command}`);
        assert.equal(editor.lineTextForBufferRow(0), `${symbol} task`);
      }
    });

    it("inserts the requested symbol on an unticked line", () => {
      editor.setText("task\n");
      editor.setCursorBufferPosition([0, 2]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:set-as-fail");
      assert.equal(editor.lineTextForBufferRow(0), "✘ task");
    });
  });

  describe("tasklist-tools:go-to-next-tick", () => {
    it("moves the cursor to the next tick below", () => {
      editor.setText("☐ one\ntext\n✔ two\n");
      editor.setCursorBufferPosition([0, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:go-to-next-tick");
      assert.equal(editor.getCursorBufferPosition().row, 2);
    });

    it("wraps around to the first tick", () => {
      editor.setText("☐ one\ntext\n✔ two\n");
      editor.setCursorBufferPosition([2, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:go-to-next-tick");
      assert.equal(editor.getCursorBufferPosition().row, 0);
    });

    it("filters by tick type", () => {
      editor.setText("☐ one\n✘ two\n☐ three\n");
      editor.setCursorBufferPosition([0, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:go-to-next-todo");
      assert.equal(editor.getCursorBufferPosition().row, 2);
    });

    it("finds ticks after tab and mixed indentation", () => {
      editor.setText("☐ one\n\t✔ two\n \t ☐ three\n");
      editor.setCursorBufferPosition([0, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:go-to-next-tick");
      assert.equal(editor.getCursorBufferPosition().row, 1);
      lumine.commands.dispatch(editorElement, "tasklist-tools:go-to-next-todo");
      assert.equal(editor.getCursorBufferPosition().row, 2);
    });
  });

  describe("tasklist-tools:translate-markdown", () => {
    it("converts markdown checkboxes and bullets to tasklist symbols", () => {
      editor.setText("- [ ] open\n- [x] closed\n* [X] upper\n- plain\n");
      lumine.commands.dispatch(editorElement, "tasklist-tools:translate-markdown");
      assert.equal(editor.getText(), "☐ open\n✔ closed\n✔ upper\n• plain\n");
    });

    it("preserves indentation", () => {
      editor.setText("  - [ ] nested\n");
      lumine.commands.dispatch(editorElement, "tasklist-tools:translate-markdown");
      assert.equal(editor.getText(), "  ☐ nested\n");
    });
  });

  describe("header navigation", () => {
    beforeEach(() => {
      editor.setText("First:\n☐ one\nSecond:\n☐ two\n☐ three\n");
    });

    it("uses the shared language scroll zone for task and header destinations", () => {
      lumine.config.set("editor.scrollZone", [20, 70], {
        scopeSelector: ".text.tasklist",
      });
      const requests = [];
      const subscription = editor.onDidRequestAutoscroll((request) => requests.push(request));
      try {
        for (const command of [
          "tasklist-tools:go-to-next-tick",
          "tasklist-tools:move-to-next-header",
          "tasklist-tools:move-to-previous-header",
          "tasklist-tools:move-to-last-header",
        ]) {
          editor.setCursorBufferPosition([1, 0]);
          lumine.commands.dispatch(editorElement, command);
          assert.deepEqual(requests.at(-1).options.mode, [20, 70]);
        }
      } finally {
        subscription.dispose();
      }
    });

    it("moves the cursor to the next header", () => {
      editor.setCursorBufferPosition([1, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:move-to-next-header");
      assert.equal(editor.getCursorBufferPosition().row, 2);
    });

    it("moves the cursor to the previous header", () => {
      editor.setCursorBufferPosition([3, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:move-to-previous-header");
      assert.equal(editor.getCursorBufferPosition().row, 2);
    });

    it("moves the cursor to the last header", () => {
      editor.setCursorBufferPosition([0, 0]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:move-to-last-header");
      assert.equal(editor.getCursorBufferPosition().row, 2);
    });

    it("moves selected items below the next header", () => {
      editor.setCursorBufferPosition([1, 2]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:move-items-to-next-header");
      assert.equal(editor.getText(), "First:\nSecond:\n☐ one\n☐ two\n☐ three\n");
    });

    it("moves selected items below the last header", () => {
      editor.setCursorBufferPosition([1, 2]);
      lumine.commands.dispatch(editorElement, "tasklist-tools:move-items-to-last-header");
      assert.equal(editor.getText(), "First:\nSecond:\n☐ one\n☐ two\n☐ three\n");
    });
  });

  describe("status bar integration", () => {
    it("adds a left tile through the status-bar service", () => {
      const tiles = [];
      const statusBar = {
        addLeftTile(tile) {
          tiles.push(tile);
          return { destroy() {}, getItem: () => tile.item };
        },
      };
      mainModule.consumeStatusBar(windowService(statusBar));
      assert.equal(tiles.length, 1);
      assert.equal(tiles[0].item.element.classList.contains("tasklist-status"), true);
      mainModule.deactivateStatusBar();
    });

    it("counts ticks of each type", () => {
      mainModule.consumeStatusBar(windowService({ addLeftTile: () => ({ destroy() {} }) }));
      const status = mainModule.tasklistStatus;
      status.editor = editor;
      editor.setText("▷ a\n☐ b\n☐ c\n✔ d\n✘ e\n• f\n• g\n");
      status.update();
      const counts = status.ticks.map((el) => el.count);
      assert.deepEqual(counts, [1, 2, 1, 1, 2]);
      mainModule.deactivateStatusBar();
    });

    it("counts ticks after tab and mixed indentation", () => {
      mainModule.consumeStatusBar(windowService({ addLeftTile: () => ({ destroy() {} }) }));
      const status = mainModule.tasklistStatus;
      status.editor = editor;
      editor.setText("\t▷ a\n \t ☐ b\n\t✔ c\n \t✘ d\n\t • e\n");
      status.update();
      const counts = status.ticks.map((el) => el.count);
      assert.deepEqual(counts, [1, 1, 1, 1, 1]);
      mainModule.deactivateStatusBar();
    });
  });
});
