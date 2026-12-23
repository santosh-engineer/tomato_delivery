import { describe, expect, it } from "vitest";
import {
  buildSignatureHeader,
  verifyWebhookSignature,
} from "../../apps/server/src/modules/payments/payments.signature.js";

const SECRET = "whsec_unit_test_secret";
const BODY = Buffer.from('{"id":"evt_1","type":"payment.succeeded","data":{"order_id":"abc","amount":100}}');
const NOW = 1_766_000_000;

describe("Payment webhook HMAC signature verification", () => {
  it("accepts a valid signature within 300s", () => {
    const header = buildSignatureHeader(SECRET, NOW - 120, BODY);
    const result = verifyWebhookSignature(SECRET, header, BODY, NOW);
    expect(result).toEqual({ ok: true, timestamp: NOW - 120 });
  });

  it("rejects missing or malformed header", () => {
    expect(verifyWebhookSignature(SECRET, undefined, BODY, NOW)).toEqual({
      ok: false,
      reason: "MISSING_OR_MALFORMED",
    });
    expect(verifyWebhookSignature(SECRET, "t=notnum,v1=deadbeef", BODY, NOW)).toEqual({
      ok: false,
      reason: "MISSING_OR_MALFORMED",
    });
  });

  it("rejects wrong secret and tampered raw bytes", () => {
    const wrongSecretHeader = buildSignatureHeader("wrong_secret", NOW, BODY);
    expect(verifyWebhookSignature(SECRET, wrongSecretHeader, BODY, NOW)).toEqual({
      ok: false,
      reason: "INVALID_SIGNATURE",
    });

    const validHeader = buildSignatureHeader(SECRET, NOW, BODY);
    const tampered = Buffer.from(BODY.toString("utf8").replace("100", "999"));
    expect(verifyWebhookSignature(SECRET, validHeader, tampered, NOW)).toEqual({
      ok: false,
      reason: "INVALID_SIGNATURE",
    });
  });

  it("rejects whitespace-altered body because verification uses raw bytes", () => {
    const validHeader = buildSignatureHeader(SECRET, NOW, BODY);
    const spaced = Buffer.from(BODY.toString("utf8") + " ");
    expect(verifyWebhookSignature(SECRET, validHeader, spaced, NOW)).toEqual({
      ok: false,
      reason: "INVALID_SIGNATURE",
    });
  });

  it("rejects timestamps older or newer than 300 seconds", () => {
    const oldHeader = buildSignatureHeader(SECRET, NOW - 301, BODY);
    expect(verifyWebhookSignature(SECRET, oldHeader, BODY, NOW)).toEqual({
      ok: false,
      reason: "STALE_TIMESTAMP",
    });

    const futureHeader = buildSignatureHeader(SECRET, NOW + 301, BODY);
    expect(verifyWebhookSignature(SECRET, futureHeader, BODY, NOW)).toEqual({
      ok: false,
      reason: "STALE_TIMESTAMP",
    });
  });
});
