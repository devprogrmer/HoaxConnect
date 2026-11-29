const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  session,
  safeStorage,
  net,
  powerMonitor,
  Tray,
  Menu,
  shell,
} = require("electron");

const path = require("path");
const { createElectronAuthOwner } = require("./auth/auth-owner.cjs");
const { isTrustedAuthSender } = require("./auth/ipc-guard.cjs");
const { createDeviceReporter } = require("./device-reporting.cjs");
const { createVpnConnection } = require("./vpn-connection.cjs");
const { createVpnServiceClient } = require("./vpn-service-client.cjs");
const { createVpnIpcHandlers } = require("./vpn-ipc.cjs");
const { createDesktopLifecycle } = require("./desktop-lifecycle.cjs");
const { createGameFieldRecorder } = require("./game-field-validation.cjs");
const { createGameCatalogCache } = require("./game-catalog-cache.cjs");

const {
  pingHost,
  runDiagnostic,
  traceroute,
  tcpProbe,
  getPublicIP,
} = require("./network.cjs");

const {
  scanActiveGame,
} = require("./game-detect.cjs");

const {
  registerUpdater,
  attachUpdaterWindow,
} = require("./updater.cjs");

const {
  scanWindowsApps,
  appFromManualPath,
} = require("./app-scanner.cjs");

const {
  readState: readSplitState,
  writeState: writeSplitState,
} = require("./split-store.cjs");

const {
  getActivitySnapshot,
  getDNSState,
  benchmarkDNS,
  applyDNS,
  restoreDNS,
  endProcess,
} = require("./network-doctor.cjs");

app.setAppUserModelId(
  "com.hoaxconnect.app"
);

let mainWindow = null;
let desktopLifecycle = null;
let authRuntime = null;
let finalizingQuit = false;
let gameFieldRecorder = null;

const hasSingleInstanceLock =
  app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
}

async function addIconsToApps(items) {
  const result = [];

  for (const item of items) {
    let icon = null;

    try {
      const nativeIcon =
        await app.getFileIcon(
          item.path,
          {
            size: "normal",
          }
        );

      if (
        nativeIcon &&
        !nativeIcon.isEmpty()
      ) {
        icon =
          nativeIcon.toDataURL();
      }
    } catch {}

    result.push({
      ...item,
      icon,
    });
  }

  return result;
}

const {
  getConsent,
  saveConsent,
  buildSnapshot,
} = require("./diagnostics.cjs");

const {
  getDoctorSnapshot,
  endProcessAndMeasure,
  stopTrafficHelper,
} = require("./traffic-helper.cjs");

function registerIPC() {
  ipcMain.on(
    "app:get-version",
    (event) => {
      event.returnValue =
        app.getVersion();
    }
  );

  ipcMain.handle(
    "traffic:doctor-snapshot",
    async () => {
      return await getDoctorSnapshot();
    }
  );

  ipcMain.handle(
    "traffic:end-and-measure",
    async (_event, pid) => {
      return await endProcessAndMeasure(pid);
    }
  );


  ipcMain.handle(
    "diagnostics:get-consent",
    async () => {
      return getConsent();
    }
  );

  ipcMain.handle(
    "diagnostics:set-consent",
    async (_event, value) => {
      return saveConsent(value);
    }
  );

  ipcMain.handle(
    "diagnostics:snapshot",
    async () => {
      return await buildSnapshot();
    }
  );


  ipcMain.handle(
    "doctor:activity",
    async () => {
      const snapshot =
        await getActivitySnapshot();

      const processes = [];

      for (const item of snapshot.processes) {
        let icon = null;

        if (item.path) {
          try {
            const nativeIcon =
              await app.getFileIcon(
                item.path,
                {
                  size: "normal",
                }
              );

            if (
              nativeIcon &&
              !nativeIcon.isEmpty()
            ) {
              icon =
                nativeIcon.toDataURL();
            }
          } catch {}
        }

        processes.push({
          ...item,
          icon,
        });
      }

      return {
        ...snapshot,
        processes,
      };
    }
  );

  ipcMain.handle(
    "doctor:health",
    async () => {
      return await runDiagnostic(
        "1.1.1.1"
      );
    }
  );

  ipcMain.handle(
    "doctor:dns-state",
    async () => {
      return await getDNSState();
    }
  );

  ipcMain.handle(
    "doctor:dns-benchmark",
    async () => {
      return await benchmarkDNS();
    }
  );

  ipcMain.handle(
    "doctor:dns-apply",
    async (_event, servers) => {
      return await applyDNS(
        servers
      );
    }
  );

  ipcMain.handle(
    "doctor:dns-restore",
    async () => {
      return await restoreDNS();
    }
  );

  ipcMain.handle(
    "doctor:end-process",
    async (_event, pid) => {
      return await endProcess(
        pid
      );
    }
  );


  ipcMain.handle(
    "apps:list",
    async () => {
      const apps =
        await scanWindowsApps();

      return await addIconsToApps(
        apps
      );
    }
  );

  ipcMain.handle(
    "apps:add-manual",
    async () => {
      const result =
        await dialog.showOpenDialog(
          mainWindow,
          {
            title:
              "Select application",

            properties: [
              "openFile",
            ],

            filters: [
              {
                name:
                  "Windows applications",

                extensions: [
                  "exe",
                ],
              },
            ],
          }
        );

      if (
        result.canceled ||
        !result.filePaths.length
      ) {
        return null;
      }

      const item =
        appFromManualPath(
          result.filePaths[0]
        );

      const [withIcon] =
        await addIconsToApps([
          item,
        ]);

      return withIcon;
    }
  );

  ipcMain.handle(
    "split:get",
    async () => {
      return readSplitState();
    }
  );

  ipcMain.handle(
    "split:save",
    async (
      _event,
      state
    ) => {
      return writeSplitState(
        state
      );
    }
  );

  ipcMain.handle(
    "network:ping",
    async (
      _event,
      target,
      count
    ) => {
      return await pingHost(
        target,
        count
      );
    }
  );

  ipcMain.handle(
    "network:diagnostic",
    async (
      _event,
      target
    ) => {
      return await runDiagnostic(
        target || "1.1.1.1"
      );
    }
  );

  ipcMain.handle(
    "network:public-ip",
    async () => {
      return await getPublicIP();
    }
  );

  ipcMain.handle(
    "network:tcp",
    async (
      _event,
      target,
      port
    ) => {
      return await tcpProbe(
        target,
        port
      );
    }
  );

  ipcMain.handle(
    "network:traceroute",
    async (
      _event,
      target
    ) => {
      return await traceroute(
        target
      );
    }
  );

  ipcMain.handle(
    "game:scan",
    async () => {
      const scan =
        await scanActiveGame();

      if (
        !scan.detected ||
        !scan.server
      ) {
        const result = {
          ...scan,
          measurement: null,
        };
        try { gameFieldRecorder?.sample(result, authRuntime?.vpnConnection.getState()); } catch {}
        return result;
      }

      let ping = null;
      let tcp = null;

      try {
        ping =
          await pingHost(
            scan.server.ip,
            6
          );
      } catch {}

      if (
        (
          !ping ||
          !ping.reachable
        ) &&
        scan.server.protocol ===
          "TCP"
      ) {
        try {
          tcp =
            await tcpProbe(
              scan.server.ip,
              scan.server.port
            );
        } catch {}
      }

      let method =
        "endpoint-detection";

      let latencyMs = null;

      if (
        ping?.reachable &&
        ping.averageMs !== null
      ) {
        method = "ICMP";

        latencyMs =
          ping.averageMs;
      } else if (
        tcp?.reachable
      ) {
        method = "TCP";

        latencyMs =
          tcp.latencyMs;
      }

      const result = {
        ...scan,

        measurement: {
          method,

          latencyMs,

          jitterMs:
            ping?.reachable
              ? ping.jitterMs
              : null,

          packetLossPct:
            ping?.reachable
              ? ping.packetLossPct
              : null,

          icmpReachable:
            Boolean(
              ping?.reachable
            ),
        },
      };
      try { gameFieldRecorder?.sample(result, authRuntime?.vpnConnection.getState()); } catch {}
      return result;
    }
  );

  ipcMain.handle("game:field-start", async (_event, input) => {
    try {
      const vpn = authRuntime?.vpnConnection.getState();
      if (vpn?.status !== "connected" || !Array.isArray(vpn.paths) || vpn.paths.length < 2)
        throw new Error("Connect HoaxConnect with at least two active paths before field validation.");
      const scan = await scanActiveGame();
      if (!scan.detected || scan.game?.id !== String(input?.game || "").toLowerCase() || !scan.server)
        throw new Error("Start the selected game and join an active match before field validation.");
      const observedPublicIp = await getPublicIP();
      const run = gameFieldRecorder.start({ ...input, observedPublicIp });
      gameFieldRecorder.sample({ ...scan, measurement: null }, vpn);
      return { ok: true, run: gameFieldRecorder.status() || run };
    }
    catch (error) { return { ok: false, error: { code: "FIELD_START_FAILED", message: error?.message || "Field validation could not start." } }; }
  });
  ipcMain.handle("game:field-status", async () => ({ ok: true, run: gameFieldRecorder.status() }));
  ipcMain.handle("game:field-finish", async () => {
    try { return { ok: true, ...gameFieldRecorder.finish() }; }
    catch (error) { return { ok: false, error: { code: "FIELD_FINISH_FAILED", message: error?.message || "Field validation could not finish." } }; }
  });
}

function registerAuthIPC() {
  const authOwner = createElectronAuthOwner({
    safeStorage,
    userDataPath: app.getPath("userData"),
    isPackaged: app.isPackaged,
    configuredBackendUrl:
      process.env.HOAXCONNECT_BACKEND_URL || "",
    deviceInfo: {
      clientVersion: app.getVersion(),
    },
  });
  const catalogCache = createGameCatalogCache({ userDataPath: app.getPath("userData") });
  const reporter = createDeviceReporter({
    owner: authOwner, userDataPath: app.getPath("userData"), isOnline: () => net.isOnline(),
    onPolicyError: (error) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("auth:policy", error);
      }
    },
  });
  const vpnConnection = createVpnConnection({
    api: {
      authorizeMulti: (input) => authOwner.authorizeVpnMulti(input),
      disconnect: () => authOwner.disconnectVpn(),
    },
    service: createVpnServiceClient(),
  });
  const vpnHandlers = createVpnIpcHandlers({
    connection: vpnConnection,
    readSplitState,
  });
  reporter.start();

  function trusted(event) {
    return isTrustedAuthSender(
      event,
      mainWindow,
      app.isPackaged
    );
  }

  function rejected() {
    return {
      ok: false,
      error: {
        code: "IPC_UNAUTHORIZED",
        message: "Authentication request was rejected.",
      },
    };
  }

  ipcMain.handle("auth:get-state", async (event) => {
    if (!trusted(event)) return rejected();
    return await authOwner.getState();
  });

  ipcMain.handle("auth:login", async (event, input) => {
    if (!trusted(event)) return rejected();
    const result = await authOwner.login(input);
    if (result.ok) void reporter.tick();
    return result;
  });

  ipcMain.handle("auth:restore", async (event) => {
    if (!trusted(event)) return rejected();
    const result = await authOwner.restore();
    if (result.ok) void reporter.tick();
    return result;
  });

  ipcMain.handle("auth:register", async (event, input) => {
    if (!trusted(event)) return rejected();
    const result = await authOwner.register(input);
    if (result.ok) void reporter.tick();
    return result;
  });

  ipcMain.handle("auth:logout", async (event) => {
    if (!trusted(event)) return rejected();
    return await authOwner.logout();
  });

  ipcMain.handle("auth:logout-all", async (event) => {
    if (!trusted(event)) return rejected();
    return await authOwner.logoutAll();
  });
  ipcMain.handle("payments:plans", async (event) => {
    if (!trusted(event)) return rejected();
    try { return { ok: true, ...(await authOwner.listPlans()) }; }
    catch (error) { return { ok: false, error: { code: error?.backendCode || "PLANS_FAILED", message: error?.message || "Plans could not be loaded." } }; }
  });
  ipcMain.handle("catalog:games", async (event) => {
    if (!trusted(event)) return rejected();
    try {
      const manifest = await authOwner.fetchGameCatalog();
      return { ok: true, manifest: catalogCache.save(manifest), stale: false };
    } catch (error) {
      const cached = catalogCache.load();
      if (cached) return { ok: true, ...cached };
      return { ok: false, error: { code: "CATALOG_UNAVAILABLE", message: "The game catalog is unavailable." } };
    }
  });
  ipcMain.handle("payments:checkout", async (event, input) => {
    if (!trusted(event)) return rejected();
    try {
      if (!input || typeof input.planId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.planId))
        throw new Error("A valid plan is required.");
      const result = await authOwner.createCheckout({
        plan_id: input.planId,
        idempotency_key: require("node:crypto").randomUUID(),
      });
      const redirect = result?.redirect_url;
      if (typeof redirect !== "string" || !/^https:\/\/www\.zarinpal\.com\/pg\/StartPay\/[A-Za-z0-9_-]+$/.test(redirect))
        throw new Error("The Backend returned an invalid payment address.");
      await shell.openExternal(redirect);
      return { ok: true, paymentId: result.payment_id, status: result.status };
    } catch (error) {
      return { ok: false, error: { code: error?.backendCode || "CHECKOUT_FAILED", message: error?.message || "Checkout could not be started." } };
    }
  });
  ipcMain.handle("vpn:status", async (event) => {
    if (!trusted(event)) return rejected();
    return vpnHandlers.status();
  });
  ipcMain.handle("vpn:nodes", async (event) => {
    if (!trusted(event)) return rejected();
    try { return { ok: true, nodes: await authOwner.listVpnNodes() }; }
    catch (error) { return { ok: false, error: { code: "VPN_NODES_FAILED", message: error?.message || "VPN nodes could not be loaded." } }; }
  });
  ipcMain.handle("vpn:connect", async (event, input) => {
    if (!trusted(event)) return rejected();
    return await vpnHandlers.connect(input);
  });
  ipcMain.handle("vpn:disconnect", async (event) => {
    if (!trusted(event)) return rejected();
    return await vpnHandlers.disconnect();
  });
  ipcMain.handle("reporting:get-settings", (event) => {
    if (!trusted(event)) return rejected();
    return { ok: true, ...reporter.getSettings() };
  });
  ipcMain.handle("reporting:set-permissions", async (event, input) => {
    if (!trusted(event)) return rejected();
    try { return { ok: true, ...await reporter.setPermissions(input) }; }
    catch { return { ok: false, error: { code: "SETTINGS_SAVE_FAILED", message: "Reporting settings could not be saved." } }; }
  });
  return { vpnConnection, reporter };
}

function createWindow() {
  mainWindow =
    new BrowserWindow({
      width: 1440,
      height: 900,

      minWidth: 1100,
      minHeight: 700,

      backgroundColor:
        "#07090d",

      title:
        "HoaxConnect",

      show: !process.argv.includes("--hidden"),

      autoHideMenuBar:
        true,

      icon: path.join(
        __dirname,
        "..",
        "build",
        "icon.png"
      ),

      webPreferences: {
        preload: path.join(
          __dirname,
          "preload.cjs"
        ),

        contextIsolation:
          true,

        nodeIntegration:
          false,

        sandbox:
          true,
      },
    });

  mainWindow.webContents.on(
    "will-navigate",
    (event, url) => {
      const allowed =
        app.isPackaged
          ? url.startsWith(
              "file://"
            )
          : url.startsWith(
              "http://localhost:5173"
            );

      if (!allowed) {
        event.preventDefault();
      }
    }
  );

  if (app.isPackaged) {
    mainWindow.loadFile(
      path.join(
        __dirname,
        "..",
        "dist",
        "index.html"
      )
    );
  } else {
    mainWindow.loadURL(
      "http://localhost:5173"
    );
  }

  mainWindow
    .webContents
    .setWindowOpenHandler(
      () => ({
        action: "deny",
      })
    );

  mainWindow.on(
    "close",
    (event) => {
      desktopLifecycle?.handleWindowClose(event);
    }
  );

  mainWindow.on(
    "closed",
    () => {
      mainWindow = null;
    }
  );

  attachUpdaterWindow(
    mainWindow
  );
}

if (hasSingleInstanceLock) {
  app.on(
    "second-instance",
    () => {
      if (!mainWindow) {
        return;
      }

      if (
        mainWindow.isMinimized()
      ) {
        mainWindow.restore();
      }

      mainWindow.show();
      mainWindow.focus();
    }
  );
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) {
    return;
  }

  session.defaultSession
    .setPermissionRequestHandler(
      (
        _webContents,
        _permission,
        callback
      ) => {
        callback(false);
      }
    );

  registerIPC();
  gameFieldRecorder = createGameFieldRecorder({ root: app.getPath("userData") });
  authRuntime = registerAuthIPC();

  desktopLifecycle = createDesktopLifecycle({
    app,
    powerMonitor,
    createTray: (icon) => new Tray(icon),
    buildMenu: (items) => Menu.buildFromTemplate(items),
    iconPath: path.join(__dirname, "..", "build", "icon.ico"),
    connection: authRuntime.vpnConnection,
    getWindow: () => mainWindow,
  });
  desktopLifecycle.start();

  registerUpdater();

  authRuntime.vpnConnection.recover("app_startup")
    .catch(() => {})
    .finally(createWindow);
});

app.on(
  "activate",
  () => {
    if (
      BrowserWindow
        .getAllWindows()
        .length === 0
    ) {
      createWindow();
    }
  }
);

app.on(
  "window-all-closed",
  () => {
    // The Windows client remains available in the tray. Explicit Quit owns
    // shutdown and performs fail-closed tunnel cleanup first.
  }
);


app.on("before-quit", (event) => {
  if (!finalizingQuit && authRuntime) {
    event.preventDefault();
    finalizingQuit = true;
    let timeout;
    Promise.race([
      Promise.allSettled([desktopLifecycle?.stop(), authRuntime.reporter.stop()]),
      new Promise((resolve) => { timeout = setTimeout(resolve, 4000); }),
    ]).finally(() => {
      clearTimeout(timeout);
      app.quit();
    });
    return;
  }
  try {
    stopTrafficHelper();
  } catch {}
});
