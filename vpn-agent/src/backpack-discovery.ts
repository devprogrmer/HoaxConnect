import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CommandRunner } from "./wireguard.js";

export type BackpackLink = { interfaceName: string; network: string; localIp: string;
  peerIp: string; reachable: boolean; latencyMs: number | null };

const runDefault: CommandRunner = async (file, args) => {
  const { stdout, stderr } = await promisify(execFile)(file, [...args],
    { encoding: "utf8", timeout: 5_000 });
  return { stdout, stderr };
};
const intIp = (ip: string) => ip.split(".").reduce((value, part) => (value * 256 + Number(part)) >>> 0, 0);
const textIp = (value: number) => [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join(".");

export async function discoverBackpackLinks(run: CommandRunner = runDefault): Promise<BackpackLink[]> {
  const raw = await run("ip", ["-j", "-4", "address", "show"]);
  const interfaces = JSON.parse(raw.stdout) as Array<{ ifname?: string; addr_info?: Array<{
    family?: string; local?: string; prefixlen?: number; scope?: string }> }>;
  const candidates: BackpackLink[] = [];
  for (const item of interfaces) {
    if (!item.ifname || !/^(?:bp\d+|backpack[0-9_.-]*)$/.test(item.ifname)) continue;
    for (const address of item.addr_info ?? []) {
      if (address.family !== "inet" || !address.local || ![30, 31].includes(address.prefixlen ?? 0)) continue;
      const prefix = address.prefixlen!;
      const local = intIp(address.local);
      const mask = prefix === 30 ? 0xfffffffc : 0xfffffffe;
      const network = local & mask;
      const peer = prefix === 30 ? (local === network + 1 ? network + 2 : network + 1) : local ^ 1;
      let reachable = false; let latencyMs: number | null = null;
      try {
        const ping = await run("ping", ["-I", item.ifname, "-c", "2", "-W", "2", textIp(peer)]);
        reachable = true;
        const match = /(?:rtt|round-trip)[^=]*= [^/]+\/([0-9.]+)\//.exec(ping.stdout);
        latencyMs = match ? Number(match[1]) : null;
      } catch { /* reported as unreachable */ }
      candidates.push({ interfaceName: item.ifname, network: `${textIp(network)}/${prefix}`,
        localIp: address.local, peerIp: textIp(peer), reachable, latencyMs });
    }
  }
  return candidates.slice(0, 32);
}
