import { createHmac, timingSafeEqual } from "node:crypto";

const magic = Buffer.from("HCMP");
const version = 1;
const tagLength = 16;
const headerLength = 34;

export const MULTIPATH_FRAME_OVERHEAD = headerLength + tagLength;
export const MULTIPATH_MAX_PAYLOAD = 65_507 - MULTIPATH_FRAME_OVERHEAD;

export type MultipathDirection = "uplink" | "downlink";

export interface PathQuality {
  id: number;
  rttMs: number;
  jitterMs: number;
  loss: number;
  healthy: boolean;
}

export interface DecodedMultipathFrame {
  sessionId: Buffer;
  sequence: bigint;
  direction: MultipathDirection;
  pathId: number;
  payload: Buffer;
}

function validateKey(key: Buffer) {
  if (key.length !== 32) throw new Error("Multipath authentication requires a 32-byte key");
}

function authenticationTag(key: Buffer, packetWithoutTag: Buffer) {
  return createHmac("sha256", key).update("hoaxconnect-multipath-v1\0")
    .update(packetWithoutTag).digest().subarray(0, tagLength);
}

export function encodeMultipathFrame(input: DecodedMultipathFrame, key: Buffer): Buffer {
  validateKey(key);
  if (input.sessionId.length !== 16) throw new Error("Multipath session id must be 16 bytes");
  if (input.sequence < 0n || input.sequence > 0xffffffffffffffffn) throw new Error("Invalid multipath sequence");
  if (!Number.isInteger(input.pathId) || input.pathId < 0 || input.pathId > 255) throw new Error("Invalid multipath path id");
  if (input.payload.length > MULTIPATH_MAX_PAYLOAD) throw new Error("Multipath payload exceeds the UDP frame bound");

  const header = Buffer.alloc(headerLength);
  magic.copy(header, 0);
  header[4] = version;
  header[5] = input.direction === "downlink" ? 1 : 0;
  header[6] = input.pathId;
  input.sessionId.copy(header, 8);
  header.writeBigUInt64BE(input.sequence, 24);
  header.writeUInt16BE(input.payload.length, 32);
  const authenticated = Buffer.concat([header, input.payload]);
  return Buffer.concat([authenticated, authenticationTag(key, authenticated)]);
}

export function decodeMultipathFrame(packet: Buffer, key: Buffer): DecodedMultipathFrame {
  validateKey(key);
  if (packet.length < MULTIPATH_FRAME_OVERHEAD || !packet.subarray(0, 4).equals(magic) || packet[4] !== version) {
    throw new Error("Invalid multipath frame");
  }
  const payloadLength = packet.readUInt16BE(32);
  if (packet.length !== MULTIPATH_FRAME_OVERHEAD + payloadLength) throw new Error("Invalid multipath frame length");
  const authenticated = packet.subarray(0, packet.length - tagLength);
  const receivedTag = packet.subarray(packet.length - tagLength);
  if (!timingSafeEqual(receivedTag, authenticationTag(key, authenticated))) throw new Error("Invalid multipath authentication tag");
  if ((packet[5] ?? 0) > 1) throw new Error("Invalid multipath direction");
  return {
    sessionId: Buffer.from(packet.subarray(8, 24)),
    sequence: packet.readBigUInt64BE(24),
    direction: packet[5] === 1 ? "downlink" : "uplink",
    pathId: packet[6]!,
    payload: Buffer.from(packet.subarray(headerLength, headerLength + payloadLength)),
  };
}

export function multipathSessionId(packet: Buffer): string | null {
  if (packet.length < MULTIPATH_FRAME_OVERHEAD || !packet.subarray(0, 4).equals(magic) || packet[4] !== version) return null;
  return packet.subarray(8, 24).toString("hex");
}

/** A bounded 256-packet replay window. It accepts reordering but never delivers a duplicate. */
export class MultipathReplayWindow {
  private highest = -1n;
  private bitmap = 0n;
  private static readonly width = 256n;
  private static readonly mask = (1n << MultipathReplayWindow.width) - 1n;

  accept(sequence: bigint): boolean {
    if (sequence < 0n) return false;
    if (this.highest < 0n) {
      this.highest = sequence;
      this.bitmap = 1n;
      return true;
    }
    if (sequence > this.highest) {
      const shift = sequence - this.highest;
      this.bitmap = shift >= MultipathReplayWindow.width ? 1n : ((this.bitmap << shift) | 1n) & MultipathReplayWindow.mask;
      this.highest = sequence;
      return true;
    }
    const behind = this.highest - sequence;
    if (behind >= MultipathReplayWindow.width) return false;
    const bit = 1n << behind;
    if ((this.bitmap & bit) !== 0n) return false;
    this.bitmap |= bit;
    return true;
  }
}

export class AdaptiveReplicationPolicy {
  select(qualities: readonly PathQuality[]): number[] {
    const healthy = qualities.filter((path) => path.healthy && path.loss >= 0 && path.loss <= 1 && path.rttMs >= 0)
      .sort((left, right) => this.score(left) - this.score(right));
    if (!healthy.length) throw new Error("No healthy multipath route is available");
    const best = healthy[0]!;
    const replicate = healthy.length > 1 && (best.loss >= 0.02 || best.jitterMs >= 10 || best.rttMs >= 120);
    return replicate ? [best.id, healthy[1]!.id] : [best.id];
  }

  private score(path: PathQuality) {
    return path.rttMs + path.jitterMs * 2 + path.loss * 500;
  }
}

export class AdaptiveMultipathSender {
  private sequence = 0n;
  constructor(private readonly sessionId: Buffer, private readonly key: Buffer,
    private readonly direction: MultipathDirection, private readonly policy = new AdaptiveReplicationPolicy()) {
    if (sessionId.length !== 16) throw new Error("Multipath session id must be 16 bytes");
    validateKey(key);
  }

  frame(payload: Buffer, qualities: readonly PathQuality[]) {
    const sequence = this.sequence++;
    return this.policy.select(qualities).map((pathId) => ({ pathId, sequence,
      packet: encodeMultipathFrame({ sessionId: this.sessionId, sequence, direction: this.direction, pathId, payload }, this.key) }));
  }
}

export class AdaptiveMultipathReceiver {
  private readonly windows = new Map<string, MultipathReplayWindow>();
  constructor(private readonly key: Buffer, private readonly expectedDirection: MultipathDirection) { validateKey(key); }

  receive(packet: Buffer): Buffer | null {
    const frame = decodeMultipathFrame(packet, this.key);
    if (frame.direction !== this.expectedDirection) return null;
    const identity = `${frame.sessionId.toString("hex")}:${frame.direction}`;
    let window = this.windows.get(identity);
    if (!window) { window = new MultipathReplayWindow(); this.windows.set(identity, window); }
    return window.accept(frame.sequence) ? frame.payload : null;
  }
}
