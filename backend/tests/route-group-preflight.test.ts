import assert from "node:assert/strict";
import test from "node:test";

import { inspectRouteInventory, type InventoryNode } from "../src/route-group-preflight.js";

const now = Date.now();
function node(id: string, country: string, cidr: string): InventoryNode {
  return { id, country_code: country, status: "online", enabled: true,
    last_seen_at: new Date(now), public_endpoint: "198.51.100.10:51820",
    public_key: `${"A".repeat(43)}=`, tunnel_cidr: cidr, listen_port: 51820 };
}

test("route inventory accepts any non-Iran egress country", () => {
  for (const country of ["TR", "DE", "NL", "SE"]) {
    const result = inspectRouteInventory({ gateway_node_id: "egress", entry_node_ids: ["iran"],
      nodes: [node("egress", country, "10.88.10.0/24"), node("iran", "IR", "10.88.1.0/24")] }, now);
    assert.equal(result.inventory_ready, true, `${country}: ${JSON.stringify(result.findings)}`);
  }
});

test("route inventory rejects an Iran node as egress and a foreign entry", () => {
  const result = inspectRouteInventory({ gateway_node_id: "egress", entry_node_ids: ["entry"],
    nodes: [node("egress", "IR", "10.88.10.0/24"), node("entry", "DE", "10.88.1.0/24")] }, now);
  assert.equal(result.inventory_ready, false);
  assert.equal(result.findings.filter((finding) => finding.code === "WRONG_ROLE_COUNTRY").length, 2);
});
