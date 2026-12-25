#!/usr/bin/env node
/**
 * Read-only Zone01 Oujda Go-selection cohort audit script.
 * Does NOT modify any data or app files, and NEVER logs JWTs.
 *
 * Usage:
 *   ZONE01_JWT="<your_zone01_jwt>" node scripts/audit-go-cohorts.mjs
 */

const GQL_ENDPOINT = "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql";
const MODULE_EVENT_ID = 41;
const DAY_MS = 24 * 60 * 60 * 1000;

function normLogin(login) {
  return String(login ?? "").trim().toLowerCase();
}

function fmtDate(iso) {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : String(iso);
}

function fmtDuration(startAt, endAt) {
  if (!startAt || !endAt) return "—";
  const s = Date.parse(startAt);
  const e = Date.parse(endAt);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return "—";
  const hours = (e - s) / (60 * 60 * 1000);
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

function medianMs(sortedMs) {
  if (sortedMs.length === 0) return null;
  const mid = Math.floor(sortedMs.length / 2);
  return sortedMs.length % 2 === 1
    ? sortedMs[mid]
    : Math.round((sortedMs[mid - 1] + sortedMs[mid]) / 2);
}

function percentileMs(sortedMs, p) {
  if (sortedMs.length === 0) return null;
  const idx = Math.min(
    sortedMs.length - 1,
    Math.max(0, Math.floor((sortedMs.length - 1) * p))
  );
  return sortedMs[idx];
}

function fmtMsDate(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "—";
}

async function gql(query, variables, token) {
  const res = await fetch(GQL_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(variables ? { query, variables } : { query }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from Hasura`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    return { data: json.data ?? null, errors: json.errors.map((e) => e.message) };
  }
  return { data: json.data ?? null, errors: [] };
}

async function fetchAllEventUsers(eventId, includeCreatedAt, token) {
  const rows = [];
  const pageSize = 2000;
  let offset = 0;
  const fields = includeCreatedAt ? "eventId userLogin createdAt" : "eventId userLogin";

  while (true) {
    const res = await gql(
      `query EventUsersPage($eventId: Int!, $limit: Int!, $offset: Int!) {
        event_user(
          where: { eventId: { _eq: $eventId } }
          order_by: { userLogin: asc }
          limit: $limit
          offset: $offset
        ) {
          ${fields}
        }
      }`,
      { eventId, limit: pageSize, offset },
      token
    );
    if (res.errors.length) {
      throw new Error(`event_user(${eventId}): ${res.errors.join("; ")}`);
    }
    const page = res.data?.event_user ?? [];
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }

  return rows;
}

async function main() {
  const token = process.env.ZONE01_JWT?.trim();
  if (!token) {
    console.error(
      "Missing ZONE01_JWT env var. Usage: ZONE01_JWT='<token>' node scripts/audit-go-cohorts.mjs"
    );
    process.exit(1);
  }

  // 1. Introspect relevant types to see exact available fields.
  const intro = await gql(
    `query IntrospectCohortSchema {
      userPublicView: __type(name: "user_public_view") {
        fields { name type { name kind ofType { name kind } } }
      }
      eventUser: __type(name: "event_user") {
        fields { name type { name kind ofType { name kind } } }
      }
      event: __type(name: "event") {
        fields { name type { name kind ofType { name kind } } }
      }
    }`,
    null,
    token
  );

  const upvFields = (intro.data?.userPublicView?.fields ?? []).map((f) => f.name);
  const euFields = (intro.data?.eventUser?.fields ?? []).map((f) => f.name);
  const evFields = (intro.data?.event?.fields ?? []).map((f) => f.name);
  const hasEuCreatedAt = euFields.includes("createdAt");
  const hasUpvLabels = upvFields.includes("labels");
  const hasEventCohorts = evFields.includes("cohorts");

  console.log("# Zone01 Oujda Go Cohort Audit\n");
  console.log("## 1. Schema Signals");
  console.log(`- \`user_public_view\` fields: ${upvFields.join(", ") || "unavailable"}`);
  console.log(`- \`event_user\` has \`createdAt\`: **${hasEuCreatedAt}**`);
  console.log(`- \`user_public_view\` has \`labels\`: **${hasUpvLabels}**`);
  console.log(`- \`event\` has \`cohorts\`: **${hasEventCohorts}**\n`);

  // 2. Discover ALL Go selection events and non-/module/ piscine events.
  const [goEventsRes, rootPiscinesRes] = await Promise.all([
    gql(
      `query AllGoEvents($pattern: String!) {
        event(
          where: { path: { _ilike: $pattern } }
          order_by: { startAt: asc, id: asc }
        ) {
          id
          path
          startAt
          endAt
          object { id name type }
          ${hasEventCohorts ? "cohorts { labelName }" : ""}
        }
      }`,
      { pattern: "%oujda%piscine-go%" },
      token
    ),
    gql(
      `query NonModulePiscines($objType: String!, $modPattern: String!) {
        event(
          where: {
            object: { type: { _eq: $objType } }
            path: { _nilike: $modPattern }
          }
          order_by: { startAt: asc, id: asc }
        ) {
          id
          path
          startAt
          endAt
          object { id name type }
        }
      }`,
      { objType: "piscine", modPattern: "%/module/%" },
      token
    ),
  ]);

  if (goEventsRes.errors.length) {
    throw new Error(`AllGoEvents: ${goEventsRes.errors.join("; ")}`);
  }

  const goEvents = (goEventsRes.data?.event ?? []).filter((ev) => {
    const p = String(ev.path ?? "").toLowerCase();
    return p === "/oujda/piscine-go" || p === "/oujda/piscine-go-oujda" || !p.includes("/piscine-go/");
  });

  const nonModulePiscines = (rootPiscinesRes.data?.event ?? []).filter((ev) => {
    const p = String(ev.path ?? "").toLowerCase();
    return p.startsWith("/oujda/");
  });

  console.log("## 2. Non-/module/ Oujda Piscine Events");
  for (const ev of nonModulePiscines) {
    console.log(
      `- \`${ev.id}\` | \`${ev.path}\` | ${fmtDate(ev.startAt)} → ${fmtDate(ev.endAt)} (${fmtDuration(ev.startAt, ev.endAt)})`
    );
  }
  console.log("");

  // 3. Load /oujda/module (eventId: 41) participants with createdAt if exposed.
  const moduleRows = await fetchAllEventUsers(MODULE_EVENT_ID, hasEuCreatedAt, token);
  const moduleByLogin = new Map();
  for (const row of moduleRows) {
    const login = normLogin(row.userLogin);
    if (!login) continue;
    const ms = hasEuCreatedAt && row.createdAt ? Date.parse(row.createdAt) : NaN;
    const prev = moduleByLogin.get(login);
    if (!prev || (Number.isFinite(ms) && (!Number.isFinite(prev.createdAtMs) || ms < prev.createdAtMs))) {
      moduleByLogin.set(login, {
        createdAtMs: Number.isFinite(ms) ? ms : null,
        createdAtRaw: row.createdAt ?? null,
      });
    }
  }
  console.log(`- \`/oujda/module\` (\`eventId: ${MODULE_EVENT_ID}\`) unique logins: **${moduleByLogin.size}**\n`);

  // 4. Optional user_public_view.labels check.
  if (hasUpvLabels) {
    const sampleLogins = Array.from(moduleByLogin.keys()).slice(0, 50);
    const labelRes = await gql(
      `query SampleLabels($logins: [String!]!) {
        user_public_view(where: { login: { _in: $logins } }) {
          login
          labels { labelName }
        }
      }`,
      { logins: sampleLogins },
      token
    );
    if (labelRes.errors.length) {
      console.log(`- \`user_public_view.labels\` query error: ${labelRes.errors.join("; ")}\n`);
    } else {
      const counts = new Map();
      let withLabels = 0;
      for (const row of labelRes.data?.user_public_view ?? []) {
        const lbls = (row.labels ?? []).map((l) => l?.labelName).filter(Boolean);
        if (lbls.length > 0) withLabels += 1;
        for (const l of lbls) counts.set(l, (counts.get(l) ?? 0) + 1);
      }
      console.log(`## 3. \`user_public_view.labels\` Sample (${sampleLogins.length} module students)`);
      console.log(`- Students with >=1 label: **${withLabels}/${sampleLogins.length}**`);
      for (const [name, c] of Array.from(counts.entries()).sort((a, b) => b[1] - a[1])) {
        console.log(`  - \`${name}\`: ${c}`);
      }
      console.log("");
    }
  }

  // 5. Fetch event_user per Go event and compute overlap & module41 join clusters.
  const eventUsersMap = new Map();
  const loginEventsMap = new Map();

  for (const ev of goEvents) {
    const rows = await fetchAllEventUsers(ev.id, hasEuCreatedAt, token);
    const logins = new Set();
    for (const r of rows) {
      const login = normLogin(r.userLogin);
      if (!login) continue;
      logins.add(login);
      if (!loginEventsMap.has(login)) loginEventsMap.set(login, []);
      loginEventsMap.get(login).push(ev.id);
    }
    eventUsersMap.set(ev.id, logins);
  }

  // Compute stats per Go event.
  const stats = [];
  let prevEndMs = null;
  for (const ev of goEvents) {
    const logins = eventUsersMap.get(ev.id) ?? new Set();
    const startMs = ev.startAt ? Date.parse(ev.startAt) : NaN;
    const endMs = ev.endAt ? Date.parse(ev.endAt) : NaN;
    const durMs = Number.isFinite(startMs) && Number.isFinite(endMs) ? endMs - startMs : NaN;
    const gapFromPrevDays =
      prevEndMs !== null && Number.isFinite(startMs)
        ? ((startMs - prevEndMs) / DAY_MS).toFixed(1)
        : "—";

    const modJoinMs = [];
    let inModule41 = 0;
    let uniqueToThis = 0;
    let retakersInOther = 0;
    let moduleInOther = 0;

    for (const login of logins) {
      const evs = loginEventsMap.get(login) ?? [];
      const isRetaker = evs.length > 1;
      if (isRetaker) retakersInOther += 1;
      else uniqueToThis += 1;

      const mod = moduleByLogin.get(login);
      if (mod) {
        inModule41 += 1;
        if (isRetaker) moduleInOther += 1;
        if (mod.createdAtMs !== null) modJoinMs.push(mod.createdAtMs);
      }
    }

    modJoinMs.sort((a, b) => a - b);
    const p10 = percentileMs(modJoinMs, 0.1);
    const med = medianMs(modJoinMs);
    const p90 = percentileMs(modJoinMs, 0.9);
    const minJ = modJoinMs[0] ?? null;
    const maxJ = modJoinMs[modJoinMs.length - 1] ?? null;
    const cohortLabels = hasEventCohorts
      ? Array.from(new Set((ev.cohorts ?? []).map((c) => c?.labelName).filter(Boolean)))
      : [];

    const flags = [];
    if (Number.isFinite(durMs) && durMs < DAY_MS) flags.push("TEST_<24H");
    if (inModule41 === 0) flags.push("NO_MOD41");
    else if (inModule41 < 5) flags.push("TINY_MOD41");

    stats.push({
      id: ev.id,
      path: ev.path,
      startAt: ev.startAt,
      endAt: ev.endAt,
      startMs,
      endMs,
      durMs,
      duration: fmtDuration(ev.startAt, ev.endAt),
      gapFromPrevDays,
      totalStudents: logins.size,
      inModule41,
      minJ,
      p10,
      med,
      p90,
      maxJ,
      uniqueToThis,
      retakersInOther,
      moduleInOther,
      cohortLabels,
      flags,
    });

    if (Number.isFinite(endMs) && (!Number.isFinite(durMs) || durMs >= DAY_MS)) {
      prevEndMs = endMs;
    }
  }

  // Propose cohort clusters purely by module41 median join date within 21 days.
  let nextCohortNum = 0;
  let lastClusterMedMs = null;
  for (const s of stats) {
    if (s.flags.includes("TEST_<24H") || s.inModule41 === 0) {
      s.proposedCohort = "EXCLUDED";
      continue;
    }
    if (s.med !== null && lastClusterMedMs !== null && Math.abs(s.med - lastClusterMedMs) <= 21 * DAY_MS) {
      s.proposedCohort = `Cohort ${nextCohortNum} (wave)`;
    } else {
      nextCohortNum += 1;
      s.proposedCohort = `Cohort ${nextCohortNum}`;
      lastClusterMedMs = s.med;
    }
  }

  console.log("## 4. Go Selection Events Diagnostic Table\n");
  console.log(
    "| eventId | path | startAt | endAt | dur | gapDays | totalStudents | inModule41 | module41JoinDateRange (min..max / med) | uniqueVsRetakers | event.cohorts | proposedCohort | flags |"
  );
  console.log(
    "| ---: | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |"
  );
  for (const s of stats) {
    const range =
      s.minJ !== null
        ? `${fmtMsDate(s.minJ)}..${fmtMsDate(s.maxJ)} (p10:${fmtMsDate(s.p10)} med:${fmtMsDate(s.med)} p90:${fmtMsDate(s.p90)})`
        : "—";
    console.log(
      `| ${s.id} | ${s.path} | ${fmtDate(s.startAt)} | ${fmtDate(s.endAt)} | ${s.duration} | ${s.gapFromPrevDays} | ${s.totalStudents} | ${s.inModule41} | ${range} | ${s.uniqueToThis} uniq / ${s.retakersInOther} retake (${s.moduleInOther} in mod41) | ${s.cohortLabels.join(", ") || "—"} | ${s.proposedCohort} | ${s.flags.join(", ") || "—"} |`
    );
  }
  console.log("");

  // 6. Pairwise overlap summary for consecutive Go events.
  console.log("## 5. Consecutive Event Overlaps & Module-41 Entry Gaps\n");
  for (let i = 1; i < stats.length; i += 1) {
    const a = stats[i - 1];
    const b = stats[i];
    const setA = eventUsersMap.get(a.id) ?? new Set();
    const setB = eventUsersMap.get(b.id) ?? new Set();
    let shared = 0;
    let sharedInMod = 0;
    for (const login of setA) {
      if (setB.has(login)) {
        shared += 1;
        if (moduleByLogin.has(login)) sharedInMod += 1;
      }
    }
    const medDiffDays =
      a.med !== null && b.med !== null ? ((b.med - a.med) / DAY_MS).toFixed(1) : "—";
    console.log(
      `- \`${a.id}\` → \`${b.id}\`: start-after-end gap = **${b.gapFromPrevDays}d**, shared logins = **${shared}** (${sharedInMod} in mod41), median mod41 join diff = **${medDiffDays}d**`
    );
  }
}

main().catch((err) => {
  console.error("Audit failed:", err.message);
  process.exit(1);
});
