const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Task status follows the active editor grammar", () => {
  let editor, other, status;
  const visibleCounters = () => status.ticks.filter((tick) => !tick.hidden);
  const tooltipTitle = () => lumine.tooltips.findTooltips(status.element)[0].getTitle();

  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      if (!(typeof lumine.shell[method]?.mock?.callCount === "function"))
        t.mock.method(lumine.shell, method, async () => {});
    if (!(typeof lumine.application.openWindow?.mock?.callCount === "function"))
      t.mock.method(lumine.application, "openWindow", async () => {});
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("language-tasklist");
    await lumine.packages.activatePackage("status-bar");
    editor = await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.tasklist"));
    editor.setText("☐ owned\n✔ done");
    status = (await lumine.packages.activatePackage("tasklist-tools")).mainModule.tasklistStatus;
    assert.notEqual(status, undefined);
    assert.equal(status.element.style.display, "");
  });

  afterEach(async () => {
    if (lumine.packages.isPackageLoaded("tasklist-tools"))
      await lumine.packages.unloadPackage("tasklist-tools");
    editor?.destroy();
    other?.destroy();
    await lumine.fileWatchClient.settlePendingTeardown();
    editor = other = status = null;
  });

  it("hides without reading the document when the current tasklist changes to None", (t) => {
    const read = t.mock.method(editor, "getText");
    editor.setGrammar(lumine.grammars.nullGrammar);
    editor.buffer.emitDidStopChangingEvent();
    assert.equal(status.element.style.display, "none");
    assert.equal(read.mock.callCount(), 0);
  });

  it("shows the current plain editor when it becomes a tasklist", async () => {
    other = await lumine.workspace.open();
    other.setText("☐ first\n☐ second");
    assert.equal(status.element.style.display, "none");
    other.setGrammar(lumine.grammars.grammarForScopeName("text.tasklist"));
    assert.equal(status.element.style.display, "");
    assert.equal(status.element.querySelector("#todo-counter").label.textContent, "2");
  });

  it("continues updating counts for ordinary tasklist edits", async () => {
    editor.setText("☐ first\n☐ second\n✔ done");
    await conditionPromise(
      () => status.element.querySelector("#todo-counter").label.textContent === "2",
    );
    assert.equal(status.element.style.display, "");
    assert.equal(status.element.querySelector("#done-counter").label.textContent, "1");
  });

  it("shows only positive counts and gives a done-only tasklist no leading gap", () => {
    editor.setText("✔ first\n✔ second");
    status.update();
    assert.deepEqual(
      status.ticks.map((tick) => tick.count),
      [0, 0, 2, 0, 0],
    );
    assert.deepEqual(
      status.ticks.map((tick) => tick.label.textContent),
      ["0", "0", "2", "0", "0"],
    );
    assert.deepEqual(
      visibleCounters().map((tick) => tick.name),
      ["done"],
    );
    assert.equal(visibleCounters()[0].style.marginLeft, "");
    assert.equal(status.emptyIcon.hidden, true);
    assert.equal(tooltipTitle(), "Task counts. Click to go to the next task.");
  });

  it("shows a neutral empty state and restores counts as marked lines appear and disappear", () => {
    editor.setText("Tasks:\nNo marked lines yet.");
    status.update();
    assert.equal(status.element.style.display, "");
    assert.deepEqual(visibleCounters(), []);
    assert.equal(status.emptyIcon.hidden, false);
    assert.equal(status.emptyIcon.ownerDocument, status.element.ownerDocument);
    assert.equal(tooltipTitle(), "No marked lines in this tasklist.");

    editor.setText("☐ new task");
    status.update();
    assert.deepEqual(
      visibleCounters().map((tick) => tick.name),
      ["todo"],
    );
    assert.equal(visibleCounters()[0].label.textContent, "1");
    assert.equal(status.emptyIcon.hidden, true);
    assert.equal(tooltipTitle(), "Task counts. Click to go to the next task.");

    editor.setText("");
    status.update();
    assert.equal(status.element.style.display, "");
    assert.deepEqual(visibleCounters(), []);
    assert.equal(status.emptyIcon.hidden, false);
    assert.equal(tooltipTitle(), "No marked lines in this tasklist.");
  });

  it("spaces only the visible counters and preserves their authored order", () => {
    editor.setText("☐ task\n• note");
    status.update();
    assert.deepEqual(
      visibleCounters().map((tick) => tick.name),
      ["todo", "info"],
    );
    assert.deepEqual(
      visibleCounters().map((tick) => tick.style.marginLeft),
      ["", "0.5em"],
    );

    editor.setText("▷ urgent\n✔ done");
    status.update();
    assert.deepEqual(
      visibleCounters().map((tick) => tick.name),
      ["high", "done"],
    );
    assert.deepEqual(
      visibleCounters().map((tick) => tick.style.marginLeft),
      ["", "0.5em"],
    );
  });

  it("recounts the current text after returning from another grammar", () => {
    editor.setGrammar(lumine.grammars.nullGrammar);
    assert.equal(status.element.style.display, "none");
    editor.setText("• note");
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.tasklist"));
    assert.equal(status.element.style.display, "");
    assert.deepEqual(
      visibleCounters().map((tick) => tick.name),
      ["info"],
    );
    assert.equal(visibleCounters()[0].label.textContent, "1");
    assert.equal(visibleCounters()[0].style.marginLeft, "");
    assert.equal(status.emptyIcon.hidden, true);
  });
});
