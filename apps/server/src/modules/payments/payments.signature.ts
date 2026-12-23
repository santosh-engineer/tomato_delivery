import { createHmac, timingSafeEqual } from "node:crypto";

export const MAX_WEBHOOK_SKEW_SECONDS = 300;

export interface ParsedSignatureHeader {
  timestamp: number;
  v1: string;
}

export function parseSignatureHeader(header: string | undefined): ParsedSignatureHeader | null {
  if (!header) return null;
  let timestamp: number | null = null;
  let v1: string | null = null;

  for (const part of header.split(",")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (key === "t") {
      if (!/^\d+$/.test(value)) return null;
      timestamp = Number(value);
    } else if (key === "v1") {
      if (!/^[a-fA-F0-9]{64}$/.test(value)) return null;
      v1 = value.toLowerCase();
    }
  }

  if (timestamp === null || !Number.isFinite(timestamp) || v1 === null) {
    return null;
  }

  return { timestamp, v1 };
}

export function computeWebhookSignature(
  secret: string,
  timestamp: number,
  rawBody: Buffer | string
): string {
  const hmac = createHmac("sha256", secret);
  hmac.update(`${timestamp}.`);
  hmac.update(rawBody);
  return hmac.digest("hex");
}

export function buildSignatureHeader(
  secret: string,
  timestamp: number,
  rawBody: Buffer | string
): string {
  const v1 = computeWebhookSignature(secret, timestamp, rawBody);
  return `t=${timestamp},v1=${v1}`;
}

export type SignatureVerificationResult =
  | { ok: true; timestamp: number }
  | { ok: false; reason: "MISSING_OR_MALFORMED" | "INVALID_SIGNATURE" | "STALE_TIMESTAMP" };

export function verifyWebhookSignature(
  secret: string,
  header: string | undefined,
  rawBody: Buffer,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000)
): SignatureVerificationResult {
  const parsed = parseSignatureHeader(header);
  if (!parsed) {
    return { ok: false, reason: "MISSING_OR_MALFORMED" };
  }

  const expectedHex = computeWebhookSignature(secret, parsed.timestamp, rawBody);
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(parsed.v1, "hex");

  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: "INVALID_SIGNATURE" };
  }

  if (Math.abs(nowUnixSeconds - parsed.timestamp) > MAX_WEBHOOK_SKEW_SECONDS) {
    return { ok: false, reason: "STALE_TIMESTAMP" };
  }

  return { ok: true, timestamp: parsed.timestamp };
}
