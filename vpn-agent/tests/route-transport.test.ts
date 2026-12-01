import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RouteTransport, type RouteGroup } from "../src/route-transport.js";
import type { CommandRunner } from "../src/wireguard.js";

const key = (c: string) => c.repeat(43) + "=";
function fixture(): RouteGroup {
  const groupId = randomUUID();
  return { groupId, configVersion: "1", phase: "staging", transportMode: "wireguard",
    backpackPeerIp: null, backpackLocalIp: null, publicIngressPort: 51820, role: "entry",
    interfaceName: `hcr${groupId.replace(/-/g, "").slice(0, 11)}`,
    linkAddress: "10.253.17.2/24", gatewayLinkIp: "10.253.17.1",
    gatewayEndpoint: "192.0.2.22:51820", linkPort: 51830, routingTable: 20101,
    multipathRelayPort: 51831, gatewayClientPort: 51820, multipathSessions: [],
    clientCidr: "10.143.0.0/24", gatewayPublicKey: key("A"),
    peers: [{ nodeId: randomUUID(), publicKey: key("B"),
      linkIp: "10.253.17.2", clientCidr: "10.143.0.0/24" }] };
}

test("staging installs dedicated WG only, and withdrawal removes owned resources", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hc-route-transport-"));
  const group = fixture();
  const calls: string[] = [];
  let exists = false;
  const runner: CommandRunner = async (file, args) => {
    const command = `${file} ${args.join(" ")}`;
    calls.push(command);
    if (file === "ip" && args[0] === "link" && args[1] === "show" && !exists) throw new Error("not found");
    if (file === "ip" && args[0] === "link" && args[1] === "add") exists = true;
    if (file === "ip" && args[0] === "link" && args[1] === "del") exists = false;
    if (command === "ip -4 route show table 20101") {
      throw Object.assign(new Error("Dump terminated"),
        { stderr: "Error: ipv4: FIB table does not exist.\nDump terminated\n" });
    }
    if (command === `wg show ${group.interfaceName} latest-handshakes`) return {
      stdout: `${key("A")}\t${Math.floor(Date.now() / 1000)}\n`, stderr: "" };
    return { stdout: "", stderr: "" };
  };
  const transport = new RouteTransport(dir, "hcx0", "eth0", runner);
  try {
    await transport.reconcile([group]);
    assert.equal(exists, true);
    assert.equal(await transport.health(group), false); // No actual link address exists in this mocked namespace.
    assert.match(calls.join("\n"), /allowed-ips 0\.0\.0\.0\/0 endpoint 192\.0\.2\.22:51830/);
    assert.ok(!calls.some((line) => line.startsWith("ip -4 rule add")));
    assert.deepEqual(JSON.parse(await readFile(join(dir, "route-transport-owned.json"), "utf8"))
      .map((item: { groupId: string }) => item.groupId), [group.groupId]);
    await transport.withdraw();
    assert.equal(exists, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Backpack transport reuses an existing interface and never creates or deletes a second tunnel", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hc-route-backpack-"));
  const group = { ...fixture(), phase: "active" as const, transportMode: "backpack" as const,
    interfaceName: "bp0", backpackPeerIp: "10.10.0.2", backpackLocalIp: "10.10.0.1" };
  const calls: string[] = [];
  const runner: CommandRunner = async (file, args) => {
    calls.push(`${file} ${args.join(" ")}`);
    return { stdout: "", stderr: "" };
  };
  const transport = new RouteTransport(dir, "hcx0", "eth0", runner, async () => "1");
  try {
    await transport.reconcile([group]);
    assert.equal(await transport.health(group), true);
    assert.ok(calls.includes("ip link show dev bp0"));
    assert.ok(calls.includes("ping -I bp0 -c 1 -W 2 10.10.0.2"));
    assert.ok(!calls.some((line) => line.startsWith("wg ")));
    assert.ok(!calls.some((line) => line === "ip link add dev bp0 type wireguard"));
    assert.ok(calls.some((line) => line.includes("dnat ip to 10.10.0.2:51820")));
    assert.ok(calls.some((line) => line.includes("snat ip to 10.10.0.1")));
    assert.ok(calls.some((line) => line.includes("iifname eth0 oifname bp0")));
    await transport.withdraw();
    assert.ok(!calls.some((line) => line === "ip link del dev bp0"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Backpack gateway keeps WireGuard on egress and sends outer replies back through Iran", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hc-route-backpack-gateway-"));
  const group = { ...fixture(), phase: "active" as const, transportMode: "backpack" as const,
    role: "gateway" as const, interfaceName: "bp0", backpackPeerIp: "10.10.0.1",
    backpackLocalIp: "10.10.0.2", clientCidr: null };
  const calls: string[] = [];
  let ruleInstalled = false;
  const runner: CommandRunner = async (file, args) => {
    const command = `${file} ${args.join(" ")}`; calls.push(command);
    if (command === "wg show hcx0 listen-port") return { stdout: "51820\n", stderr: "" };
    if (command === "ip -4 rule show") return { stdout: ruleInstalled ?
      "30101:\tfrom 10.10.0.2 lookup 20101\n" : "", stderr: "" };
    if (command === "ip -4 rule add pref 30101 from 10.10.0.2/32 lookup 20101") ruleInstalled = true;
    return { stdout: "", stderr: "" };
  };
  const transport = new RouteTransport(dir, "hcx0", "eth0", runner, async () => "1");
  try {
    await transport.reconcile([group]);
    assert.equal(await transport.health(group), true);
    assert.ok(calls.includes("ip -4 route replace default via 10.10.0.1 dev bp0 table 20101"));
    assert.ok(calls.includes("ip -4 rule add pref 30101 from 10.10.0.2/32 lookup 20101"));
    await transport.reconcile([group]);
    assert.equal(calls.filter((line) => line ===
      "ip -4 rule add pref 30101 from 10.10.0.2/32 lookup 20101").length, 1);
    assert.ok(!calls.some((line) => line.includes("dnat")));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rejects invalid allocations before running commands", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hc-route-validate-"));
  let called = false;
  const transport = new RouteTransport(dir, "hcx0", "eth0", async () => {
    called = true; return { stdout: "", stderr: "" };
  });
  try {
    await assert.rejects(() => transport.reconcile([{ ...fixture(), linkAddress: "10.1.1.999/24" }]));
    assert.equal(called, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
