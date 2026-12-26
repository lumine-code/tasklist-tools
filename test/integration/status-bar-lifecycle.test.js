const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const windowService = require("../helpers/window-service");
describe("tasklist-tools status-bar service ownership", () => {
  let main, editor, hub, consumer, StatusBarView, bars, providers;
  const statusFor = (bar) =>
    bar
      .getLeftTiles()
      .find((tile) => tile.getItem().element?.classList.contains("tasklist-status"))
      ?.getItem();

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    await lumine.packages.activatePackage("language-tasklist");
    await lumine.packages.activatePackage("status-bar");
    ({ mainModule: main } = await lumine.packages.activatePackage("tasklist-tools"));
    StatusBarView = lumine.packages.getActivePackage("status-bar").mainModule.statusBar.constructor;
    editor = await lumine.workspace.open("status.tasklist");
    editor.setText("☐ one\n✔ two");
    hub = new lumine.packages.serviceHub.constructor();
    consumer = hub.consume("status-bar", "^2.0.0", (bar) => main.consumeStatusBar(bar));
    bars = [];
    providers = [];
  });

  afterEach(async () => {
    consumer.dispose();
    for (const provider of providers) provider.dispose();
    await lumine.packages.deactivatePackage("tasklist-tools");
    const coreBar = lumine.packages.getActivePackage("status-bar")?.mainModule.statusBar;
    for (const bar of [...bars, coreBar].filter(Boolean)) {
      for (const tile of bar.getLeftTiles().slice()) {
        if (!tile.getItem().element?.classList.contains("tasklist-status")) continue;
        tile.getItem().destroy();
        tile.destroy();
      }
    }
    for (const bar of bars) bar.destroy();
  });

  const provide = (bar = null) => {
    if (!bar) {
      bar = new StatusBarView();
      bars.push(bar);
      globalThis.attachToDOM(bar.element);
    }
    const provider = hub.provide("status-bar", "2.0.0", windowService(bar));
    providers.push(provider);
    return { bar, provider, status: statusFor(bar) };
  };

  it("releases only the older provider's tile, tooltip and editor subscriptions", async (t) => {
    const older = provide();
    const current = provide();
    const oldUpdates = t.mock.method(older.status, "update");
    const currentUpdates = t.mock.method(current.status, "update");
    assert.equal(lumine.tooltips.findTooltips(older.status.element).length, 1);
    older.provider.dispose();
    assert.equal(older.bar.getLeftTiles().length, 0);
    assert.deepEqual(lumine.tooltips.findTooltips(older.status.element), []);
    assert.equal(current.bar.getLeftTiles().length, 1);
    editor.setText("✔ one\n✔ two");
    await conditionPromise(() => currentUpdates.mock.callCount() > 0, "the current status update");
    assert.equal(oldUpdates.mock.callCount(), 0);
    assert.ok(currentUpdates.mock.callCount() > 0);
    assert.deepEqual(
      current.status.ticks.map((tick) => tick.count),
      [0, 0, 2, 0, 0],
    );
  });

  it("shares one tile for identical payloads until their last lease ends", () => {
    const first = provide();
    const second = provide(first.bar);
    assert.equal(first.bar.getLeftTiles().length, 1);
    assert.equal(second.status, first.status);
    first.provider.dispose();
    assert.equal(first.bar.getLeftTiles().length, 1);
    assert.equal(lumine.tooltips.findTooltips(first.status.element).length, 1);
    second.provider.dispose();
    assert.equal(first.bar.getLeftTiles().length, 0);
    assert.deepEqual(lumine.tooltips.findTooltips(first.status.element), []);
  });

  it("applies status-bar configuration to every live provider without duplicate tiles", async () => {
    const first = provide();
    const second = provide();
    lumine.config.set("tasklist-tools.statusBar", false);
    for (const entry of [first, second]) {
      assert.equal(entry.bar.getLeftTiles().length, 0);
      assert.deepEqual(lumine.tooltips.findTooltips(entry.status.element), []);
    }
    lumine.config.set("tasklist-tools.statusBar", true);
    main.activateStatusBar();
    for (const entry of [first, second]) {
      assert.equal(entry.bar.getLeftTiles().length, 1);
      assert.notEqual(statusFor(entry.bar), entry.status);
    }
    editor.setText("▷ first\n☐ second");
    await conditionPromise(
      () => [first, second].every(({ bar }) => statusFor(bar).ticks[0].count === 1),
      "both status tiles to refresh",
    );
    assert.deepEqual(
      statusFor(first.bar).ticks.map((tick) => tick.count),
      [1, 1, 0, 0, 0],
    );
    assert.deepEqual(
      statusFor(second.bar).ticks.map((tick) => tick.count),
      [1, 1, 0, 0, 0],
    );
  });

  it("retires every owned connection on package deactivation", async () => {
    const first = provide();
    const second = provide();
    await lumine.packages.deactivatePackage("tasklist-tools");
    for (const entry of [first, second]) {
      assert.equal(entry.bar.getLeftTiles().length, 0);
      assert.deepEqual(lumine.tooltips.findTooltips(entry.status.element), []);
      assert.equal(entry.status.editor, null);
    }
  });

  it("does not retire a new activation's same-payload connection from an old lease", async () => {
    const old = provide();
    await lumine.packages.deactivatePackage("tasklist-tools");
    ({ mainModule: main } = await lumine.packages.activatePackage("tasklist-tools"));
    const current = provide(old.bar);
    old.provider.dispose();
    assert.equal(old.bar.getLeftTiles().length, 1);
    assert.equal(statusFor(old.bar), current.status);
    current.provider.dispose();
    assert.equal(old.bar.getLeftTiles().length, 0);
    assert.deepEqual(lumine.tooltips.findTooltips(current.status.element), []);
  });

  it("leaves the provider's status bar and unrelated tiles alive", (t) => {
    const entry = provide();
    const destroy = t.mock.method(entry.bar, "destroy");
    const unrelated = document.createElement("span");
    const tile = entry.bar.addLeftTile({ item: unrelated, priority: 999 });
    entry.provider.dispose();
    assert.equal(destroy.mock.callCount(), 0);
    assert.deepEqual(entry.bar.getLeftTiles(), [tile]);
    assert.deepEqual(lumine.tooltips.findTooltips(entry.status.element), []);
    tile.destroy();
  });

  it("cleans staged resources if the package deactivates while a tile is added", (t) => {
    const bar = new StatusBarView();
    bars.push(bar);
    const addLeftTile = bar.addLeftTile.bind(bar);
    let staged;
    t.mock.method(bar, "addLeftTile", (options) => {
      staged = options.item;
      const tile = addLeftTile(options);
      main.deactivate();
      return tile;
    });
    const lease = main.consumeStatusBar(windowService(bar));
    assert.equal(bar.getLeftTiles().length, 0);
    assert.deepEqual(lumine.tooltips.findTooltips(staged.element), []);
    assert.equal(staged.editor, null);
    lease.dispose();
  });

  it("rolls back a failed tile creation and permits a clean retry", (t) => {
    const bar = new StatusBarView();
    bars.push(bar);
    let staged;
    const add = t.mock.method(bar, "addLeftTile", (options) => {
      staged = options.item;
      throw new Error("Tile creation failed");
    });
    assert.throws(
      () => main.consumeStatusBar(windowService(bar)),
      (error) => error instanceof Error && error.message === "Tile creation failed",
    );
    assert.deepEqual(lumine.tooltips.findTooltips(staged.element), []);
    assert.equal(staged.editor, null);
    add.mock.restore();
    const lease = main.consumeStatusBar(windowService(bar));
    assert.equal(bar.getLeftTiles().length, 1);
    lease.dispose();
    assert.equal(bar.getLeftTiles().length, 0);
  });
});
