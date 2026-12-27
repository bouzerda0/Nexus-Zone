import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { getDb } from "../queries/connection.js";
import {
  classifyPath,
  isBot,
  parseUserAgent,
  recordVisit,
  referrerDomain,
  resetAnalyticsStateForTesting,
  visitorHash,
} from "./analytics.js";
import { env } from "./env.js";
import { percentChange } from "../routers/admin/analytics.js";

env.databaseUrl = "";
process.env.DATABASE_URL = "";
net.Socket.prototype.connect = () => {
  throw new Error("Network access is disabled in analytics tests");
};

const CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const NOW = new Date("2026-12-27T12:00:00Z");

let rows: Record<string, unknown>[] = [];
let broken = false;
const db = getDb() as unknown as Record<string, unknown>;
db.select = () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: 7 }] }) }) });
db.transaction = async () => ({ deleted: 0 });
db.insert = () => ({
  values: (row: Record<string, unknown>) => {
    if (broken) throw new Error("database is down");
    rows.push(row);
    return Object.assign(Promise.resolve(), { onConflictDoUpdate: async () => {} });
  },
});

beforeEach(() => {
  rows = [];
  broken = false;
  process.env.JWT_SECRET = "analytics-test-secret";
  resetAnalyticsStateForTesting();
});

const visit = (patch: Partial<Parameters<typeof recordVisit>[0]> = {}) =>
  recordVisit({ path: "/hub", ip: "203.0.113.9", userAgent: CHROME, now: NOW, ...patch });
const views = () => rows.filter((row) => "visitorHash" in row);

test("paths become ID-free templates; assets, APIs and /admin are not tracked", () => {
  assert.deepEqual(classifyPath("/profile/some-login?x=1"), { module: "profile", path: "/profile/:login" });
  assert.deepEqual(classifyPath("/Talents/"), { module: "talents", path: "/talents" });
  for (const path of ["/admin", "/assets/index.js", "/api/health", "/favicon.ico", "/wp-login.php"]) {
    assert.equal(classifyPath(path), null, path);
  }
});

test("bots and missing user agents are filtered", async () => {
  const bots = ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "curl/8.5.0", "", null];
  for (const userAgent of bots) {
    assert.ok(isBot(userAgent));
    assert.equal(await visit({ userAgent }), "ignored");
  }
  assert.equal(isBot(CHROME), false);
  assert.deepEqual(rows, []);
});

test("device, browser, OS and referrer are reduced to families and domains", () => {
  assert.deepEqual(parseUserAgent(CHROME), { device: "Desktop", browser: "Chrome", os: "Linux" });
  assert.deepEqual(parseUserAgent(IPHONE), { device: "Mobile", browser: "Safari", os: "iOS" });
  assert.equal(referrerDomain("https://www.google.com/search?q=private", "nexus-01.xyz"), "google.com");
  assert.equal(referrerDomain("https://www.nexus-01.xyz/hub", "nexus-01.xyz"), null);
  assert.equal(referrerDomain("javascript:alert(1)", null), null);
});

test("visitor hashes rotate daily and never contain the IP", () => {
  const today = visitorHash("203.0.113.9", CHROME, NOW);
  assert.equal(today, visitorHash("203.0.113.9", CHROME, NOW));
  assert.notEqual(today, visitorHash("203.0.113.9", CHROME, new Date("2026-12-28T12:00:00Z")));
  assert.notEqual(today, visitorHash("203.0.113.10", CHROME, NOW));
  assert.match(today ?? "", /^[0-9a-f]{32}$/);
  delete process.env.JWT_SECRET;
  assert.equal(visitorHash("203.0.113.9", CHROME, NOW), null);
});

test("a visit stores no IP, user agent or raw path, and duplicates are dropped", async () => {
  assert.equal(await visit({ path: "/profile/some-login", login: "student" }), "recorded");
  assert.equal(await visit({ path: "/profile/other-login" }), "ignored");
  assert.equal(await visit({ path: "/profile/other-login", now: new Date(NOW.getTime() + 5_000) }), "recorded");
  assert.equal(views().length, 2);
  assert.equal(views()[0]?.userId, 7);
  assert.doesNotMatch(JSON.stringify(rows), /203\.0\.113|Mozilla|some-login/);
});

test("heartbeats update presence without counting as page views", async () => {
  assert.equal(await visit({ heartbeat: true, login: "student" }), "heartbeat");
  assert.equal(views().length, 0);
  assert.equal(rows.length, 1);
});

test("a database failure never reaches the caller", async (t) => {
  t.mock.method(console, "warn", () => {});
  broken = true;
  assert.equal(await visit(), "failed");
});

test("percentage change has no value without a baseline", () => {
  assert.equal(percentChange(150, 100), 50);
  assert.equal(percentChange(1, 3), -66.7);
  assert.equal(percentChange(5, 0), null);
});
