const {
  contextBridge,
  ipcRenderer,
} = require("electron");

contextBridge.exposeInMainWorld(
  "hoax",
  {
    isDesktop: true,

    platform:
      process.platform,

    version:
      ipcRenderer.sendSync(
        "app:get-version"
      ),

    auth: {
      getState() {
        return ipcRenderer.invoke(
          "auth:get-state"
        );
      },

      login(input) {
        return ipcRenderer.invoke(
          "auth:login",
          input
        );
      },

      register(input) {
        return ipcRenderer.invoke(
          "auth:register",
          input
        );
      },

      restore() {
        return ipcRenderer.invoke(
          "auth:restore"
        );
      },

      logout() {
        return ipcRenderer.invoke(
          "auth:logout"
        );
      },

      logoutAll() {
        return ipcRenderer.invoke(
          "auth:logout-all"
        );
      },

      onPolicy(handler) {
        const listener = (_event, error) => handler(error);
        ipcRenderer.on("auth:policy", listener);
        return () => ipcRenderer.removeListener("auth:policy", listener);
      },
    },

    reporting: {
      getSettings: () => ipcRenderer.invoke("reporting:get-settings"),
      setPermissions: (permissions) => ipcRenderer.invoke("reporting:set-permissions", permissions),
    },

    payments: {
      plans: () => ipcRenderer.invoke("payments:plans"),
      checkout: (planId) => ipcRenderer.invoke("payments:checkout", { planId }),
    },
    catalog: {
      games: () => ipcRenderer.invoke("catalog:games"),
    },

    apps: {
      list() {
        return ipcRenderer.invoke(
          "apps:list"
        );
      },

      addManual() {
        return ipcRenderer.invoke(
          "apps:add-manual"
        );
      },
    },

    splitTunnel: {
      get() {
        return ipcRenderer.invoke(
          "split:get"
        );
      },

      save(state) {
        return ipcRenderer.invoke(
          "split:save",
          state
        );
      },
    },

    vpn: {
      nodes() {
        return ipcRenderer.invoke("vpn:nodes");
      },
      status() {
        return ipcRenderer.invoke("vpn:status");
      },
      connect(location = {}) {
        return ipcRenderer.invoke("vpn:connect", { location });
      },
      disconnect() {
        return ipcRenderer.invoke("vpn:disconnect");
      },
    },

    doctor: {
      activity() {
        return ipcRenderer.invoke(
          "doctor:activity"
        );
      },

      health() {
        return ipcRenderer.invoke(
          "doctor:health"
        );
      },

      dnsState() {
        return ipcRenderer.invoke(
          "doctor:dns-state"
        );
      },

      benchmarkDNS() {
        return ipcRenderer.invoke(
          "doctor:dns-benchmark"
        );
      },

      applyDNS(servers) {
        return ipcRenderer.invoke(
          "doctor:dns-apply",
          servers
        );
      },

      restoreDNS() {
        return ipcRenderer.invoke(
          "doctor:dns-restore"
        );
      },

      endProcess(pid) {
        return ipcRenderer.invoke(
          "doctor:end-process",
          pid
        );
      },
    },

    traffic: {
      doctorSnapshot() {
        return ipcRenderer.invoke(
          "traffic:doctor-snapshot"
        );
      },

      endAndMeasure(pid) {
        return ipcRenderer.invoke(
          "traffic:end-and-measure",
          pid
        );
      },
    },

    diagnostics: {
      getConsent() {
        return ipcRenderer.invoke(
          "diagnostics:get-consent"
        );
      },

      setConsent(value) {
        return ipcRenderer.invoke(
          "diagnostics:set-consent",
          value
        );
      },

      snapshot() {
        return ipcRenderer.invoke(
          "diagnostics:snapshot"
        );
      },
    },

    network: {
      ping(
        target,
        count = 6
      ) {
        return ipcRenderer.invoke(
          "network:ping",
          target,
          count
        );
      },

      diagnostic(
        target = "1.1.1.1"
      ) {
        return ipcRenderer.invoke(
          "network:diagnostic",
          target
        );
      },

      publicIP() {
        return ipcRenderer.invoke(
          "network:public-ip"
        );
      },

      tcpProbe(
        target,
        port
      ) {
        return ipcRenderer.invoke(
          "network:tcp",
          target,
          port
        );
      },

      traceroute(
        target
      ) {
        return ipcRenderer.invoke(
          "network:traceroute",
          target
        );
      },
    },

    game: {
      scan() {
        return ipcRenderer.invoke(
          "game:scan"
        );
      },
      fieldStart(input) {
        return ipcRenderer.invoke("game:field-start", input);
      },
      fieldStatus() {
        return ipcRenderer.invoke("game:field-status");
      },
      fieldFinish() {
        return ipcRenderer.invoke("game:field-finish");
      },
    },

    updater: {
      getState() {
        return ipcRenderer.invoke(
          "updater:get-state"
        );
      },

      check() {
        return ipcRenderer.invoke(
          "updater:check"
        );
      },

      download() {
        return ipcRenderer.invoke(
          "updater:download"
        );
      },

      install() {
        return ipcRenderer.invoke(
          "updater:install"
        );
      },

      onStatus(callback) {
        const listener = (
          _event,
          state
        ) => {
          callback(state);
        };

        ipcRenderer.on(
          "updater:status",
          listener
        );

        return () => {
          ipcRenderer.removeListener(
            "updater:status",
            listener
          );
        };
      },
    },
  }
);
