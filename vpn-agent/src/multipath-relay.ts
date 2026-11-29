import { createSocket, type RemoteInfo, type Socket } from "node:dgram";
import {
  AdaptiveMultipathReceiver, AdaptiveMultipathSender, decodeMultipathFrame, multipathSessionId,
  type PathQuality,
} from "./adaptive-multipath.js";

type Peer = { address: string; port: number; updatedAt: number };
type KeySource = { key?: Buffer; resolveKey?: (sessionId: string) => Buffer | undefined };
function keyFor(packet: Buffer, source: KeySource) {
  const id = multipathSessionId(packet);
  return id ? source.key ?? source.resolveKey?.(id) : undefined;
}

function bind(socket: Socket, address: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(port, address, () => { socket.off("error", reject); resolve(); });
  });
}

function send(socket: Socket, packet: Buffer, port: number, address: string) {
  socket.send(packet, port, address, () => {});
}

/**
 * Iran-side stateless payload relay. Uplink frames are passed to Turkey without
 * termination. Authenticated downlink frames are returned only to the client
 * that most recently proved ownership of that session id.
 */
export async function openMultipathEntryRelay(options: {
  bindAddress: string; bindPort: number; gatewayAddress: string; gatewayPort: number;
} & KeySource) {
  const socket = createSocket("udp4");
  const clients = new Map<string, Peer>();
  socket.on("message", (packet, remote) => {
    let frame;
    const key = keyFor(packet, options); if (!key) return;
    try { frame = decodeMultipathFrame(packet, key); } catch { return; }
    const session = frame.sessionId.toString("hex");
    if (frame.direction === "uplink") {
      clients.set(session, { address: remote.address, port: remote.port, updatedAt: Date.now() });
      send(socket, packet, options.gatewayPort, options.gatewayAddress);
      return;
    }
    if (remote.port !== options.gatewayPort) return;
    const client = clients.get(session);
    if (client && Date.now() - client.updatedAt <= 10 * 60_000) send(socket, packet, client.port, client.address);
  });
  await bind(socket, options.bindAddress, options.bindPort);
  socket.unref();
  return socket;
}

/** Turkey-side deduplicator. One upstream UDP socket per authenticated session
 * preserves its NAT tuple. Replies are replicated through at most two recently
 * observed Iran entries; the client performs the matching downlink dedup. */
export async function openMultipathGateway(options: {
  bindAddress: string; bindPort: number; targetAddress: string; targetPort: number;
} & KeySource) {
  const socket = createSocket("udp4");
  const sessions = new Map<string, {
    receiver: AdaptiveMultipathReceiver; sender: AdaptiveMultipathSender;
    upstream: Socket; paths: Map<number, Peer>; lastSeen: number;
  }>();

  socket.on("message", (packet, remote: RemoteInfo) => {
    let frame;
    const key = keyFor(packet, options); if (!key) return;
    try { frame = decodeMultipathFrame(packet, key); } catch { return; }
    if (frame.direction !== "uplink") return;
    const id = frame.sessionId.toString("hex");
    let session = sessions.get(id);
    if (!session) {
      const upstream = createSocket("udp4");
      session = {
        receiver: new AdaptiveMultipathReceiver(key, "uplink"),
        sender: new AdaptiveMultipathSender(frame.sessionId, key, "downlink"),
        upstream, paths: new Map(), lastSeen: Date.now(),
      };
      sessions.set(id, session);
      const owned = session;
      upstream.on("message", (reply) => {
        const paths = [...owned.paths.entries()].filter(([, peer]) => Date.now() - peer.updatedAt <= 60_000);
        if (!paths.length) return;
        const quality: PathQuality[] = paths.map(([pathId], index) => ({
          id: pathId, rttMs: 20 + index, jitterMs: paths.length > 1 ? 10 : 0,
          loss: paths.length > 1 ? 0.02 : 0, healthy: true,
        }));
        for (const copy of owned.sender.frame(reply, quality)) {
          const peer = owned.paths.get(copy.pathId);
          if (peer) send(socket, copy.packet, peer.port, peer.address);
        }
      });
    }
    session.lastSeen = Date.now();
    session.paths.set(frame.pathId, { address: remote.address, port: remote.port, updatedAt: Date.now() });
    const payload = session.receiver.receive(packet);
    if (payload) session.upstream.send(payload, options.targetPort, options.targetAddress);
  });
  await bind(socket, options.bindAddress, options.bindPort);
  socket.unref();

  const cleanup = setInterval(() => {
    for (const [id, session] of sessions) {
      if (Date.now() - session.lastSeen > 10 * 60_000) { session.upstream.close(); sessions.delete(id); }
    }
  }, 30_000);
  cleanup.unref();
  socket.once("close", () => { clearInterval(cleanup); for (const session of sessions.values()) session.upstream.close(); });
  return socket;
}
