const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createGameFieldRecorder, evaluateReport, validateCampaign } = require("../game-field-validation.cjs");

function passingReport(game, isp) {
  const started = Date.parse("2026-11-29T16:00:00.000Z");
  const samples = Array.from({ length: 121 }, (_, index) => ({
    at: new Date(started + index * 15_000).toISOString(), vpnStatus: "connected", activePaths: 2,
    gameDetected: true, processNames: [game === "pubg" ? "TslGame.exe" : "cod.exe"],
    server: { ip: "203.0.113.10", port: 3074, protocol: "UDP", confidence: "high" },
    measurement: { method: "ICMP", latencyMs: 72, jitterMs: 4, packetLossPct: 0 },
  }));
  const report = { schemaVersion: 1, id: `${game}-${isp}`, game, isp: { name: isp, access: "FTTH" },
    network: { publicIp: isp === "ISP A" ? "198.51.100.10" : "198.51.100.20" },
    startedAt: new Date(started).toISOString(), endedAt: new Date(started + 30 * 60_000).toISOString(), samples };
  report.evaluation = evaluateReport(report);
  return report;
}

test("recorder persists timestamped real samples and a report checksum", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hc-field-"));
  let time = Date.parse("2026-11-29T16:00:00.000Z");
  const recorder = createGameFieldRecorder({ root, now: () => new Date(time) });
  recorder.start({ game: "pubg", ispName: "ISP A", accessType: "FTTH", observedPublicIp: "198.51.100.10" });
  assert.equal(createGameFieldRecorder({ root, now: () => new Date(time) }).status().game, "pubg");
  for (let index = 0; index < 121; index += 1) {
    recorder.sample({ detected: true, game: { id: "pubg", processes: [{ name: "TslGame.exe" }] },
      server: { ip: "203.0.113.10", port: 30000, protocol: "UDP", confidence: "high" },
      measurement: { method: "ICMP", latencyMs: 70, jitterMs: 3, packetLossPct: 0 } },
    { status: "connected", paths: [{}, {}] });
    time += 15_000;
  }
  const { report, reportPath } = recorder.finish();
  assert.equal(report.evaluation.pass, true);
  assert.match(report.evidenceHash, /^[a-f0-9]{64}$/);
  assert.equal(JSON.parse(fs.readFileSync(reportPath, "utf8")).samples.length, 121);
  fs.rmSync(root, { recursive: true, force: true });
});

test("short or discontinuous evidence cannot pass", () => {
  const report = passingReport("warzone", "ISP A");
  report.endedAt = new Date(Date.parse(report.startedAt) + 10 * 60_000).toISOString();
  report.samples.forEach((sample, index) => { if (index > 10) sample.server = null; });
  const result = evaluateReport(report);
  assert.equal(result.pass, false);
  assert.equal(result.gates.duration, false);
  assert.equal(result.gates.endpointContinuity, false);
});

test("campaign requires PUBG and Warzone on two distinct ISPs", () => {
  const incomplete = [passingReport("pubg", "ISP A"), passingReport("warzone", "ISP A")];
  assert.equal(validateCampaign(incomplete).pass, false);
  const complete = [...incomplete, passingReport("pubg", "ISP B"), passingReport("warzone", "ISP B")];
  assert.deepEqual(validateCampaign(complete).coverage, {
    pubg: { distinctIsps: 2, distinctPublicIps: 2, pass: true }, warzone: { distinctIsps: 2, distinctPublicIps: 2, pass: true },
  });
  assert.equal(validateCampaign(complete).pass, true);
});

test("recorder rejects unsupported games and concurrent runs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hc-field-"));
  const recorder = createGameFieldRecorder({ root });
  assert.throws(() => recorder.start({ game: "other", ispName: "ISP", accessType: "FTTH" }), /pubg or warzone/);
  recorder.start({ game: "warzone", ispName: "ISP", accessType: "5G", observedPublicIp: "198.51.100.10" });
  assert.throws(() => recorder.start({ game: "warzone", ispName: "ISP", accessType: "5G", observedPublicIp: "198.51.100.10" }), /already active/);
  fs.rmSync(root, { recursive: true, force: true });
});
