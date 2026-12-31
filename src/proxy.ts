import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest();

/** Asks for a login on every request while DEMO_PASSWORD is set. There is no matcher, so files are covered too. */
export function proxy(request: Request): Response | undefined {
  const password = process.env.DEMO_PASSWORD;
  if (!password) return;
  const sent = /^Basic +([A-Za-z0-9+/]+={0,2})$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
  // Equal-length digests let the comparison take the same time for every guess.
  if (timingSafeEqual(digest(Buffer.from(sent, "base64")), digest("demo:" + password))) return;
  return new Response("Login required.", { status: 401, headers: {
    "WWW-Authenticate": 'Basic realm="PhantomSBOM", charset="UTF-8"', "Cache-Control": "no-store" } });
}
