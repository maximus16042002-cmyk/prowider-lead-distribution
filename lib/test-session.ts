import { cookies } from "next/headers";
import { requireEnv, safeEqual, signPayload, verifySignature } from "./signature";

const COOKIE = "test_tools";
const EIGHT_HOURS = 8 * 60 * 60;
const secret = () => `test-session:${requireEnv("TEST_TOOLS_PASSWORD")}:${requireEnv("WEBHOOK_SECRET")}`;

export const passwordIsCorrect = (password: string) => safeEqual(password, requireEnv("TEST_TOOLS_PASSWORD"));

/** The cookie holds an expiry time and its signature, so it cannot be made up or extended. */
export async function startTestSession() {
  const expires = String(Date.now() + EIGHT_HOURS * 1000);
  (await cookies()).set(COOKIE, `${expires}|${signPayload(expires, secret(), 0)}`, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: EIGHT_HOURS,
  });
}

export async function endTestSession() {
  (await cookies()).delete(COOKIE);
}

export async function hasTestSession(): Promise<boolean> {
  const [expires, signature] = ((await cookies()).get(COOKIE)?.value ?? "").split("|");
  return verifySignature(expires ?? "", signature ?? null, secret(), 0) && Number(expires) > Date.now();
}
