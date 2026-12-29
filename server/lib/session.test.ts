import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanCookieToken,
  decodeJwtExpSeconds,
  getJwtRemainingMaxAgeSeconds,
  getSessionCookieOptionsForRequest,
  isHttpsRequest,
  isJwtExpired,
  isProtectedPagePath,
  isSameOriginAllowed,
  isValidSessionCookieToken,
  readSessionTokenFromCookieHeader,
  serializeClearSessionCookie,
  serializeSessionCookie,
  validateSafeNextPath,
} from "./session.js";

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

test("cleanCookieToken strips quotes, whitespace, and decodes percent encoding", () => {
  assert.equal(cleanCookieToken('  "abc.def.ghi"  '), "abc.def.ghi");
  assert.equal(cleanCookieToken("'%22abc.def.ghi%22'"), "abc.def.ghi");
  assert.equal(cleanCookieToken(""), "");
  assert.equal(cleanCookieToken(null), "");
});

test("JWT expiry helpers decode base64url exp in seconds accurately", () => {
  const now = 1_700_000_000;
  const validToken = makeUnsignedJwt({ sub: "42", exp: now + 3600 });
  const expiredToken = makeUnsignedJwt({ sub: "42", exp: now - 10 });
  const noExpToken = makeUnsignedJwt({ sub: "42" });

  assert.equal(decodeJwtExpSeconds(validToken), now + 3600);
  assert.equal(isJwtExpired(validToken, now), false);
  assert.equal(isJwtExpired(expiredToken, now), true);
  assert.equal(isJwtExpired(noExpToken, now), true);
  assert.equal(getJwtRemainingMaxAgeSeconds(validToken, now), 3600);
  assert.equal(isValidSessionCookieToken(validToken, now), true);
  assert.equal(isValidSessionCookieToken(expiredToken, now), false);
  assert.equal(isValidSessionCookieToken("not-a-jwt", now), false);
});

test("isHttpsRequest and cookie options gate Secure on actual HTTPS protocol", () => {
  assert.equal(isHttpsRequest({ "x-forwarded-proto": "https" }), true);
  assert.equal(isHttpsRequest({ "x-forwarded-proto": "http" }), false);
  assert.equal(isHttpsRequest({ forwarded: 'for=1.2.3.4;proto="https"' }), true);
  assert.equal(isHttpsRequest({}, "http://localhost:3000/hub"), false);
  assert.equal(isHttpsRequest({}, "https://www.nexus-01.xyz/hub"), true);
  assert.equal(isHttpsRequest({ referer: "https://www.nexus-01.xyz/login" }), true);
  assert.equal(isHttpsRequest({ referer: "http://localhost:3000/login" }), false);

  const httpsOpts = getSessionCookieOptionsForRequest({ "x-forwarded-proto": "https" }, 1800);
  assert.equal(httpsOpts.secure, true);
  assert.equal(httpsOpts.httpOnly, true);
  assert.equal(httpsOpts.sameSite, "None");
  assert.equal(httpsOpts.partitioned, true);
  assert.equal(httpsOpts.path, "/");
  assert.equal(httpsOpts.maxAge, 1800);

  const httpsHeader = serializeSessionCookie("nexus_session", "tok.en.val", httpsOpts);
  assert.match(httpsHeader, /HttpOnly/);
  assert.match(httpsHeader, /SameSite=None/);
  assert.match(httpsHeader, /Secure/);
  assert.match(httpsHeader, /Partitioned/);

  const httpHeader = serializeSessionCookie(
    "nexus_session",
    "tok.en.val",
    getSessionCookieOptionsForRequest({}, 1800, "http://localhost:3000/hub")
  );
  assert.match(httpHeader, /HttpOnly/);
  assert.match(httpHeader, /SameSite=Lax/);
  assert.match(httpHeader, /Path=\//);
  assert.match(httpHeader, /Max-Age=1800/);
  assert.doesNotMatch(httpHeader, /Secure/);
  assert.doesNotMatch(httpHeader, /Partitioned/);

  const cleared = serializeClearSessionCookie({ "x-forwarded-proto": "https" });
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /SameSite=None/);
  assert.match(cleared, /Secure/);
  assert.match(cleared, /Partitioned/);

  assert.equal(readSessionTokenFromCookieHeader('other=1; nexus_session="a.b.c"'), "a.b.c");
});

test("validateSafeNextPath prevents open redirects and login loops", () => {
  assert.equal(validateSafeNextPath("/project/real-time-forum-typing-in-progress"), "/project/real-time-forum-typing-in-progress");
  assert.equal(validateSafeNextPath("/squads?q=forum"), "/squads?q=forum");
  assert.equal(validateSafeNextPath("//evil.com"), "/hub");
  assert.equal(validateSafeNextPath("/%2Fevil.com"), "/hub");
  assert.equal(validateSafeNextPath("https://evil.com"), "/hub");
  assert.equal(validateSafeNextPath("/\\evil"), "/hub");
  assert.equal(validateSafeNextPath("/login"), "/hub");
  assert.equal(validateSafeNextPath("/api/auth/logout"), "/hub");
  assert.equal(validateSafeNextPath(""), "/hub");
});

test("isProtectedPagePath protects all Nexus routes while excluding login, API, and static assets", () => {
  for (const path of [
    "/",
    "/hub",
    "/project",
    "/project/forum",
    "/projects",
    "/projects/forum",
    "/squads",
    "/talents",
    "/Talents",
    "/piscine",
    "/piscines",
    "/spirit",
    "/spirit-arena",
    "/habitat",
  ]) {
    assert.equal(isProtectedPagePath(path), true, `Expected ${path} to be protected`);
  }

  for (const path of [
    "/login",
    "/api/auth/login",
    "/api/health",
    "/auth/callback",
    "/assets/index.js",
    "/favicon.ico",
    "/logo.png",
  ]) {
    assert.equal(isProtectedPagePath(path), false, `Expected ${path} to be excluded`);
  }
});

test("isSameOriginAllowed permits matching hosts, forwarded hosts, configured app origins, and localhost/127.0.0.1 pairing", () => {
  assert.equal(
    isSameOriginAllowed({ origin: "http://127.0.0.1:3000", host: "localhost:3000" }),
    true
  );
  assert.equal(
    isSameOriginAllowed({ origin: "https://nexus-01.xyz", host: "nexus-01.xyz" }),
    true
  );
  assert.equal(
    isSameOriginAllowed({
      origin: "https://preview.example.com",
      host: "localhost:3000",
      forwarded: 'for=1.2.3.4;proto=https;host="preview.example.com"',
    }),
    true
  );
  assert.equal(
    isSameOriginAllowed(
      { origin: "https://preview.example.com", host: "localhost:3000" },
      "http://localhost:3000/api/auth/login",
      (origin) => origin === "https://preview.example.com"
    ),
    true
  );
  assert.equal(
    isSameOriginAllowed({ origin: "https://evil.example", host: "nexus-01.xyz" }),
    false
  );
  assert.equal(
    isSameOriginAllowed(
      { origin: "https://evil.example", host: "localhost:3000" },
      "http://localhost:3000/api/auth/login",
      (origin) => origin === "https://preview.example.com"
    ),
    false
  );
});
