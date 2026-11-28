const path = require("node:path");
const { randomUUID } = require("node:crypto");

const defaultClock = {
  now: () => Date.now(),
  setTimeout: (handler, delay) => setTimeout(handler, delay),
  clearTimeout: (handle) => clearTimeout(handle),
};

function validateApps(mode, apps) {
  if (mode !== "selected-only") {
    throw new Error("Only selected-only split tunnel mode can connect.");
  }
  if (!Array.isArray(apps) || apps.length === 0) {
    throw new Error("Select at least one application before connecting.");
  }

  const unique = new Set();
  for (const app of apps) {
    const executable = app?.path;
    if (
      typeof executable !== "string" ||
      !path.win32.isAbsolute(executable) ||
      path.win32.extname(executable).toLowerCase() !== ".exe"
    ) {
      throw new Error("Every selected app must use an absolute Windows executable path.");
    }
    unique.add(path.win32.normalize(executable));
  }
  return [...unique];
}

function publicState(state) {
  return JSON.parse(JSON.stringify(state));
}

function createVpnConnection({ api, service, clock = defaultClock }) {
  if (!api || !service) throw new TypeError("api and service are required");

  let state = { status: "idle", node: null, leaseExpiresAt: null, error: null };
  let leaseTimer = null;
  let activeGeneration = null;
  let connecting = null;
  let disconnecting = null;

  function cancelLeaseTimer() {
    if (leaseTimer !== null) {
      clock.clearTimeout(leaseTimer);
      leaseTimer = null;
    }
  }

  function scheduleExpiry(leaseExpiresAt, generation) {
    cancelLeaseTimer();
    const remaining = Math.max(0, Date.parse(leaseExpiresAt) - clock.now());
    const delay = Math.min(remaining, 2_147_483_647);
    leaseTimer = clock.setTimeout(async () => {
      if (activeGeneration !== generation) return;
      if (clock.now() < Date.parse(leaseExpiresAt)) {
        scheduleExpiry(leaseExpiresAt, generation);
        return;
      }
      try {
        await service.disconnect({ generation, reason: "lease_expired" });
      } finally {
        activeGeneration = null;
        state = {
          status: "error",
          node: null,
          leaseExpiresAt: null,
          error: {
            code: "VPN_LEASE_EXPIRED",
            message: "The protected VPN lease expired.",
          },
        };
      }
    }, delay);
    if (leaseTimer && typeof leaseTimer.unref === "function") {
      leaseTimer.unref();
    }
  }

  return Object.freeze({
    getState() {
      return publicState(state);
    },

    async connect(input) {
      if (state.status === "connecting" || state.status === "connected" || disconnecting) {
        throw new Error("A VPN connection is already active.");
      }
      const applicationPaths = validateApps(input?.mode, input?.apps);
      const generation = randomUUID();
      state = { status: "connecting", node: null, leaseExpiresAt: null, error: null };

      let remoteAuthorized = false;
      const work = (async () => {
        try {
          const identity = await service.identity();
          const authorization = await api.authorizeMulti({
            clientPublicKey: identity.publicKey, pathCount: input?.pathCount ?? 2,
          });
          remoteAuthorized = true;
          await service.connect({
            generation,
            applicationPaths,
            authorization: { ...authorization, multipath: {
              ...authorization.multipath,
              relays: authorization.paths.map((path) => path.node.endpoint),
            } },
          });
          activeGeneration = generation;
          state = {
            status: "connected",
            node: authorization.paths[0].node,
            paths: authorization.paths.map((path) => path.node),
            leaseExpiresAt: authorization.lease_expires_at,
            error: null,
          };
          scheduleExpiry(authorization.lease_expires_at, generation);
          return publicState(state);
        } catch (error) {
          cancelLeaseTimer();
          try {
            await service.disconnect({ generation, reason: "connect_failed" });
          } catch {}
          if (remoteAuthorized) {
            try { await api.disconnect(); } catch {}
          }
          activeGeneration = null;
          state = {
            status: "error",
            node: null,
            leaseExpiresAt: null,
            error: {
              code: "VPN_CONNECT_FAILED",
              message: error instanceof Error ? error.message : String(error),
           -õÛ›h‘éì¶»§q«^uš[™Ê
JNÂˆ˜\ˆœÔÙ\™\ˆH\ÜÙ\”Ú[™ÛJœË‘Ù]›Ü\JœÙ\™\œÈŠK‘[[Y\˜]P\œ˜^J
JNÂˆ\ÜÙ\‘\]X[
Y‹œÔÙ\™\‹‘Ù]›Ü\J\HŠK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
ŒKŒKŒKŒH‹œÔÙ\™\‹‘Ù]›Ü\JœÙ\™\ˆŠK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
ÙË[][\]‹œÔÙ\™\‹‘Ù]›Ü\J™]İ\ˆŠK‘Ù]İš[™Ê
JNÂ‚ˆ˜\ˆ[™Ú[H›Ûİ‘Ù]›Ü\J™[™Ú[ÈŠVÌNÂˆ\ÜÙ\‘\]X[
Ú\™YİX\™‹[™Ú[‘Ù]›Ü\J\HŠK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
ŒLŒŒ‹ÌÌˆ‹[™Ú[‘Ù]›Ü\J˜Y™\ÜÈŠVÌK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
ŒLËŒŒŒH‹[™Ú[‘Ù]›Ü\JœY\œÈŠVÌK‘Ù]›Ü\J˜Y™\ÜÈŠK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
NLŒK[™Ú[‘Ù]›Ü\JœY\œÈŠVÌK‘Ù]›Ü\JœÜŠK‘Ù][ÌŠ
JNÂˆ\ÜÙ\‘\]X[
K›Ûİ‘Ù]›Ü\J™[™Ú[ÈŠK‘Ù]\œ˜^S[™İ

JNÂˆ˜\ˆÙ[XİÜˆH›Ûİ‘Ù]›Ü\J›İ]›İ[™ÈŠVÌWNÂˆ\ÜÙ\‘\]X[
œÙ[XİÜˆ‹Ù[XİÜ‹‘Ù]›Ü\J\HŠK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
KÙ[XİÜ‹‘Ù]›Ü\J›İ]›İ[™ÈŠK‘Ù]\œ˜^S[™İ

JNÂˆ\ÜÙ\•YJÙ[XİÜ‹‘Ù]›Ü\Jš[\œ\Ù^\İØÛÛ›™Xİ[ÛœÈŠK‘Ù]›ÛÛX[Š
JNÂ‚ˆ˜\ˆ›İ]HH›Ûİ‘Ù]›Ü\Jœ›İ]HŠNÂˆ\ÜÙ\•YJ›İ]K‘Ù]›Ü\J˜]]×Ù]XİÚ[\™˜XÙHŠK‘Ù]›ÛÛX[Š
JNÂˆ\ÜÙ\‘\]X[
™\™Xİ‹›İ]K‘Ù]›Ü\J™š[˜[ŠK‘Ù]İš[™Ê
JNÂˆ˜\ˆ[\ÈH›İ]K‘Ù]›Ü\Jœ[\ÈŠK‘[[Y\˜]P\œ˜^J
K•Ğ\œ˜^J
NÂˆ\ÜÙ\‘\]X[
‹[\Ë“[™İ
NÂˆ˜\ˆœÔ[HH[\ÖÌNÂˆ\ÜÙ\‘\]X[
šZ˜XÚËYœÈ‹œÔ[K‘Ù]›Ü\J˜Xİ[ÛˆŠK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
LËœÔ[K‘Ù]›Ü\JœÜŠK‘Ù][ÌŠ
JNÂˆ˜\ˆÙ[XİY[HH[\ÖÌWNÂˆ\ÜÙ\‘\]X[
›][KY[H‹Ù[XİY[K‘Ù]›Ü\J›İ]›İ[™ŠK‘Ù]İš[™Ê
JNÂˆ\ÜÙ\‘\]X[
‹Ù[XİY[K‘Ù]›Ü\Jœ›ØÙ\Ü×Ü]ŠK‘Ù]\œ˜^S[™İ

JNÂˆB‚ˆÕ[ÜWBˆÒ[›[™Q]J˜˜Y[™Ú[ŠWBˆÒ[›[™Q]J™^[\K\İ››İXK\ÜŠWBˆÒ[›[™Q]J™^[\K\İŒŠWBˆX›XÈ›ÚY™Z™XİÒ[˜[Y[™Ú[Êİš[™È[™Ú[
BˆÂˆ˜\ˆ]ÈH]Ê
K•Ğ\œ˜^J
NÂˆ]ÖÌHH]ÖÌHÚ]È[™Ú[H[™Ú[NÂˆ˜\ˆ™\]Y\İH™]ÈÛÛ›™Xİ™\]Y\İ
™È‹ĞÎ—Ø[Y\×Ø[YK™^H—K]Ë][\]

JNÂˆ\ÜÙ\•›İÜÏ[˜[Y]Q^Ù\[ÛŠ

HOˆÚ[™Ğ›ŞÛÛ™šYĞZ[\‹Z[
™\]Y\İ™]È[›™[Y[]JœX›XÈ‹™]Èİš[™Ê	ĞIË
JKNLŒJJNÂˆB‚ˆš]˜]Hİ]XÈT™XYÛ›S\İ[›™[]]Üš^˜][Ûˆ]Ê
HO‚ˆÂˆ™]È[›™[]]Üš^˜][ÛŠŒNNLKŒLŒŒLNŒ‹™]Èİš[™Ê	Ğ‰Ë
KŒLŒŒˆ‹ÈŒKŒKŒKŒH—K]U[YSÙ™œÙ]•]Ó›İËYZ[]\ÊJJKˆ™]È[›™[]]Üš^˜][ÛŠŒNNLKŒLŒŒNLNŒ‹™]Èİš[™Ê	ĞÉË
KŒLKŒŒˆ‹ÈŒKŒKŒKŒH—K]U[YSÙ™œÙ]•]Ó›İËYZ[]\ÊJJBˆNÂˆš]˜]Hİ]XÈ][\]]]Üš^˜][Ûˆ][\]

HOˆ™]ÊİZY“™]ÑİZY

K•Ôİš[™Ê
KÛÛ™\•Ğ˜\ÙMİš[™Ê™]È]VÌÌ—JKÈŒNNLKŒLŒŒNLŒH‹ŒNNLKŒLŒŒNNLŒH—JNÂŸB