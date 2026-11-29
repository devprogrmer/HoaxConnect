const fs = require("node:fs");
const { evaluateReport, validateCampaign } = require("../electron/game-field-validation.cjs");

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Usage: node scripts/validate-game-field-reports.cjs <report.json> [...]");
  process.exit(2);
}
const reports = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
for (const report of reports) {
  const result = evaluateReport(report);
  console.log(`${report.game} / ${report.isp?.name}: ${result.pass ? "PASS" : "FAIL"}`, result.gates, result.metrics);
}
const campaign = validateCampaign(reports);
console.log("Campaign:", campaign);
if (!campaign.pass) process.exitCode = 1;
