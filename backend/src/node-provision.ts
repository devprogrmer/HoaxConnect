import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { createReadStream } from "node:fs";
import { stat, readFile } from "node:fs/promises";
import ssh2 from "ssh2";

const { Client } = ssh2;

export type ProvisionState = {
  id: string;
  nodeId: string;
  phase: "installing" | "awaiting_heartbeat" | "online" | "failed";
  error: string | null;
  startedAt: string;
};

const jobs = new Map<string, ProvisionState>();
const activeNodes = new Set<string>();
const MAX_JOBS = 100;
const REMOTE_TIMEOUT = 25 * 60_000;

export async function assertBundleReady(sourceRef: string): Promise<void> {
  if (!/^[0-9a-f]{40}$/.test(sourceRef)) throw new Error("Invalid release ref.");
  const root = process.env.HOAXCONNECT_NODE_BUNDLE_DIR || "/node-bundles";
  try {
    const info = await stat(`${root}/${sourceRef}.tar.gz`);
    const checksum = await readFile(`${root}/${sourceRef}.tar.gz.sha256`, "utf8");
    if (!info.isFile() || info.size < 1024 || info.size > 2_000_000_000 ||
      !/^[0-9a-f]{64}\s/.test(checksum)) throw new Error("invalid");
  } catch {
    throw new Error(`Node bundle for release ${sourceRef.slice(0, 8)} is unavailable. Run scripts/prepare-node-bundle.sh on the control server.`);
  }
}

export function provisionStatus(nodeId: string): ProvisionState | null {
  return jobs.get(nodeId) ?? null;
}

export function publicNodeIp(endpoint: string): string {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(endpoint);
  if (!match || isIP(match[1]!) !== 4) throw new Error("A public IPv4 endpoint is required for provisioning.");
  const octets = match[1]!.split(".").map(Number);
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127 || a! >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b! >= 64 && b! <= 127) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && octets[2] === 100))) ||
      (a === 192 && b === 0) || (a === 192 && b === 88) ||
      (a === 198 && b === 51) || (a === 203 && b === 0)) {
    throw new Error("Provisioning requires a routable public IPv4 endpoint.");
  }
  return match[1]!;
}

function fingerprint(key: Buffer): string {
  return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
}

function remote(client: InstanceType<typeof Client>, script: string): Promise<void> {
  return new Promise((resolve, reject) => {
    client.exec("bash -se", (error, channel) => {
      if (error) return reject(error);
      let output = "";
      const append = (data: Buffer) => { output = (output + data.toString("utf8")).slice(-4000); };
      channel.on("data", append);
      channel.stderr.on("data", append);
      channel.on("close", (code: number) => {
        if (code === 0) resolve();
        else reject(new Error(`Remote installer exited with ${code}. ${output.replace(/HOAXCONNECT_ENROLLMENT_TOKEN=.*/g, "[redacted]")}`));
      });
      channel.end(script);
    });
  });
}

async function sendBundle(client: InstanceType<typeof Client>, sourceRef: string, nodeId: string): Promise<string> {
  const root = process.env.HOAXCONNECT_NODE_BUNDLE_DIR || "/node-bundles";
  const local = `${root}/${sourceRef}.tar.gz`;
  const info = await stat(local);
  if (!info.isFile() || info.size < 1024 || info.size > 2_000_000_000) {
    throw new Error("Node bundle is missing or exceeds the 2 GB limit.");
  }
  const digest = (await readFile(`${local}.sha256`, "utf8")).split(/\s/)[0];
  if (!digest || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("Node bundle checksum is missing.");
  const directory = `/tmp/hoaxconnect-install-${nodeId}`;
  await remote(client, `set -eu\numask 077\nmkdir -p ${quote(directory)}\n`);
  const target = `${directory}/bundle.tar.gz`;
  await new Promise<void>((resolve, reject) => {
    client.sftp((error, sftp) => {
      if (error) return reject(error);
      // SSH2 streams directly from disk, keeping the API container's memory bounded.
      const input = createReadStream(local);
      const output = sftp.createWriteStream(target, { mode: 0o600 });
      input.once("error", reject);
      output.once("error", reject);
      output.once("close", () => resolve());
      input.pipe(output);
    });
  });
  return digest;
}

export function probeHost(host: string, port = 22): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let seen = "";
    const timer = setTimeout(() => { client.destroy(); reject(new Error("SSH host probe timed out.")); }, 10_000);
    client.on("error", (error) => { if (!seen) { clearTimeout(timer); reject(error); } });
    client.on("close", () => { if (seen) { clearTimeout(timer); resolve(seen); } });
    client.connect({
      host, port, username: "root", readyTimeout: 8_000,
      hostVerifier: (key: Buffer) => { seen = fingerprint(key); client.end(); return false; },
    });
  });
}

const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

export type InstallNode = {
  id: string;
  endpoint: string;
  cidr: string;
  port: number;
  capacity: number;
};

export function remoteInstaller(node: InstallNode, token: string, sourceRef: string, backendUrl: string, bundleDigest?: string): string {
  if (!/^[0-9a-f]{40}$/.test(sourceRef)) throw new Error("A pinned source commit is required.");
  publicNodeIp(node.endpoint);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(node.id) ||
      !/^[A-Za-z0-9_-]{20,128}$/.test(token) ||
      !/^https:\/\/[A-Za-z0-9.-]+$/.test(backendUrl) ||
      !Number.isInteger(node.port) || node.port < 1 || node.port > 65535 ||
      !Number.isInteger(node.capacity) || node.capacity < 1 || node.capacity > 100_000) {
    throw new Error("Provisioning inputs are invalid.");
  }
  const address = node.cidr.replace(/\.0\/(\d+)$/, ".1/$1");
  if (address === node.cidr || !/^10\.(?:\d{1,3}\.){2}1\/(?:1[6-9]|2\d|30)$/.test(address)) {
    throw new Error("Provisioning requires a private 10.x.x.0 CIDR with a .1 gateway.");
  }
  const project = `hcx-${node.id.slice(0, 8)}`;
  const directory = `/opt/hoaxconnect-node/${node.id}`;
  const bundleDirectory = `/tmp/hoaxconnect-install-${node.id}`;
  if (bundleDigest && !/^[0-9a-f]{64}$/.test(bundleDigest)) throw new Error("Invalid node bundle digest.");
  const env = [
    `HOAXCONNECT_BACKEND_URL=${backendUrl}`,
    `HOAXCONNECT_VPN_NODE_ID=${node.id}`,
    `HOAXCONNECT_ENROLLMENT_TOKEN=${token}`,
    `HOAXCONNECT_PUBLIC_ENDPOINT=${node.endpoint}`,
    "HOAXCONNECT_EGRESS_INTERFACE=${EGRESS}",
    "HOAXCONNECT_WG_INTERFACE=hcx0",
    `HOAXCONNECT_WG_ADDRESS=${address}`,
    `HOAXCONNECT_WG_PORT=${node.port}`,
    `HOAXCONNECT_CAPACITY_PEERS=${node.capacity}`,
    "HOAXCONNECT_RECONCILE_INTERVAL_MS=15000",
  ];
  // The token is carried only in the encrypted SSH stdin and in the mode 0600
  // remote env file until enrollment succeeds. Never put it in an SSH argument.
  return `set -euo pipefail
umask 077
test "$(id -u)" -eq 0 || { echo "Root SSH access is required"; exit 2; }
${bundleDigest ? `
test "$(sha256sum ${quote(bundleDirectory + "/bundle.tar.gz")} | cut -d ' ' -f1)" = ${quote(bundleDigest)} || { echo "Node bundle checksum mismatch"; exit 3; }
mkdir -p ${quote(directory)}
tar -xzf ${quote(bundleDirectory + "/bundle.tar.gz")} -C ${quote(bundleDirectory)}
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "Docker and Compose must be installed on this node before offline provisioning"; exit 4
fi
systemctl enable --now docker
docker load -i ${quote(bundleDirectory + "/image.tar")}
cp ${quote(bundleDirectory + "/vpn-node.bundle.compose.yml")} ${quote(directory + "/vpn-node.bundle.compose.yml")}
rm -rf ${quote(bundleDirectory)}
printf '%s\\n' 'net.ipv4.ip_forward = 1' >/etc/sysctl.d/90-hoaxconnect-vpn.conf
sysctl -q -p /etc/sysctl.d/90-hoaxconnect-vpn.conf
EGRESS="$(ip -4 route show default | awk '/default/ {for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}')"
test -n "$EGRESS"
cd ${quote(directory)}
` : `
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl nftables wireguard-tools iproute2
if ! command -v docker >/dev/null 2>&1; then apt-get install -y -qq docker.io; fi
if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y -qq docker-compose-plugin || apt-get install -y -qq docker-compose-v2
fi
systemctl enable --now docker
modprobe wireguard
printf '%s\\n' 'net.ipv4.ip_forward = 1' >/etc/sysctl.d/90-hoaxconnect-vpn.conf
sysctl -q -p /etc/sysctl.d/90-hoaxconnect-vpn.conf
EGRESS="$(ip -4 route show default | awk '/default/ {for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}')"
test -n "$EGRESS"
mkdir -p ${quote(directory)}
if test ! -d ${quote(directory + "/.git")}; then
  git clone -q https://github.com/devprogrmer/HoaxConnect.git ${quote(directory)}
fi
cd ${quote(directory)}
git fetch -q origin ${quote(sourceRef)}
git checkout -q --detach ${quote(sourceRef)}
install -m 0700 -d deploy
`}
${bundleDigest ? "cat >vpn-node.env <<EOF" : "cat >deploy/vpn-node.env <<EOF"}
${env.join("\n")}
EOF
ENV_FILE=${quote(bundleDigest ? "vpn-node.env" : "deploy/vpn-node.env")}
COMPOSE_FILE=${quote(bundleDigest ? "vpn-node.bundle.compose.yml" : "deploy/vpn-node.compose.yml")}
chmod 0600 "$ENV_FILE"
trap 'sed -i "/^HOAXCONNECT_ENROLLMENT_TOKEN=/d" "$ENV_FILE"' EXIT
export HOAXCONNECT_NODE_IMAGE_TAG=${quote(sourceRef)}
docker compose -p ${quote(project)} -f "$COMPOSE_FILE" config -q
${bundleDigest ? "" : `DOCKER_BUILDKIT=0 COMPOSE_DOCKER_CLI_BUILD=0 docker compose -p ${quote(project)} -f "$COMPOSE_FILE" build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim`}
docker compose -p ${quote(project)} -f "$COMPOSE_FILE" up -d --no-build
for i in $(seq 1 90); do
  CID="$(docker compose -p ${quote(project)} -f "$COMPOSE_FILE" ps -q vpn-agent)"
  if test -n "$CID" && docker exec "$CID" test -s /state/agent-identity.json; then break; fi
  sleep 1
done
test -n "\${CID:-}" && docker exec "$CID" test -s /state/agent-identity.json
sed -i '/^HOAXCONNECT_ENROLLMENT_TOKEN=/d' "$ENV_FILE"
docker compose -p ${quote(project)} -f "$COMPOSE_FILE" up -d --force-recreate --no-build
echo AGENT_ENROLLED
`;
}

export function startProvision(
  node: InstallNode,
  username: string,
  password: string,
  expectedFingerprint: string,
  token: string,
  sourceRef: string,
  backendUrl: string,
  onInstalled: () => Promise<boolean>,
  onFinished: () => Promise<void> = async () => undefined,
): ProvisionState {
  if (activeNodes.has(node.id)) throw new Error("Installation is already running for this node.");
  const host = publicNodeIp(node.endpoint);
  remoteInstaller(node, token, sourceRef, backendUrl);
  const job: ProvisionState = {
    id: randomUUID(), nodeId: node.id, phase: "installing",
    error: null, startedAt: new Date().toISOString(),
  };
  if (jobs.size >= MAX_JOBS) {
    const oldest = jobs.keys().next().value;
    if (oldest) jobs.delete(oldest);
  }
  jobs.set(node.id, job);
  activeNodes.add(node.id);
  void (async () => {
    const client = new Client();
    const timer = setTimeout(() => client.destroy(), REMOTE_TIMEOUT);
    try {
      await new Promise<void>((resolve, reject) => {
        client.once("ready", resolve);
        client.once("error", reject);
        client.once("close", () => reject(new Error("SSH connection closed.")));
        client.connect({
          host, port: 22, username, password, readyTimeout: 15_000,
          keepaliveInterval: 10_000,
          hostVerifier: (key: Buffer) => fingerprint(key) === expectedFingerprint,
        });
      });
      const digest = await sendBundle(client, sourceRef, node.id);
      await remote(client, remoteInstaller(node, token, sourceRef, backendUrl, digest));
      job.phase = "awaiting_heartbeat";
      for (let i = 0; i < 30; i++) {
        if (await onInstalled().catch(() => false)) { job.phase = "online"; break; }
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
      if (job.phase !== "online") throw new Error("Agent enrolled but no authenticated heartbeat arrived.");
    } catch (error) {
      job.phase = "failed";
      const message = error instanceof Error ? error.message : "";
      job.error = /All configured authentication methods failed|authentication failed/i.test(message)
        ? "SSH password authentication failed. Verify the root password and retry."
        : message.includes("Docker and Compose must be installed")
          ? "Docker and Compose are missing on this node. Install the host prerequisites, then retry the offline bundle."
          : message.includes("checksum mismatch")
            ? "Transferred node bundle checksum did not match. Retry the transfer."
            : "Installation failed after SSH login. Check node disk, Docker and agent logs; retry with a fresh enrollment token.";
    } finally {
      clearTimeout(timer);
      client.end();
      activeNodes.delete(node.id);
      await onFinished().catch(() => undefined);
    }
  })();
  return job;
}
