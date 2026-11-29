const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const net = require("node:net");

const GAMES = new Set(["pubg", "warzone"]);
const MIN_DURATION_MS = 30 * 60 * 1000;
const MIN_SAMPLES = 60;
const MAX_SAMPLES = 2_000;

function cleanLabel(value, field) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80)
    throw new TypeError(`${field} is required and must be at most 80 characters.`);
  return value.trim();
}

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

function isPeakHour(iso) {
  const hour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tehran", hour: "2-digit", hourCycle: "h23",
  }).format(new Date(iso)));
  return hour >= 18 && hour < 24;
}

function longestGap(samples, predicate) {
  let longest = 0;
  let started = null;
  for (const sample of samples) {
    const at = Date.parse(sample.at);
    if (!predicate(sample)) {
      if (started === null) started = at;
      longest = Math.max(longest, at - started);
    } else started = null;
  }
  return Math.round(longest / 1000);
}

function evaluateReport(report) {
  const samples = Array.isArray(report.samples) ? report.samples : [];
  const durationMs = Math.max(0, Date.parse(report.endedAt) - Date.parse(report.startedAt));
  const ratio = (predicate) => samples.length ? samples.filter(predicate).length / samples.length : 0;
  const measurable = samples.filter((s) => Number.isFinite(s.measurement?.packetLossPct));
  const metrics = {
    durationMinutes: Math.round(durationMs / 6000) / 10,
    samples: samples.length,
    vpnConnectedPct: Math.round(ratio((s) => s.vpnStatus === "connected") * 1000) / 10,
    gameDetectedPct: Math.round(ratio((s) => s.gameDetected) * 1000) / 10,
    serverDetectedPct: Math.round(ratio((s) => s.server !== null) * 1000) / 10,
    longestServerGapSeconds: longestGap(samples, (s) => s.server !== null),
    latencyP95Ms: percentile(samples.map((s) => s.measurement?.latencyMs), 0.95),
    jitterP95Ms: percentile(samples.map((s) => s.measurement?.jitterMs), 0.95),
    lossP95Pct: percentile(samples.map((s) => s.measurement?.packetLossPct), 0.95),
    measurableSamples: measurable.length,
    peakHour: isPeakHour(report.startedAt),
  };
  const gates = {
    duration: durationMs >= MIN_DURATION_MS,
    sampleCount: samples.length >= MIN_SAMPLES,
    vpnContinuity: metrics.vpnConnectedPct >= 99,
    gameContinuity: metrics.gameDetectedPct >= 95,
    endpointContinuity: metrics.serverDetectedPct >= 90 && metrics.longestServerGapSeconds <= 45,
    peakHour: metrics.peakHour,
    quality: measurable.length < 20 || (metrics.lossP95Pct <= 5 && metrics.jitterP95Ms <= 35),
  };
  return { pass: Object.values(gates).every(Boolean), gates, metrics };
}

function validateCampaign(reports) {
  const evaluated = reports.map((report) => ({ ...report, evaluation: evaluateReport(report) }));
  const accepted = evaluated.filter((report) => report.evaluation.pass);
  const coverage = {};
  for (const game of GAMES) {
    const gameReports = accepted.filter((r) => r.game === game);
    const isps = new Set(gameReports.map((r) => r.isp.name.toLowerCase()));
    const publicIps = new Set(gameReports.map((r) => r.network?.publicIp).filter(Boolean));
    coverage[game] = { distinctIsps: isps.size, distinctPublicIps: publicIps.size, pass: isps.size >= 2 && publicIps.size >= 2 };
  }
  return { pass: Object.values(coverage).every((item) => item.pass), coverage, acceptedReports: accepted.length };
}

function createGameFieldRecorder({ root, now = () => new Date() }) {
  const reportsDirectory = path.join(root, "field-validation");
  let active = null;
  const activePath = path.join(reportsDirectory, "active.json");
  try {
    const restored = JSON.parse(fs.readFileSync(activePath, "utf8"));
    if (restored?.schemaVersion === 1 && GAMES.has(restored.game) && Array.isArray(restored.samples)) active = restored;
  } catch {}

  function snapshot() { return active ? JSON.parse(JSON.stringify(active)) : null; }
  function persist() {
    fs.mkdirSync(reportsDirectory, { recursive: true });
    const temporary = `${activePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(active, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, activePath);
  }

  return Object.freeze({
    start(input) {
      if (active) throw new Error("A field validation run is already active.");
      const game = String(input?.game || "").toLowerCase();
      if (!GAMES.has(game)) throw new TypeError("Game must be pubg or warzone.");
      active = {
        schemaVersion: 1, id: crypto.randomUUID(), game,
        isp: { name: cleanLabel(input?.ispName, "ISP name"), access: cleanLabel(input?.accessType, "Access type") },
        network: { publicIp: net.isIP(input?.observedPublicIp) ? input.observedPublicIp : (() => { throw new TypeError("A measured public IP is required."); })() },
        startedAt: now().toISOString(), endedAt: null, samples: [], evaluation: null,
      };
      persist();
      return snapshot();
    },
    sample(scan, vpnState) {
      if (!active) return null;
      if (active.samples.length >= MAX_SAMPLES) throw new Error("Field validation sample limit reached.");
      active.samples.push({
        at: now().toISOString(), vpnStatus: vpnState?.status || "unknown",
        activePaths: Array.isArray(vpnState?.paths) ? vpnState.paths.length : 0,
        gameDetected: scan?.detected === true && scan?.game?.id === active.game,
        processNames: Array.isArray(scan?.game?.processes) ? scan.game.processes.map((item) => item.name).slice(0, 8) : [],
        server: scan?.server ? { ip: scan.server.ip, port: scan.server.port, protocol: scan.server.protocol, confidence: scan.server.confidence } : null,
        measurement: scan?.measurement ? {
          method: scan.measurement.method,
          latencyMs: Number.isFinite(scan.measurement.latencyMs) ? scan.measurement.latencyMs : null,
          jitterMs: Number.isFinite(scan.measurement.jitterMs) ? scan.measurement.jitterMs : null,
          packetLossPct: Number.isFinite(scan.measurement.packetLossPct) ? scan.measurement.packetLossPct : null,
        } : null,
      });
      persist();
      return { samples: active.samples.length, startedAt: active.startedAt };
    },
    finish() {
      if (!active) throw new Error("No field validation run is active.");
      active.endedAt = now().toISOString();
      active.evaluation = evaluateReport(active);
      active.evidenceHash = crypto.createHash("sha256")
        .update(JSON.stringify({ ...active, evaluation: undefined, evidenceHash: undefined }))
        .digest("hex");
      fs.mkdirSync(reportsDirectory, { recursive: true });
      const reportPath = path.join(reportsDirectory, `${active.startedAt.replace(/[:.]/g, "-")}-${active.game}-${active.id}.json`);
      fs.writeFileSync(reportPath, JSON.stringify(active, null, 2), { mode: 0o600 });
      try { fs.unlinkSync(activePath); } catch {}
      const report = snapshot();
      active = null;
      return { report, reportPath };
    },
    status: snapshot,
  });
}

module.exports = { createGameFieldRecorder, evaluateReport, validateCampaign, MIN_DURATION_MS, MIN_SAMPLES };
