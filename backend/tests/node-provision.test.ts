import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import ssh2 from "ssh2";
import { probeHost, publicNodeIp, remoteInstaller } from "../src/node-provision.js";

const { Server } = ssh2;

const node = {
  id: "9ab914e8-f3c0-4f00-8d57-7f8d6be4c96b",
  endpoint: "64.49.15.215:51820",
  cidr: "10.88.1.0/24",
  port: 51820,
  capacity: 100,
};
const sha = "35376e770a1e1ebe0269fc8a58295c0702244d43";

test("provisioning refuses loopback, private and malformed SSH targets", () => {
  assert.equal(publicNodeIp(node.endpoint), "64.49.15.215");
  for (const endpoint of ["127.0.0.1:51820", "10.0.0.1:51820", "172.17.0.1:51820",
    "192.168.1.1:51820", "169.254.2.2:51820", "203.0.113.1:51820",
    "localhost:51820", "64.49.15.215;whoami:51820"]) {
    assert.throws(() => publicNodeIp(endpoint), /public IPv4/);
  }
});

test("remote installer pins the source, isolates Compose and removes the enrollment token", () => {
  const script = remoteInstaller(node, "A".repeat(43), sha, "https://api.hoaxnet.ir");
  assert.match(script, /git checkout -q --detach '[0-9a-f]{40}'/);
  assert.match(script, /HOAXCONNECT_WG_ADDRESS=10\.88\.1\.1\/24/);
  assert.match(script, /HOAXCONNECT_EGRESS_INTERFACE=\$\{EGRESS\}/);
  assert.match(script, /sed -i '\/\^HOAXCONNECT_ENROLLMENT_TOKEN=\/d'/);
  assert.match(script, /-p 'hcx-9ab914e8'/);
  assert.doesNotMatch(script, /cd \/opt\/HoaxConnect\n/);
  if (process.platform !== "win32") {
    const parsed = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
    assert.equal(parsed.status, 0, parsed.stderr);
  }
});

test("offline installer validates the transferred bundle and never fetches GitHub or a registry", () => {
  const script = remoteInstaller(node, "A".repeat(43), sha, "https://api.hoaxnet.ir", "c".repeat(64));
  assert.match(script, /sha256sum/);
  assert.match(script, /docker load -i/);
  assert.match(script, /vpn-node\.bundle\.compose\.yml/);
  assert.match(script, /HOAXCONNECT_NODE_IMAGE_TAG=/);
  assert.doesNotMatch(script, /git clone|git fetch|docker compose.* build|apt-get/);
  if (process.platform !== "win32") {
    const parsed = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
    assert.equal(parsed.status, 0, parsed.stderr);
  }
});

test("installer rejects unpinned source and invalid shell-facing inputs", () => {
  assert.throws(() => remoteInstaller(node, "A".repeat(43), "main", "https://api.hoaxnet.ir"), /pinned/);
  assert.throws(() => remoteInstaller({ ...node, endpoint: "64.49.15.215:51820\nfoo" },
    "A".repeat(43), sha, "https://api.hoaxnet.ir"), /public IPv4/);
  assert.throws(() => remoteInstaller(node, "A'\nSHELL=bad", sha, "https://api.hoaxnet.ir"), /invalid/);
});

test("host fingerprint probe observes the SSH key before authentication", async () => {
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
    .export({ type: "pkcs1", format: "pem" });
  const server = new Server({ hostKeys: [privateKey] });
  server.on("connection", (client) => {
    client.on("authentication", (context) => context.reject());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const key = await probeHost("127.0.0.1", address.port);
    assert.match(key, /^SHA256:[A-Za-z0-9+/]{43}$/);
  } finally {
    server.close();
  }
});
