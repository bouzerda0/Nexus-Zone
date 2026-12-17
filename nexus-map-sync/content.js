const SYNC_INTERVAL_MS = 120000;
const STORAGE_KEY = "nexus_map_last_sync";

async function syncMap(force = false) {
  const now = Date.now();
  const lastSync = Number(localStorage.getItem(STORAGE_KEY) || 0);
  if (!force && now - lastSync < SYNC_INTERVAL_MS) return;

  try {
    const res = await fetch("/map", { credentials: "include" });
    const html = res.ok ? await res.text() : "";
    const domHtml = location.pathname.startsWith("/map")
      ? document.documentElement.outerHTML
      : "";

    if ((!html || html.includes("Just a moment")) && !domHtml) return;

    chrome.runtime.sendMessage(
      { type: "NEXUS_PUSH_MAP", html, domHtml },
      (reply) => {
        if (reply?.ok) {
          localStorage.setItem(STORAGE_KEY, String(Date.now()));
          console.log("[Nexus Sync] Updated:", reply.data);
        } else {
          console.warn("[Nexus Sync] Failed:", reply);
        }
      }
    );
  } catch (err) {
    console.warn("[Nexus Sync] Error:", err);
  }
}

setTimeout(() => syncMap(true), 2500);
setInterval(() => syncMap(false), SYNC_INTERVAL_MS);
