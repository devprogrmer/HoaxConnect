import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { test } from "node:test";
import { AdaptiveMultipathReceiver, AdaptiveMultipathSender } from "../src/adaptive-multipath.ts";
import { openMultipathEntryRelay, openMultipathGateway } from "../src/multipath-relay.ts";

function bind(socket: Socket) { return new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve)); }
function receive(socket: Socket, timeout = 1_000) { return new Promise<Buffer>((resolve, reject) => {
  const timer = setTimeout(() => { socket.off("message", onMessage); reject(new Error("UDP timeout")); }, timeout);
  const onMessage = (packet: Buffer) => { clearTimeout(timer); resolve(packet); };
  socket.once("message", onMessage);
}); }

test("two Iran relays converge on one Turkey NAT socket and deduplicate both directions", async (t) => {
  const key = randomBytes(32); const sessionId = randomBytes(16);
  const target = createSocket("udp4"); await bind(target); t.after(() => target.close());
  let upstreamDeliveries = 0;
  target.on("message", (packet, peer) => { upstreamDeliveries += 1; target.send(Buffer.concat([Buffer.from("reply:"), packet]), peer.port, peer.address); });

  const gateway = await openMultipathGateway({ bindAddress: "127.0.0.1", bindPort: 0,
    targetAddress: "127.0.0.1", targetPort: target.address().port, key });
  t.after(() => gateway.close());
  const entry1 = await openMultipathEntryRelay({ bindAddress: "127.0.0.1", bindPort: 0,
    gatewayAddress: "127.0.0.1", gatewayPort: gateway.address().port, key });
  const entry2 = await openMultipathEntryRelay({ bindAddress: "127.0.0.1", bindPort: 0,
    gatewayAddress: "127.0.0.1", gatewayPort: gateway.address().port, key });
  t.after(() => { entry1.close(); entry2.close(); });
  const client = createSocket("udp4"); await bind(client); t.after(() => client.close());
  const sender = new AdaptiveMultipathSender(sessionId, key, "uplink");
  const receiver = new AdaptiveMultipathReceiver(key, "downlink");
  const copies = sender.frame(Buffer.from("hello"), [
    { id: 1, rttMs: 40, jitterMs: 12, loss: 0.04, healthy: true },
    { id: 2, rttMs: 45, jitterMs: 8, loss: 0.03, healthy: true },
  ]);
  const replies = [receive(client), receive(client)];
  client.send(copies.find((copy) => copy.pathId === 1)!.packet, entry1.address().port, "127.0.0.1");
  client.send(copies.find((copy) => copy.pathId === 2)!.packet, entry2.address().port, "127.0.0.1");
  const delivered = (await Promise.all(replies)).map((packet) => receiver.receive(packet)).filter(Boolean);
  assert.equal(upstreamDeliveries, 1);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0]!.toString(), "reply:hello");
});
