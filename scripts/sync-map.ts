import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CloudflareChallengeError,
  DEFAULT_ZONE01_NEXT_ACTION,
  DEFAULT_ZONE01_USER_AGENT,
  fetchAllZone01SeatsViaCookie,
  fetchZone01ClusterSeats,
  parseRscOrThrowAuth,
  previewBody,
  ZONE01_LOGIN_URL,
  ZONE01_MAP_URL,
  Zone01AuthError,
} from "../server/lib/zone01-map-fetcher.js";
import { parseZone01MapPayload } from "../src/lib/parseZone01MapPayload.js";
import type { SeatPresence, SyncMapResponse } from "../contracts/nexus-map.js";

export {
  CloudflareChallengeError,
  fetchZone01ClusterSeats,
  Zone01AuthError,
};

const DEFAULT_SYNC_URL = "https://www.nexus-01.xyz/api/map/sync";
const POLL_INTERVAL_MS = 15_000;

type SyncMode = "fetch" | "playwright";

export interface WorkerConfig {
  mode: SyncMode;
  zone01Cookie: string;
  zone01ProfileUsername: string;
  zone01ProfilePassword: string;
  zone01NextAction: string;
  zone01UserAgent: string;
  explicitUserAgent: string;
  nexusSyncUrl: string;
  mapSyncSecret: string;
  playwrightProfileDir: string;
  playwrightStorageStatePath: string;
  playwrightHeadless: boolean;
  printCookie: boolean;
}

export function resolvePlaywrightProfilePaths(rawProfileEnv?: string): {
  profileDir: string;
  storageStatePath: string;
} {
  const configured = rawProfileEnv?.trim() || ".zone01-playwright-profile";
  const resolved = path.resolve(configured);
  if (resolved.endsWith(".json")) {
    return {
      profileDir: path.dirname(resolved),
      storageStatePath: resolved,
    };
  }
  return {
    profileDir: resolved,
    storageStatePath: path.join(resolved, "storage-state.json"),
  };
}

function getCliArgValue(flag: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag && typeof args[i + 1] === "string") {
      return args[i + 1].trim();
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1).trim();
    }
  }
  return undefined;
}

/**
 * Server-side variant of loadWorkerConfig: never reads CLI args (the server's
 * argv is not the sync worker's), and auto-selects Playwright mode when
 * profile credentials are present so expired Zone01 sessions re-authenticate
 * automatically.
 */
export function loadWorkerConfigForServer(options?: {
  allowMissingPushSecret?: boolean;
}): WorkerConfig {
  const zone01ProfileUsername = process.env.ZONE01_PROFILE_USERNAME?.trim() ?? "";
  const zone01ProfilePassword = process.env.ZONE01_PROFILE_PASSWORD?.trim() ?? "";
  const zone01Cookie = process.env.ZONE01_COOKIE?.trim() ?? "";
  const mapSyncSecret = process.env.MAP_SYNC_SECRET?.trim() ?? "";

  if (!options?.allowMissingPushSecret && !mapSyncSecret) {
    throw new Error("Missing MAP_SYNC_SECRET in environment.");
  }

  const requestedMode =
    process.env.ZONE01_SYNC_MODE?.trim().toLowerCase() === "playwright"
      ? "playwright"
      : process.env.ZONE01_SYNC_MODE?.trim().toLowerCase() === "fetch"
      ? "fetch"
      : zone01ProfileUsername && zone01ProfilePassword
      ? "playwright"
      : "fetch";

  if (requestedMode === "fetch" && !zone01Cookie) {
    throw new Error(
      "Built-in sync needs either ZONE01_COOKIE (fetch mode) or ZONE01_PROFILE_USERNAME + ZONE01_PROFILE_PASSWORD (playwright mode)."
    );
  }

  return loadWorkerConfigWithMode(requestedMode, false);
}

function loadWorkerConfigWithMode(
  modeArg: SyncMode,
  allowCliOverrides = true
): WorkerConfig {
  const zone01Cookie = process.env.ZONE01_COOKIE?.trim() ?? "";
  const zone01ProfileUsername = process.env.ZONE01_PROFILE_USERNAME?.trim() ?? "";
  const zone01ProfilePassword = process.env.ZONE01_PROFILE_PASSWORD?.trim() ?? "";
  const mapSyncSecret = process.env.MAP_SYNC_SECRET?.trim() ?? "";
  const zone01NextAction =
    process.env.ZONE01_NEXT_ACTION?.trim() || DEFAULT_ZONE01_NEXT_ACTION;
  const explicitUserAgent = process.env.ZONE01_USER_AGENT?.trim() ?? "";
  const zone01UserAgent = explicitUserAgent || DEFAULT_ZONE01_USER_AGENT;
  const targetOverride = allowCliOverrides ? getCliArgValue("--target") : undefined;
  const nexusSyncUrl =
    targetOverride || process.env.NEXUS_SYNC_URL?.trim() || DEFAULT_SYNC_URL;

  const { profileDir, storageStatePath } = resolvePlaywrightProfilePaths(
    process.env.ZONE01_PLAYWRIGHT_PROFILE ||
      process.env.ZONE01_PLAYWRIGHT_PROFILE_DIR
  );

  const cliHeaded =
    allowCliOverrides &&
    (process.argv.includes("--headed") || process.argv.includes("--solve-cf"));
  const playwrightHeadless = cliHeaded
    ? false
    : process.env.ZONE01_PLAYWRIGHT_HEADLESS?.trim().toLowerCase() !== "false";

  const printCookie =
    allowCliOverrides && process.argv.includes("--print-cookie");

  return {
    mode: modeArg,
    zone01Cookie,
    zone01ProfileUsername,
    zone01ProfilePassword,
    zone01NextAction,
    zone01UserAgent,
    explicitUserAgent,
    nexusSyncUrl,
    mapSyncSecret,
    playwrightProfileDir: profileDir,
    playwrightStorageStatePath: storageStatePath,
    playwrightHeadless,
    printCookie,
  };
}

function loadWorkerConfig(): WorkerConfig {
  const forcePlaywright =
    process.argv.includes("--playwright") ||
    process.argv.includes("--headed") ||
    process.argv.includes("--solve-cf") ||
    process.argv.includes("--print-cookie");

  const modeArg: SyncMode = forcePlaywright
    ? "playwright"
    : process.env.ZONE01_SYNC_MODE?.trim().toLowerCase() === "playwright"
    ? "playwright"
    : "fetch";

  const config = loadWorkerConfigWithMode(modeArg, true);

  if (modeArg === "fetch" && !config.zone01Cookie) {
    throw new Error(
      "Missing ZONE01_COOKIE in environment (or run with --playwright / --headed)."
    );
  }
  if (!config.mapSyncSecret && !config.printCookie) {
    throw new Error("Missing MAP_SYNC_SECRET in environment.");
  }

  return config;
}

function getCookieNames(cookieHeader: string): string[] {
  return cookieHeader
    .split(";")
    .map((part) => part.trim().split("=")[0]?.trim() ?? "")
    .filter(Boolean);
}

function parseCookieStringForPlaywright(
  cookieHeader: string
): Array<{ name: string; value: string; url: string }> {
  return cookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const eqIdx = part.indexOf("=");
      if (eqIdx <= 0) return null;
      const name = part.slice(0, eqIdx).trim();
      const value = part.slice(eqIdx + 1).trim();
      if (!name) return null;
      return {
        name,
        value,
        url: "https://profile.zone01oujda.ma",
      };
    })
    .filter(
      (item): item is { name: string; value: string; url: string } =>
        item !== null
    );
}

interface PlaywrightLocatorLike {
  first: () => PlaywrightLocatorLike;
  count: () => Promise<number>;
  isVisible: () => Promise<boolean>;
  waitFor: (opts?: { state?: string; timeout?: number }) => Promise<void>;
  fill: (value: string) => Promise<void>;
  click: (opts?: { timeout?: number }) => Promise<void>;
  press: (key: string) => Promise<void>;
}

interface PlaywrightPageLike {
  url: () => string;
  title: () => Promise<string>;
  content: () => Promise<string>;
  goto: (url: string, opts?: Record<string, unknown>) => Promise<{ status: () => number } | null>;
  waitForTimeout: (ms: number) => Promise<void>;
  waitForURL: (
    urlOrPredicate: string | RegExp | ((url: URL) => boolean),
    opts?: { timeout?: number }
  ) => Promise<void>;
  locator: (selector: string) => PlaywrightLocatorLike;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  evaluate: <T, Arg>(fn: (arg: Arg) => Promise<T> | T, arg: Arg) => Promise<T>;
}

interface PlaywrightContextLike {
  addCookies: (
    cookies: Array<{ name: string; value: string; url?: string; domain?: string; path?: string }>
  ) => Promise<void>;
  addInitScript?: (fn: () => void) => Promise<void>;
  cookies?: (urls?: string | string[]) => Promise<Array<{ name: string; value: string; domain: string }>>;
  storageState: (opts?: { path?: string }) => Promise<unknown>;
  pages: () => PlaywrightPageLike[];
  newPage: () => Promise<PlaywrightPageLike>;
  close: () => Promise<void>;
}

export interface PlaywrightBrowserHandle {
  fetchCluster: (clusterArg: "1" | "2") => Promise<{ seats: SeatPresence[]; status: number }>;
  close: () => Promise<void>;
}

export function isProfileLoginUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const p = parsed.pathname.toLowerCase();
    return (
      p === "/login" ||
      p.startsWith("/login/") ||
      p === "/signin" ||
      p.startsWith("/signin/") ||
      p === "/auth" ||
      p.startsWith("/auth/")
    );
  } catch {
    const lower = rawUrl.toLowerCase();
    return lower.includes("/login") || lower.includes("/signin");
  }
}

async function isCloudflareChallengePage(page: PlaywrightPageLike): Promise<boolean> {
  const title = (await page.title().catch(() => "")).toLowerCase();
  if (
    title.includes("just a moment") ||
    title.includes("attention required")
  ) {
    return true;
  }

  const cfWidgetCount = await page
    .locator(
      '#challenge-running, #challenge-form, iframe[src*="challenges.cloudflare.com"], input[name="cf-turnstile-response"]'
    )
    .count()
    .catch(() => 0);

  if (cfWidgetCount > 0) {
    // Login forms sometimes embed Turnstile; only treat full-screen interstitial as blocking challenge
    const hasPasswordInput = await page
      .locator('input[type="password"], input[name="password"]')
      .count()
      .catch(() => 0);
    if (hasPasswordInput === 0) return true;
  }

  return false;
}

async function waitForCloudflareIfActive(
  page: PlaywrightPageLike,
  headless: boolean
): Promise<void> {
  const maxAttempts = headless ? 30 : 180; // 15s headless, 90s headed
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (!(await isCloudflareChallengePage(page))) return;
    if (attempt === 0) {
      console.log(
        headless
          ? "[map:sync][playwright] Waiting for Cloudflare challenge to clear (headless)..."
          : "[map:sync][playwright] Cloudflare verification detected — complete check in the open browser window if prompted (waiting up to 90s)..."
      );
    }
    await page.waitForTimeout(500);
  }

  if (await isCloudflareChallengePage(page)) {
    throw new CloudflareChallengeError(
      `Cloudflare Turnstile blocked ${page.url()} (${
        headless
          ? "run once with `npm run map:sync:headed -- --once` on a desktop to clear Turnstile and persist cf_clearance"
          : "challenge was not completed within 90s"
      }).`,
      403
    );
  }
}

async function collectLoginDiagnostics(page: PlaywrightPageLike): Promise<string> {
  const currentUrl = page.url();
  const title = await page.title().catch(() => "<unknown>");
  const details = await page
    .evaluate(() => {
      const inputs = Array.from(document.querySelectorAll("input")).map((el) => ({
        type: el.getAttribute("type") || "text",
        name: el.getAttribute("name") || "",
        id: el.getAttribute("id") || "",
        placeholder: el.getAttribute("placeholder") || "",
      }));
      const buttons = Array.from(document.querySelectorAll("button, input[type='submit']")).map(
        (el) => ({
          type: el.getAttribute("type") || "",
          text: (el.textContent || (el as HTMLInputElement).value || "").trim().slice(0, 60),
        })
      );
      const alerts = Array.from(
        document.querySelectorAll('[role="alert"], .error, .text-red-500, .text-destructive')
      )
        .map((el) => (el.textContent || "").trim())
        .filter(Boolean)
        .slice(0, 3);
      return { inputs, buttons, alerts };
    }, undefined)
    .catch(() => ({ inputs: [], buttons: [], alerts: [] }));

  return `url=${currentUrl} | title="${title}" | inputs=${JSON.stringify(
    details.inputs
  )} | buttons=${JSON.stringify(details.buttons)} | alerts=${JSON.stringify(details.alerts)}`;
}

async function isOnProfileLoginPage(page: PlaywrightPageLike): Promise<boolean> {
  if (isProfileLoginUrl(page.url())) return true;
  const pwdCount = await page
    .locator('input[type="password"], input[name="password"]')
    .count()
    .catch(() => 0);
  return pwdCount > 0;
}

async function waitForEmbeddedTurnstileToken(
  page: PlaywrightPageLike,
  headless: boolean
): Promise<void> {
  const tokenInput = page.locator('input[name="cf-turnstile-response"]').first();
  const hasTurnstile = (await tokenInput.count().catch(() => 0)) > 0;
  if (!hasTurnstile) return;

  const maxChecks = headless ? 30 : 120;
  for (let i = 0; i < maxChecks; i++) {
    const tokenVal = await page
      .evaluate(() => {
        const el = document.querySelector(
          'input[name="cf-turnstile-response"]'
        ) as HTMLInputElement | null;
        return el?.value?.trim() ?? "";
      }, undefined)
      .catch(() => "");
    if (tokenVal) return;
    if (i === 0) {
      console.log(
        "[map:sync][playwright] Waiting for embedded Cloudflare Turnstile token on login form..."
      );
    }
    await page.waitForTimeout(500);
  }
}

async function savePlaywrightState(
  context: PlaywrightContextLike,
  config: WorkerConfig
): Promise<void> {
  fs.mkdirSync(path.dirname(config.playwrightStorageStatePath), { recursive: true });
  await context.storageState({ path: config.playwrightStorageStatePath });
}

async function loginToZone01Profile(
  page: PlaywrightPageLike,
  context: PlaywrightContextLike,
  config: WorkerConfig
): Promise<void> {
  console.log("Session expired — logging into profile.zone01oujda.ma...");

  await waitForCloudflareIfActive(page, config.playwrightHeadless);

  if (!(await isOnProfileLoginPage(page))) {
    await page.goto(ZONE01_LOGIN_URL, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await waitForCloudflareIfActive(page, config.playwrightHeadless);
  }

  if (!config.zone01ProfileUsername || !config.zone01ProfilePassword) {
    if (!config.playwrightHeadless) {
      console.log(
        "[map:sync][playwright] No ZONE01_PROFILE_USERNAME/PASSWORD set — waiting up to 90s for manual login in open browser..."
      );
      await page.waitForURL((u) => !isProfileLoginUrl(u.toString()), {
        timeout: 90_000,
      });
      await savePlaywrightState(context, config);
      return;
    }

    const diag = await collectLoginDiagnostics(page);
    console.error(`[map:sync][playwright] Login aborted (${diag})`);
    throw new Zone01AuthError(
      "Missing ZONE01_PROFILE_USERNAME or ZONE01_PROFILE_PASSWORD in environment for profile.zone01oujda.ma login.",
      401
    );
  }

  const usernameSelector = [
    'input[name="username"]',
    'input[name="login"]',
    'input[name="email"]',
    'input[name="identifier"]',
    'input[id="username"]',
    'input[id="login"]',
    'input[id="email"]',
    'input[type="email"]',
    'form input[type="text"]',
    'form input:not([type])',
    'input[type="text"]',
  ].join(", ");

  const passwordSelector = 'input[type="password"], input[name="password"]';

  try {
    const userLocator = page.locator(usernameSelector).first();
    const passLocator = page.locator(passwordSelector).first();

    await userLocator.waitFor({ state: "visible", timeout: 12_000 });
    await passLocator.waitFor({ state: "visible", timeout: 12_000 });

    await userLocator.fill(config.zone01ProfileUsername);
    await passLocator.fill(config.zone01ProfilePassword);

    await waitForEmbeddedTurnstileToken(page, config.playwrightHeadless);

    const submitSelector = [
      'button[type="submit"]',
      'input[type="submit"]',
      'form button:not([type="button"])',
      'button:has-text("Sign in")',
      'button:has-text("Log in")',
      'button:has-text("Login")',
      'button:has-text("Continue")',
    ].join(", ");

    const submitLocator = page.locator(submitSelector).first();
    const submitCount = await submitLocator.count().catch(() => 0);

    if (submitCount > 0 && (await submitLocator.isVisible().catch(() => false))) {
      await submitLocator.click({ timeout: 10_000 });
    } else {
      await passLocator.press("Enter");
    }

    // Poll cleanly for navigation off /login or inline alert failure
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (!isProfileLoginUrl(page.url()) && !(await isOnProfileLoginPage(page))) {
        break;
      }
      const alertText = await page
        .locator('[role="alert"], .text-red-500, .text-destructive')
        .count()
        .catch(() => 0);
      if (alertText > 0 && Date.now() > deadline - 16_000) {
        break;
      }
      await page.waitForTimeout(400);
    }

    if (!page.url().includes("/map")) {
      await page.goto(ZONE01_MAP_URL, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await waitForCloudflareIfActive(page, config.playwrightHeadless);
    }

    if (await isOnProfileLoginPage(page)) {
      const diag = await collectLoginDiagnostics(page);
      console.error(`[map:sync][playwright] Login failed (${diag})`);
      throw new Zone01AuthError(
        `profile.zone01oujda.ma login remained on login screen (${diag}).`,
        401
      );
    }

    await page.waitForTimeout(1500);
    await savePlaywrightState(context, config);
    console.log(
      `[map:sync][playwright] Authenticated on ${page.url()} and saved session to ${config.playwrightStorageStatePath}`
    );
  } catch (err) {
    if (err instanceof Zone01AuthError || err instanceof CloudflareChallengeError) {
      throw err;
    }
    const diag = await collectLoginDiagnostics(page);
    console.error(
      `[map:sync][playwright] Login failed (${diag}) | error=${
        err instanceof Error ? err.message : String(err)
      }`
    );
    throw new Zone01AuthError(
      `Failed to log into profile.zone01oujda.ma (${diag}): ${
        err instanceof Error ? err.message : String(err)
      }`,
      401
    );
  }
}

export async function createPlaywrightHandle(
  config: WorkerConfig
): Promise<PlaywrightBrowserHandle> {
  // Dynamically load Playwright on demand so Vercel/web app builds stay dependency-free
  const playwrightPackage = "playwright";
  const playwrightMod = (await import(playwrightPackage).catch(() => null)) as
    | {
        chromium: {
          launchPersistentContext: (
            userDataDir: string,
            options: Record<string, unknown>
          ) => Promise<PlaywrightContextLike>;
        };
      }
    | null;

  if (!playwrightMod) {
    throw new Error(
      "Playwright is not installed in this environment. Install it on the worker host (`npm i -D playwright && npx playwright install chromium`) to use --playwright mode."
    );
  }

  fs.mkdirSync(config.playwrightProfileDir, { recursive: true });

  const launchOpts: Record<string, unknown> = {
    headless: config.playwrightHeadless,
    viewport: { width: 1280, height: 800 },
    args: ["--disable-blink-features=AutomationControlled", "--no-sandbox"],
    ignoreDefaultArgs: ["--enable-automation"],
  };
  if (config.explicitUserAgent) {
    launchOpts.userAgent = config.explicitUserAgent;
  }

  const context = await playwrightMod.chromium.launchPersistentContext(
    config.playwrightProfileDir,
    launchOpts
  );

  await context
    .addInitScript?.(() => {
      Object.defineProperty(navigator, "webdriver", {
        get: () => undefined,
      });
    })
    .catch(() => undefined);

  if (fs.existsSync(config.playwrightStorageStatePath)) {
    try {
      const rawState = JSON.parse(
        fs.readFileSync(config.playwrightStorageStatePath, "utf8")
      ) as {
        cookies?: Array<{ name: string; value: string; domain?: string; path?: string; url?: string }>;
      };
      if (Array.isArray(rawState.cookies) && rawState.cookies.length > 0) {
        const zone01Cookies = rawState.cookies
          .filter((c) => c.name && c.value && (!c.domain || c.domain.includes("zone01oujda.ma")))
          .map((c) => ({
            name: c.name,
            value: c.value,
            url: "https://profile.zone01oujda.ma",
          }));
        if (zone01Cookies.length > 0) {
          await context.addCookies(zone01Cookies);
        }
      }
    } catch {
      // Ignore malformed storage state file; login flow will refresh it
    }
  }

  if (config.zone01Cookie) {
    const cookies = parseCookieStringForPlaywright(config.zone01Cookie);
    if (cookies.length > 0) {
      await context.addCookies(cookies);
      console.log(
        `[map:sync][playwright] Injected cookies: [${cookies.map((c) => c.name).join(", ")}]`
      );
    }
  }

  const page = context.pages()[0] ?? (await context.newPage());
  let discoveredNextAction: string | null = null;
  const interceptedClusterTexts = new Map<string, string>();

  page.on("request", (reqUnknown: unknown) => {
    const req = reqUnknown as {
      url?: () => string;
      method?: () => string;
      headers?: () => Record<string, string>;
    };
    const url = req.url?.() ?? "";
    const method = req.method?.() ?? "";
    if (method === "POST" && url.includes("/map")) {
      const headers = req.headers?.() ?? {};
      const nextAction = headers["next-action"] || headers["Next-Action"];
      if (nextAction && nextAction !== discoveredNextAction) {
        discoveredNextAction = nextAction;
        console.log(`[map:sync][playwright] Discovered live next-action=${nextAction}`);
      }
    }
  });

  page.on("response", (resUnknown: unknown) => {
    const res = resUnknown as {
      url?: () => string;
      status?: () => number;
      request?: () => { method?: () => string; postData?: () => string | null };
      text?: () => Promise<string>;
    };
    const url = res.url?.() ?? "";
    const status = res.status?.() ?? 0;
    const req = res.request?.();
    if (req?.method?.() === "POST" && url.includes("/map") && status === 200) {
      const postData = req.postData?.() ?? "";
      void res
        .text?.()
        .then((body) => {
          if (body.includes('"clusters"')) {
            if (postData.includes('"2"')) {
              interceptedClusterTexts.set("2", body);
            } else {
              interceptedClusterTexts.set("1", body);
            }
          }
        })
        .catch(() => undefined);
    }
  });

  const navRes = await page.goto(ZONE01_MAP_URL, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });

  await waitForCloudflareIfActive(page, config.playwrightHeadless);
  await page.waitForTimeout(1500);
  console.log(
    `[map:sync][playwright] Loaded ${page.url()} (HTTP ${navRes?.status() ?? "?"}) | title="${await page.title().catch(() => "")}"`
  );

  if (await isOnProfileLoginPage(page)) {
    await loginToZone01Profile(page, context, config);
  } else {
    await savePlaywrightState(context, config).catch(() => undefined);
  }

  if (config.printCookie && context.cookies) {
    const cookies = await context.cookies("https://profile.zone01oujda.ma").catch(() => []);
    if (cookies.length > 0) {
      const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
      console.log(
        `[map:sync][playwright] Active ZONE01_COOKIE names=[${cookies
          .map((c) => c.name)
          .join(", ")}]\nZONE01_COOKIE="${cookieHeader}"`
      );
    }
  }

  return {
    fetchCluster: async (clusterArg: "1" | "2") => {
      const runClusterRequest = async (
        allowRelogin: boolean
      ): Promise<{ seats: SeatPresence[]; status: number }> => {
        if (!page.url().startsWith("https://profile.zone01oujda.ma")) {
          await page.goto(ZONE01_MAP_URL, {
            waitUntil: "domcontentloaded",
            timeout: 30_000,
          });
          await waitForCloudflareIfActive(page, config.playwrightHeadless);
        }

        if (await isOnProfileLoginPage(page)) {
          if (!allowRelogin) {
            const diag = await collectLoginDiagnostics(page);
            throw new Zone01AuthError(
              `Playwright remained on login page after re-login (${diag}).`,
              401
            );
          }
          await loginToZone01Profile(page, context, config);
        }

        const activeAction = discoveredNextAction || config.zone01NextAction;

        const executeActionFetch = async (nextAction: string) =>
          page.evaluate(
            async (args: { url: string; nextAction: string; cluster: string }) => {
              const res = await fetch(args.url, {
                method: "POST",
                credentials: "include",
                headers: {
                  accept: "text/x-component",
                  "content-type": "text/plain;charset=UTF-8",
                  "next-action": args.nextAction,
                },
                body: JSON.stringify([args.cluster]),
              });
              const text = await res.text();
              return {
                status: res.status,
                contentType: res.headers.get("content-type") ?? "",
                text,
              };
            },
            {
              url: ZONE01_MAP_URL,
              nextAction,
              cluster: clusterArg,
            }
          );

        let result = await executeActionFetch(activeAction);

        if (
          result.status === 401 ||
          result.status === 403 ||
          (result.status >= 300 && result.status < 400)
        ) {
          if (allowRelogin) {
            await page.goto(ZONE01_LOGIN_URL, {
              waitUntil: "domcontentloaded",
              timeout: 30_000,
            });
            await loginToZone01Profile(page, context, config);
            return runClusterRequest(false);
          }
          throw new Zone01AuthError(
            `Playwright Zone01 action returned HTTP ${result.status} for cluster ${clusterArg}. Preview: ${previewBody(result.text)}`,
            result.status
          );
        }

        if (
          (result.status < 200 ||
            result.status >= 300 ||
            !result.text.includes('"clusters"')) &&
          interceptedClusterTexts.has(clusterArg)
        ) {
          const cachedText = interceptedClusterTexts.get(clusterArg)!;
          const seats = parseRscOrThrowAuth(cachedText, clusterArg, 200, "text/x-component");
          return { seats, status: 200 };
        }

        // Discover rotated Next.js Server Action hash from inline & static scripts
        if (
          result.status === 404 ||
          result.status === 500 ||
          (result.status >= 200 &&
            result.status < 300 &&
            !result.text.includes('"clusters"') &&
            !result.text.trim().startsWith("<"))
        ) {
          const candidateIds = await page.evaluate(async () => {
            const found = new Set<string>();
            const inlineText = Array.from(document.querySelectorAll("script:not([src])"))
              .map((s) => s.textContent || "")
              .join("\n");
            for (const m of inlineText.match(/\b[0-9a-f]{40,42}\b/g) ?? []) {
              found.add(m);
            }

            const scriptUrls = Array.from(document.querySelectorAll("script[src]"))
              .map((s) => (s as HTMLScriptElement).src)
              .filter((src) => src.includes("/_next/static/"));
            for (const src of scriptUrls.slice(0, 12)) {
              try {
                const txt = await fetch(src).then((r) => r.text());
                if (!txt.includes("clusters") && !txt.includes("activeMachine")) continue;
                const matches = txt.match(/\b[0-9a-f]{40,42}\b/g) ?? [];
                for (const m of matches) found.add(m);
              } catch {
                // ignore chunk fetch error
              }
            }
            return Array.from(found);
          }, undefined);

          for (const candidateId of candidateIds) {
            if (candidateId === activeAction) continue;
            const retry = await executeActionFetch(candidateId);
            if (
              retry.status >= 200 &&
              retry.status < 300 &&
              retry.text.includes('"clusters"')
            ) {
              discoveredNextAction = candidateId;
              console.log(
                `[map:sync][playwright] Auto-discovered working next-action=${candidateId}`
              );
              result = retry;
              break;
            }
          }
        }

        // Fallback: click cluster tab in rendered UI so Next.js triggers its native Server Action
        if (
          (result.status < 200 ||
            result.status >= 300 ||
            !result.text.includes('"clusters"')) &&
          clusterArg === "2"
        ) {
          const tabSelectors = [
            'button:has-text("Building 2")',
            'button:has-text("Building 02")',
            'button:has-text("Z2")',
            '[role="tab"]:has-text("2")',
          ];
          for (const sel of tabSelectors) {
            const tab = page.locator(sel).first();
            if ((await tab.count().catch(() => 0)) > 0) {
              await tab.click({ timeout: 3000 }).catch(() => undefined);
              await page.waitForTimeout(1500);
              if (interceptedClusterTexts.has("2")) {
                const body = interceptedClusterTexts.get("2")!;
                const seats = parseRscOrThrowAuth(body, "2", 200, "text/x-component");
                return { seats, status: 200 };
              }
            }
          }
        }

        // Fallback for cluster 1: extract Next.js SSR `self.__next_f.push` payload from loaded DOM
        if (
          clusterArg === "1" &&
          (result.status < 200 ||
            result.status >= 300 ||
            !result.text.includes('"clusters"'))
        ) {
          const pageHtml = await page.content().catch(() => "");
          if (pageHtml.includes("clusters")) {
            try {
              const ssrSeats = parseRscOrThrowAuth(pageHtml, "1", 200, "text/html");
              await savePlaywrightState(context, config).catch(() => undefined);
              return { seats: ssrSeats, status: 200 };
            } catch {
              // Fall through to DOM scraping fallback
            }
          }
        }

        // Fallback: scrape rendered workstation seat cards directly from the live DOM
        if (
          result.status < 200 ||
          result.status >= 300 ||
          !result.text.includes('"clusters"')
        ) {
          const domSeatsRaw = await page
            .evaluate((targetCluster) => {
              const seatPattern = /\b(z([12])r(\d{1,2})s(\d{1,3}))\b/i;
              const candidates = new Map<
                string,
                {
                  seatId: string;
                  building: number;
                  row: string;
                  position: number;
                  login: string;
                  fullName: string;
                  avatarUrl: string;
                  isAuditor: boolean;
                }
              >();

              const nodes = Array.from(
                document.querySelectorAll(
                  '[data-hostname], [data-seat], [title*="z1r"], [title*="z2r"], [aria-label*="z1r"], [aria-label*="z2r"], a[href*="/profile"], img[src*="avatar"]'
                )
              );

              for (const node of nodes) {
                const container =
                  node.closest("[data-hostname], [data-seat], a, button, li, div") ??
                  node;
                const attrTexts = [
                  node.getAttribute("data-hostname"),
                  node.getAttribute("data-seat"),
                  node.getAttribute("title"),
                  node.getAttribute("aria-label"),
                  container.getAttribute("data-hostname"),
                  container.getAttribute("data-seat"),
                  container.getAttribute("title"),
                  container.getAttribute("aria-label"),
                  container.textContent,
                ]
                  .filter(Boolean)
                  .join(" ");

                const match = attrTexts.match(seatPattern);
                if (!match) continue;

                const seatId = match[1].toLowerCase();
                const building = Number(match[2]);
                if (String(building) !== targetCluster) continue;
                const row = `R${Number(match[3])}`;
                const position = Number(match[4]);

                const img =
                  node instanceof HTMLImageElement
                    ? node
                    : (container.querySelector("img") as HTMLImageElement | null);
                const avatarUrl = img?.src ?? "";

                let login =
                  node.getAttribute("data-login") ||
                  container.getAttribute("data-login") ||
                  img?.alt?.trim() ||
                  "";

                if (!login) {
                  const avatarMatch = avatarUrl.match(/\/avatars\/([^/?#]+?)(?:\.[a-z0-9]+)?$/i);
                  if (avatarMatch?.[1]) {
                    login = avatarMatch[1];
                  }
                }

                if (!login) {
                  const link = container.querySelector('a[href]') as HTMLAnchorElement | null;
                  const hrefMatch = link?.getAttribute("href")?.match(/\/(?:users?|profile)\/([a-z0-9._-]+)/i);
                  if (hrefMatch?.[1]) login = hrefMatch[1];
                }

                if (!login) {
                  const tokens = (container.textContent || "")
                    .split(/\s+/)
                    .map((t) => t.trim())
                    .filter(
                      (t) =>
                        t.length >= 2 &&
                        t.length <= 32 &&
                        /^[a-z0-9._-]+$/i.test(t) &&
                        !seatPattern.test(t)
                    );
                  if (tokens[0]) login = tokens[0];
                }

                if (!login) continue;

                const isAuditor =
                  container.getAttribute("data-auditor") === "true" ||
                  /\bauditor\b/i.test(
                    `${container.getAttribute("class") ?? ""} ${container.textContent ?? ""}`
                  );

                candidates.set(seatId, {
                  seatId,
                  building,
                  row,
                  position,
                  login,
                  fullName: login,
                  avatarUrl,
                  isAuditor,
                });
              }

              return Array.from(candidates.values());
            }, clusterArg)
            .catch(() => []);

          if (domSeatsRaw.length > 0) {
            const normalizedDomSeats = parseZone01MapPayload({ seats: domSeatsRaw }).filter(
              (s) => String(s.building) === clusterArg
            );
            if (normalizedDomSeats.length > 0) {
              await savePlaywrightState(context, config).catch(() => undefined);
              return { seats: normalizedDomSeats, status: 200 };
            }
          }
        }

        // If HTML login page came back with 200, try re-authenticating once
        if (
          allowRelogin &&
          (result.text.trim().toLowerCase().startsWith("<!doctype") ||
            result.text.trim().toLowerCase().startsWith("<html"))
        ) {
          await page.goto(ZONE01_LOGIN_URL, {
            waitUntil: "domcontentloaded",
            timeout: 30_000,
          });
          await loginToZone01Profile(page, context, config);
          return runClusterRequest(false);
        }

        if (result.status < 200 || result.status >= 300) {
          throw new Error(
            `Playwright Zone01 action failed with HTTP ${result.status} (content-type=${result.contentType}) for cluster ${clusterArg}. Preview: ${previewBody(result.text)}`
          );
        }

        const seats = parseRscOrThrowAuth(
          result.text,
          clusterArg,
          result.status,
          result.contentType
        );
        await savePlaywrightState(context, config).catch(() => undefined);
        return { seats, status: result.status };
      };

      return runClusterRequest(true);
    },
    close: async () => {
      await savePlaywrightState(context, config).catch(() => undefined);
      await context.close();
    },
  };
}

function computeSyncHash(seats: SeatPresence[]): string {
  return seats
    .slice()
    .sort((a, b) => a.seatId.localeCompare(b.seatId))
    .map((s) => `${s.seatId}:${s.login}:${s.avatarUrl}:${s.isAuditor ? 1 : 0}`)
    .join("|");
}

let lastPushedHash: string | null = null;

export function resetSyncWorkerHashForTesting(): void {
  lastPushedHash = null;
}

export async function syncOnce(
  config: WorkerConfig = loadWorkerConfig(),
  playwrightHandle?: PlaywrightBrowserHandle | null,
  options?: {
    forcePush?: boolean;
    onSeatsFetched?: (args: {
      seats: SeatPresence[];
      buildingScope?: 1 | 2;
    }) => Promise<SyncMapResponse>;
  }
): Promise<SyncMapResponse | null> {
  let seats: SeatPresence[] = [];
  let scopeToBuilding1 = false;
  let b1Count = 0;
  let b2Count = 0;
  let diagSummary = "";

  if (!playwrightHandle && config.mode === "fetch") {
    try {
      const fetched = await fetchAllZone01SeatsViaCookie({
        zone01Cookie: config.zone01Cookie,
        zone01NextAction: config.zone01NextAction,
        zone01UserAgent: config.zone01UserAgent,
      });
      seats = fetched.seats;
      scopeToBuilding1 = fetched.buildingScope === 1;
      b1Count = seats.filter((s) => s.building === 1).length;
      b2Count = seats.filter((s) => s.building === 2).length;
      diagSummary = `source=${fetched.source} | b1=${b1Count} | b2=${b2Count}`;
    } catch (err) {
      if (err instanceof CloudflareChallengeError || err instanceof Zone01AuthError) {
        console.warn(
          `[map:sync] Auth/Cloudflare warning: ${err.message} Skipping push so active seats are preserved.`
        );
        return null;
      }
      throw err;
    }
  } else {
    const fetchCluster = playwrightHandle
      ? (c: "1" | "2") => playwrightHandle.fetchCluster(c)
      : (c: "1" | "2") => fetchZone01ClusterSeats(c, config);

    let b1Seats: SeatPresence[] = [];
    let b1Status = 0;

    try {
      const res1 = await fetchCluster("1");
      b1Seats = res1.seats;
      b1Status = res1.status;
    } catch (err) {
      if (err instanceof CloudflareChallengeError || err instanceof Zone01AuthError) {
        console.warn(
          `[map:sync] Auth/Cloudflare warning on cluster 1: ${err.message} Skipping push so active seats are preserved.`
        );
        return null;
      }
      throw err;
    }

    let b2Seats: SeatPresence[] = [];
    let b2Status: number | string = "skipped";
    let b2Succeeded = false;
    try {
      const res2 = await fetchCluster("2");
      b2Seats = res2.seats;
      b2Status = res2.status;
      b2Succeeded = true;
    } catch (err) {
      b2Status = err instanceof Zone01AuthError ? `auth-${err.status ?? "err"}` : "error";
      console.warn(
        `[map:sync] Non-fatal cluster 2 fetch skipped (${b2Status}): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    const combinedBySeat = new Map<string, SeatPresence>();
    for (const seat of [...b1Seats, ...b2Seats]) {
      combinedBySeat.set(seat.seatId.toLowerCase(), seat);
    }
    seats = Array.from(combinedBySeat.values());
    const cluster1ReturnedB2 = b1Seats.some((s) => s.building === 2);
    scopeToBuilding1 = !b2Succeeded && !cluster1ReturnedB2;
    b1Count = b1Seats.length;
    b2Count = b2Seats.length;
    diagSummary = `z1=HTTP ${b1Status} (${b1Count} seats) | z2=${b2Status} (${b2Count} seats)`;
  }

  const nextHash = `${scopeToBuilding1 ? "b1:" : "all:"}${computeSyncHash(seats)}`;
  const changed = options?.forcePush || lastPushedHash === null || lastPushedHash !== nextHash;

  console.log(
    `[map:sync] Diagnostics | mode=${config.mode} | ${diagSummary} | total=${seats.length} | scope=${scopeToBuilding1 ? "building=1" : "all"} | diff=${changed ? "CHANGED" : "UNCHANGED"}`
  );

  if (!config.mapSyncSecret && !options?.onSeatsFetched) {
    console.log(
      "[map:sync] MAP_SYNC_SECRET not set (dry/print-cookie run) — skipping HTTP push."
    );
    return {
      ok: true,
      synced: seats.length,
      updatedAt: new Date().toISOString(),
    };
  }

  if (!changed) {
    return {
      ok: true,
      synced: seats.length,
      updatedAt: new Date().toISOString(),
    };
  }

  if (options?.onSeatsFetched) {
    const payload = await options.onSeatsFetched({
      seats,
      buildingScope: scopeToBuilding1 ? 1 : undefined,
    });
    lastPushedHash = nextHash;
    console.log(
      `[map:sync] In-process sync | synced=${payload.synced} | updatedAt=${payload.updatedAt}`
    );
    return payload;
  }

  const pushUrl = scopeToBuilding1
    ? `${config.nexusSyncUrl}${config.nexusSyncUrl.includes("?") ? "&" : "?"}building=1`
    : config.nexusSyncUrl;

  const pushRes = await fetch(pushUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.mapSyncSecret}`,
    },
    body: JSON.stringify({
      seats,
      ...(scopeToBuilding1 ? { building: 1 } : {}),
    }),
  });

  if (!pushRes.ok) {
    const errBody = await pushRes.text().catch(() => "");
    throw new Error(
      `Push to ${pushUrl} failed (HTTP ${pushRes.status}): ${previewBody(errBody, 400)}`
    );
  }

  const payload = (await pushRes.json()) as SyncMapResponse;
  lastPushedHash = nextHash;
  console.log(
    `[map:sync] Push HTTP ${pushRes.status} -> ${pushUrl} | synced=${payload.synced} | updatedAt=${payload.updatedAt}`
  );
  return payload;
}

async function runWorker(): Promise<void> {
  const runOnceOnly = process.argv.includes("--once");
  const config = loadWorkerConfig();
  const cookieNames = config.zone01Cookie ? getCookieNames(config.zone01Cookie) : [];

  console.log(
    `[map:sync] Starting Zone01 Oujda sync worker | mode=${config.mode} | headless=${config.playwrightHeadless} | target=${config.nexusSyncUrl} | profileDir=${config.playwrightProfileDir} | profileAuthConfigured=${Boolean(
      config.zone01ProfileUsername && config.zone01ProfilePassword
    )} | nextAction=${config.zone01NextAction} | cookies=[${cookieNames.join(", ")}] | interval=${
      POLL_INTERVAL_MS / 1000
    }s`
  );

  let pwHandle: PlaywrightBrowserHandle | null = null;
  if (config.mode === "playwright") {
    pwHandle = await createPlaywrightHandle(config);
  }

  let inFlight = false;
  const executeCycle = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      await syncOnce(config, pwHandle, { forcePush: runOnceOnly });
    } catch (err) {
      console.error(
        `[map:sync] Cycle failed:`,
        err instanceof Error ? err.message : err
      );
    } finally {
      inFlight = false;
    }
  };

  await executeCycle();
  if (runOnceOnly) {
    if (pwHandle) await pwHandle.close();
    return;
  }

  const timer = setInterval(() => {
    void executeCycle();
  }, POLL_INTERVAL_MS);

  const shutdown = async () => {
    console.log("\n[map:sync] Shutting down worker.");
    clearInterval(timer);
    if (pwHandle) await pwHandle.close().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const entryScriptName =
  typeof process.argv[1] === "string" ? path.basename(process.argv[1]) : "";
const isMainEntry =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(process.argv[1]).href &&
  /^sync-map\.(ts|js|mjs|cjs)$/i.test(entryScriptName);

if (isMainEntry) {
  runWorker().catch((err) => {
    console.error("[map:sync] Fatal startup error:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
