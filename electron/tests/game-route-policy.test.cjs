const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveGameRoutePolicy } = require("../game-route-policy.cjs");

test("auto policy reserves three independent paths for competitive games", () => {
  const policy = resolveGameRoutePolicy([{ path: "C:\\Games\\PUBG\\TslGame.exe" }]);
  assert.deepEqual(policy, { id: "competitive", pathCount: 3, label: "Competitive gaming", automatic: true });
});

test("auto policy keeps normal applications on a bounded two-path profile", () => {
  const policy = resolveGameRoutePolicy([{ path: "C:\\Program Files\\Discord\\Discord.exe" }]);
  assert.equal(policy.id, "balanced");
  assert.equal(policy.pathCount, 2);
});

test("manual path count remains bounded while retaining the detected workload", () => {
  const policy = resolveGameRoutePolicy([{ path: "C:\\Games\\COD\\cod.exe" }], 5);
  assert.equal(policy.id, "competitive-manual");
  assert.equal(policy.pathCount, 5);
  assert.equal(policy.automatic, false);
  assert.throws(() => resolveGameRoutePolicy([{ path: "C:\\Games\\COD\\cod.exe" }], 1));
});
