const API_URL = "https://nexus-01.xyz/api/map/push";

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "NEXUS_PUSH_MAP") return false;

  fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      html: msg.html || "",
      domHtml: msg.domHtml || "",
      syncedBy: "extension",
    }),
  })
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      sendResponse({ ok: r.ok, status: r.status, data });
    })
    .catch((err) => {
      sendResponse({ ok: false, error: err?.message || "Network error" });
    });

  return true;
});
