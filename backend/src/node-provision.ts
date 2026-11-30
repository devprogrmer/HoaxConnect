import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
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
const REMOTE_TIMEOUT = 6 * 60_000;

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

export function remoteInstaller(node: InstallNode, token: string, sourceRef: string, backendUrl: string): string {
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
cat >deploy/vpn-node.env <<EOF
${env.join("\n")}
EOF
chmod 0600 deploy/vpn-node.env
trap 'sed -i "/^HOAXCONNECT_ENROLLMENT_TOKEN=/d" deploy/vpn-node.env' EXIT
docker compose -p ${quote(project)} -f deploy/vpn-node.compose.yml config -q
docker compose -p ${quote(project)} -f deploy/vpn-node.compose.yml build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim
docker compose -p ${quote(project)} -f deploy/vpn-node.compose.yml up -d --no-build
for i in $(seq 1 90); do
  CID="$(docker compose -p ${quote(project)} -f deploy/vpn-node.compose.yml ps -q vpn-agent)"
  if test -n "$CID" && docker exec "$CID" test -s /state/agent-identity.json; then break; fi
  sleep 1
done
test -n "\${CID:-}" && docker exec "$CID" test -s /state/agent-identity.json
sed -i '/^HOAXCONNECT_ENROLLMENT_TOKEN=/d' deploy/vpn-node.env
docker compose -p ${quote(project)} -f deploy/vpn-node.compose.yml up -d --force-recreate --no-build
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
  const script = remoteInstaller(node, token, sourceRef, backendUrl);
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
      await remote(client, script);
      job.phase = "awaiting_heartbeat";
      for (let i = 0; i < 30; i++) {
        if (await onInstalled().catch(() => false)) { job.phase = "online"; break; }
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
      if (job.phase !== "online") throw new Error("Agent enrolled but no authenticated heartbeat arrived.");
    } catch {
      job.phase = "failed";
      job.error = "Installation failed. Check SSH access, server disk, Docker and agent logs; generate a fresh enrollment token before retrying.";
    } finally {
      clearTimeout(timer);
      client.end();
      activeNodes.delete(node.id);
      await onFinished().catch(() => undefined);
    }
  })();
  return job;
}
