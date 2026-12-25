import type { CookieOptions } from "hono/utils/cookie";
import { isHttpsRequest } from "./session.js";

export function getSessionCookieOptions(
  headers: Headers,
  maxAgeSeconds?: number,
  requestUrl?: string
): CookieOptions {
  const secure = isHttpsRequest(headers, requestUrl);
  const options: CookieOptions = {
    httpOnly: true,
    path: "/",
    sameSite: secure ? "None" : "Lax",
    secure,
    ...(secure ? { partitioned: true } : {}),
  };
  if (typeof maxAgeSeconds === "number" && Number.isFinite(maxAgeSeconds)) {
    options.maxAge = Math.max(0, Math.floor(maxAgeSeconds));
  }
  return options;
}
