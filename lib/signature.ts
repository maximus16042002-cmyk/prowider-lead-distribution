import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "x-webhook-signature";
const MAX_AGE_SECONDS = 5 * 60;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const hmac = (secret: string, message: string) => createHmac("sha256", secret).update(message).digest("hex");

/** Compares two strings without leaking, through timing, where they differ. */
export function safeEqual(a: string, b: string): boolean {
  // Hashing first gives both sides the same length, which timingSafeEqual needs.
  const digest = (v: string) => createHmac("sha256", "compare").update(v).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** Header format: "t=<unix seconds>,v1=<hex hmac of `${t}.${body}`>" */
export function signPayload(body: string, secret: string, now = Date.now()): string {
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${hmac(secret, `${t}.${body}`)}`;
}

export function verifySignature(body: string, header: string | null, secret: string, now = Date.now()): boolean {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!match) return false;
  const [, t, signature] = match;
  // An old request that someone recorded and sent again is refused.
  if (Math.abs(now / 1000 - Number(t)) > MAX_AGE_SECONDS) return false;
  return safeEqual(signature, hmac(secret, `${t}.${body}`));
}
