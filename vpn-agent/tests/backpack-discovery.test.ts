import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverBackpackLinks } from "../src/backpack-discovery.js";

test("discovers and measures only bounded Backpack point-to-point interfaces", async () => {
  const calls: string[] = [];
  const links = await discoverBackpackLinks(async (file, args) => {
    const command = `${file} ${args.join(" ")}`; calls.push(command);
    if (file === "ip") return { stdout: JSON.stringify([
      { ifname: "eth0", addr_info: [{ family: "inet", local: "192.0.2.10", prefixlen: 24 }] },
      { ifname: "bp0", addr_info: [{ family: "inet", local: "10.10.0.1", prefixlen: 30 }] },
    ]), stderr: "" };
    return { stdout: "rtt min/avg/max/mdev = 40.000/42.500/45.000/2.500 ms\n", stderr: "" };
  });
  assert.deepEqual(links, [{ interfaceName: "bp0", network: "10.10.0.0/30",
    localIp: "10.10.0.1", peerIp: "10.10.0.2", reachable: true, latencyMs: 42.5 }]);
  assert.ok(calls.includes("ping -I bp0 -c 2 -W 2 10.10.0.2"));
});
