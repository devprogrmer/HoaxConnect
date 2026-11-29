const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { createDesktopLifecycle } = require("../desktop-lifecycle.cjs");

function fixture({ packaged = true } = {}) {
  const powerMonitor = new EventEmitter();
  const calls = [];
  const tray = new EventEmitter();
  tray.setToolTip = (value) => calls.push(["tooltip", value]);
  tray.setContextMenu = (value) => { tray.menu = value; };
  tray.destroy = () => calls.push(["tray-destroy"]);
  const window = {
    isDestroyed: () => false, isMinimized: () => false,
    show: () => calls.push(["show"]), focus: () => calls.push(["focus"]),
    hide: () => calls.push(["hide"]),
  };
  const lifecycle = createDesktopLifecycle({
    app: {
      isPackaged: packaged,
      setLoginItemSettings: (input) => calls.push(["login", input]),
      quit: () => calls.push(["quit"]),
    },
    powerMonitor,
    createTray: () => tray,
    buildMenu: (items) => items,
    iconPath: "icon.ico",
    connection: {
      disconnect: async (reason) => calls.push(["disconnect", reason]),
      recover: async (reason) => calls.push(["recover", reason]),
    },
    getWindow: () => window,
    logger: { warn: () => {} },
  });
  return { lifecycle, powerMonitor, tray, calls };
}

test("packaged lifecycle creates tray and registers hidden Windows startup", () => {
  const { lifecycle, calls } = fixture();
  lifecycle.start();
  const startup = calls.find(([name]) => name === "login")[1];
  assert.equal(startup.openAtLogin, true);
  assert.equal(startup.openAsHidden, true);
  assert.deepEqual(startup.args, ["--hidden"]);
});

test("close hides to tray while explicit quit exits", () => {
  const { lifecycle, tray, calls } = fixture();
  lifecycle.start();
  let prevented = false;
  lifecycle.handleWindowClose({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.ok(calls.some(([name]) => name === "hide"));
  tray.menu.at(-1).click();
  assert.ok(calls.some(([name]) => name === "quit"));
});

test("suspend, resume and quit serialize fail-closed cleanup", async () => {
  const { lifecycle, powerMonitor, calls } = fixture();
  lifecycle.start();
  powerMonitor.emit("suspend");
  powerMonitor.emit("resume");
  await lifecycle.stop();
  assert.deepEqual(calls.filter(([name]) => name === "disconnect" || name === "recover"), [
    ["disconnect", "system_suspend"],
    ["recover", "system_resume"],
    ["disconnect", "app_quit"],
  ]);
});
