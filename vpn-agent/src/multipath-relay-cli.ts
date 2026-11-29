import { readFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { openMultipathEntryRelay, openMultipathGateway } from "./multipath-relay.js";

function port(value: string | undefined, name: string) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) throw new Error(`${name} must be a valid UDP port`);
  return parsed;
}
function address(value: string | undefined, name: string) {
  if (!value || !isIPv4(value) || value === "0.0.0.0" && name !== "bind address") throw new Error(`${name} must be an explicit IPv4 address`);
  return value;
}

async function run() {
  const [mode, bindAddressText, bindPortText, targetAddressText, targetPortText] = process.argv.slice(2);
  if (mode !== "entry" && mode !== "gateway") throw new Error("Usage: multipath-relay-cli entry|gateway BIND_IP BIND_PORT TARGET_IP TARGET_PORT");
  const keyFile = process.env.HC_MULTIPATH_KEY_FILE;
  if (!keyFile) throw new Error("HC_MULTIPATH_KEY_FILE is required");
  const key = await readFile(keyFile);
  if (key.length !== 32) throw new Error("HC_MULTIPATH_KEY_FILE must contain exactly 32 binary bytes");
  const bindAddress = address(bindAddressText, "bind address");
  const bindPort = port(bindPortText, "bind port");
  const targetAddress = address(targetAddressText, "target address");
  const targetPort = port(targetPortText, "target port");
  const socket = mode === "entry"
    ? await openMultipathEntryRelay({ bindAddress, bindPort, gatewayAddress: targetAddress, gatewayPort: targetPort, key })
    : await openMultipathGateway({ bindAddress, bindPort, targetAddress, targetPort, key });
  socket.ref();
  process.stdout.write(`HC_MULTIPATH_RELAY_READY mode=${mode} address=${bindAddress}:${bindPort}\n`);
  const stop = () => socket.close(() => process.exit(0));
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
}

run().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : "multipath relay failed"}\n`); process.exitCode = 1; });
