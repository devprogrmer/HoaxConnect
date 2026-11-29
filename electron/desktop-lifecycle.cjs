function createDesktopLifecycle({
  app,
  powerMonitor,
  createTray,
  buildMenu,
  iconPath,
  connection,
  getWindow,
  logger = console,
}) {
  let tray = null;
  let quitting = false;
  let transition = Promise.resolve();

  function showWindow() {
    const window = getWindow();
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function queue(action, label) {
    transition = transition.then(action, action).catch((error) => {
      logger.warn?.(`Windows lifecycle ${label} failed`, error);
    });
    return transition;
  }

  const onSuspend = () => queue(() => connection.disconnect("system_suspend"), "suspend cleanup");
  const onResume = () => queue(() => connection.recover("system_resume"), "resume recovery");
  const onShutdown = () => queue(() => connection.disconnect("system_shutdown"), "shutdown cleanup");

  function start() {
    powerMonitor.on("suspend", onSuspend);
    powerMonitor.on("resume", onResume);
    powerMonitor.on("shutdown", onShutdown);
    tray = createTray(iconPath);
    tray.setToolTip("HoaxConnect");
    tray.on("double-click", showWindow);
    tray.setContextMenu(buildMenu([
      { label: "Open HoaxConnect", click: showWindow },
      { type: "separator" },
      { label: "Quit", click: () => { quitting = true; app.quit(); } },
    ]));
    if (app.isPackaged) {
      app.setLoginItemSettings({
        openAtLogin: true,
        openAsHidden: true,
        path: process.execPath,
        args: ["--hidden"],
      });
    }
  }

  function handleWindowClose(event) {
    if (quitting) return;
    event.preventDefault();
    getWindow()?.hide();
  }

  async function stop() {
    quitting = true;
    powerMonitor.removeListener("suspend", onSuspend);
    powerMonitor.removeListener("resume", onResume);
    powerMonitor.removeListener("shutdown", onShutdown);
    await queue(() => connection.disconnect("app_quit"), "quit cleanup");
    tray?.destroy();
    tray = null;
  }

  return Object.freeze({ start, stop, showWindow, handleWindowClose, isQuitting: () => quitting });
}

module.exports = { createDesktopLifecycle };
