import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import {
  AdaptiveMultipathReceiver, AdaptiveMultipathSender, AdaptiveReplicationPolicy,
  decodeMultipathFrame, encodeMultipathFrame, MULTIPATH_FRAME_OVERHEAD, MultipathReplayWindow,
  type PathQuality,
} from "../src/adaptive-multipath.ts";

const good: PathQuality = { id: 1, rttMs: 42, jitterMs: 2, loss: 0, healthy: true };
const impaired: PathQuality = { id: 2, rttMs: 55, jitterMs: 14, loss: 0.08, healthy: true };

test("authenticates bounded frames and rejects tampering", () => {
  const key = randomBytes(32); const sessionId = randomBytes(16); const payload = Buffer.from("game-packet");
  const packet = encodeMultipathFrame({ sessionId, sequence: 9n, direction: "uplink", pathId: 2, payload }, key);
  assert.equal(packet.length, payload.length + MULTIPATH_FRAME_OVERHEAD);
  assert.deepEqual(decodeMultipathFrame(packet, key), { sessionId, sequence: 9n, direction: "uplink", pathId: 2, payload });
  packet[35] ^= 1;
  assert.throws(() => decodeMultipathFrame(packet, key), /authentication tag/);
});

test("bounded replay window accepts reordering once and rejects old or duplicate packets", () => {
  const window = new MultipathReplayWindow();
  assert.equal(window.accept(10n), true);
  assert.equal(window.accept(12n), true);
  assert.equal(window.accept(11n), true);
  assert.equal(window.accept(11n), false);
  assert.equal(window.accept(300n), true);
  assert.equal(window.accept(10n), false);
});

test("uses one healthy path normally and at most two paths while quality is impaired", () => {
  const policy = new AdaptiveReplicationPolicy();
  assert.deepEqual(policy.select([good, { ...impaired, loss: 0, jitterMs: 3 }]), [1]);
  assert.deepEqual(policy.select([{ ...good, loss: 0.03 }, impaired]), [1, 2]);
  assert.equal(policy.select([{ ...good, loss: 0.5 }, impaired, { ...good, id: 3, loss: 0.03 }]).length, 2);
});

test("duplicates both directions across independent paths but delivers every packet at most once", () => {
  const key = randomBytes(32); const session = randomBytes(16);
  const up = new AdaptiveMultipathSender(session, key, "uplink");
  const down = new AdaptiveMultipathSender(session, key, "downlink");
  const gateway = new AdaptiveMultipathReceiver(key, "uplink");
  const client = new AdaptiveMultipathReceiver(key, "downlink");
  const degraded = [{ ...good, loss: 0.05 }, impaired];

  for (let index = 0; index < 100; index += 1) {
    const payload = Buffer.from(`u:${index}`);
    const copies = up.frame(payload, degraded);
    assert.equal(copies.length, 2);
    // Simulate alternating total loss on either path and duplicate/reordered arrival on healthy rounds.
    const arrivals = index % 2 ? [copies[1]!] : index % 4 ? [copies[0]!] : [copies[1]!, copies[0]!];
    const delivered = arrivals.map((copy) => gateway.receive(copy.packet)).filter(Boolean);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0]!.toString(), payload.toString());

    const reply = Buffer.from(`d:${index}`); const returnCopies = down.frame(reply, degraded);
    const returnDelivered = [...returnCopies].reverse().map((copy) => client.receive(copy.packet)).filter(Boolean);
    assert.equal(returnDelivered.length, 1);
    assert.equal(returnDelivered[0]!.toString(), reply.toString());
  }
});
