const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("source-backed tasklist commands", () => {
  let editor, main, buffer;
  const prefix = "x".repeat(1024 * 1024 + 1) + "\n";
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-tasklist");
    main = (await lumine.packages.activatePackage("tasklist-tools")).mainModule;
    editor = await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.tasklist"));
    editor.displayLayer.reset({ softWrapColumn: Infinity });
    buffer = editor.getBuffer();
  });
  afterEach(async () => {
    editor.destroy();
    await lumine.packages.deactivatePackage("tasklist-tools");
  });

  it("finishes tracked source edits after its own cancellation observers run", async (testContext) => {
    const original = prefix + "- [ ] one\n* [x] two\n";
    editor.setText(original);
    let calls = 0;
    const layer = buffer.addMarkerLayer({
      trackRanges(entries) {
        calls++;
        return entries.map(({ id }) => ({ id, range: buffer.getRange() }));
      },
    });
    layer.markRange(buffer.getRange(), { invalidate: "never" });
    const errors = testContext.mock.method(lumine.notifications, "addError", () => {});
    buffer.clearUndoStack();
    await main.translate();
    assert.equal(buffer.getTextSnapshot().slice(prefix.length), "☐ one\n✔ two\n");
    assert.equal(calls, 2);
    assert.equal(errors.mock.callCount(), 0);
    editor.undo();
    assert.equal(editor.getText(), original);
    assert.equal(buffer.undo(), false);

    editor.setText(prefix + "    one\n    two\n");
    editor.setSelectedBufferRanges([
      [
        [1, 5],
        [1, 5],
      ],
      [
        [2, 2],
        [2, 2],
      ],
    ]);
    buffer.clearUndoStack();
    await main.task("✔");
    assert.equal(buffer.getTextSnapshot().slice(prefix.length), "    ✔ one\n    ✔ two\n");
    assert.deepEqual(
      editor.getCursorBufferPositions().map((item) => item.serialize()),
      [
        [1, 7],
        [2, 2],
      ],
    );
    editor.undo();
    assert.equal(buffer.getTextSnapshot().slice(prefix.length), "    one\n    two\n");
    assert.deepEqual(
      editor.getCursorBufferPositions().map((item) => item.serialize()),
      [
        [1, 5],
        [2, 2],
      ],
    );
    assert.equal(buffer.undo(), false);
  });

  it("changes selected task marks in one atomic edit and preserves exact undo", async (testContext) => {
    editor.setText(prefix + "☐ one\r\n✔ two\nplain\n");
    editor.setSelectedBufferRange(
      [
        [1, 0],
        [3, 5],
      ],
      { reversed: true },
    );
    buffer.clearUndoStack();
    const before = buffer.getTextSnapshot();
    const read = testContext.mock.method(editor, "getText", () => {
      throw new Error("whole document");
    });
    const changes = testContext.mock.fn();
    const lease = buffer.onDidApplyChanges(changes);
    try {
      await main.task();
    } finally {
      read.mock.restore();
      lease.dispose();
    }
    assert.equal(buffer.getTextSnapshot().slice(prefix.length), "✔ one\r\n✘ two\nplain\n");
    assert.equal(editor.getLastSelection().isReversed(), true);
    assert.equal(changes.mock.callCount(), 1);
    editor.undo();
    assert.equal(buffer.getTextSnapshot().equals(before), true);
  });

  it("places a new mark after indentation without moving a cursor inside the indent", async () => {
    for (const column of [2, 6]) {
      editor.setText(prefix + "     plain");
      editor.setCursorBufferPosition([1, column]);
      await main.task("✘");
      assert.equal(buffer.getTextSnapshot().slice(prefix.length), "     ✘ plain");
      assert.equal(editor.getCursorBufferPosition().column, column < 5 ? column : column + 2);
    }
  });

  it("translates dense Markdown tasks with exact CRLF and one undo", async () => {
    editor.setText(prefix + " - [ ] open\r\n* [X] done\r\n- bullet\r\n".repeat(1500));
    buffer.clearUndoStack();
    const before = buffer.getTextSnapshot();
    await main.translate();
    assert.equal(
      buffer.getTextSnapshot().slice(prefix.length),
      " ☐ open\r\n✔ done\r\n• bullet\r\n".repeat(1500),
    );
    editor.undo();
    assert.equal(buffer.getTextSnapshot().equals(before), true);
  });

  it("retains multiline-anchor behavior for CR and Unicode separators within a buffer row", async () => {
    const suffix = "☐ a\r✔ b\u2028✘ c\u2029• d\n";
    editor.setText(prefix + suffix);
    editor.setSelectedBufferRange([[1, 0], buffer.getEndPosition()]);
    await main.task();
    assert.equal(buffer.getTextSnapshot().slice(prefix.length), "✔ a\r✘ b\u2028☐ c\u2029✔ d\n");
    editor.setText(prefix + "- [ ] a\r* [x] b\u2028- c\u2029* [X] d\n");
    await main.translate();
    assert.equal(buffer.getTextSnapshot().slice(prefix.length), "☐ a\r✔ b\u2028• c\u2029✔ d\n");
  });

  it("navigates task types with wraparound and finds headers without line strings", async (testContext) => {
    editor.setText(prefix + "First:\n☐ one\n  Last:  \n✔ two\n");
    editor.setCursorBufferPosition([2, 0]);
    const read = testContext.mock.method(editor, "lineTextForBufferRow", () => {
      throw new Error("whole line");
    });
    try {
      await main.goToNextTick(/^[\t ]*✔/gm);
      assert.equal(editor.getCursorBufferPosition().row, 4);
      await main.goToNextTick(/^[\t ]*☐/gm);
      assert.equal(editor.getCursorBufferPosition().row, 2);
      await main.moveToNextHeader();
      assert.equal(editor.getCursorBufferPosition().row, 3);
      await main.moveToPreviousHeader();
      assert.equal(editor.getCursorBufferPosition().row, 1);
      await main.moveToLastHeader();
      assert.equal(editor.getCursorBufferPosition().row, 3);
    } finally {
      read.mock.restore();
    }
  });

  it("moves a giant task using a snapshot and separates a final header without a newline", async (testContext) => {
    const task = "☐ " + "x".repeat(1024 * 1024 + 1);
    editor.setText("First:\n" + task + "\nLast:");
    editor.setCursorBufferPosition([1, 2]);
    buffer.clearUndoStack();
    const before = buffer.getTextSnapshot();
    const read = testContext.mock.method(editor.getLastSelection(), "getText", () => {
      throw new Error("whole selection");
    });
    try {
      await main.moveItemsToLastHeader();
    } finally {
      read.mock.restore();
    }
    assert.equal(buffer.getTextSnapshot().slice(0, 15), "First:\nLast:\n☐ ");
    assert.equal(buffer.getTextSnapshot().slice(-8), "xxxxxxx\n");
    editor.undo();
    assert.equal(buffer.getTextSnapshot().equals(before), true);
  });

  it("cancels a stale preparation without applying part of the conversion", async () => {
    editor.setText(prefix + "- [ ] task\n".repeat(3000));
    const before = buffer.getTextSnapshot();
    const pending = main.translate();
    buffer.append("user change");
    await pending;
    assert.equal(buffer.getTextSnapshot().subtext(0, before.length).equals(before), true);
    assert.equal(buffer.getTextSnapshot().slice(before.length), "user change");
  });
});
