#!/usr/bin/env node
/**
 * Read-only Zone01 Oujda piscine threshold discovery script.
 * Does NOT modify any data or app files.
 *
 * Usage:
 *   ZONE01_JWT="<your_zone01_jwt>" node scripts/discover-piscine-thresholds.mjs
 */

const GQL_ENDPOINT = "https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql";
const MODULE_EVENT_ID = 41;

const FAMILIES = [
  {
    key: "go",
    label: "Go (Selection)",
    latestNormalId: 570,
    isSpecialization: false,
    ids: [570, 355, 261, 160, 75, 50, 29, 11],
  },
  {
    key: "rust",
    label: "Rust",
    latestNormalId: 667,
    isSpecialization: false,
    ids: [667, 387, 491, 379, 328, 297, 276, 239],
  },
  {
    key: "js",
    label: "JS",
    latestNormalId: 526,
    isSpecialization: false,
    ids: [526, 465, 372, 322, 285, 189, 172, 67],
  },
  {
    key: "java",
    label: "Java",
    latestNormalId: 402,
    isSpecialization: false,
    ids: [619, 402, 518, 395, 365, 348, 306, 598],
  },
  {
    key: "ai",
    label: "AI Piscine",
    latestNormalId: 562,
    isSpecialization: true,
    ids: [562, 506, 471, 462],
  },
  {
    key: "scripting",
    label: "Scripting",
    latestNormalId: 556,
    isSpecialization: true,
    ids: [556, 504, 469],
  },
  {
    key: "flutter",
    label: "Flutter",
    latestNormalId: 559,
    isSpecialization: true,
    ids: [559, 512],
  },
  {
    key: "blockchain",
    label: "Blockchain",
    latestNormalId: 551,
    isSpecialization: true,
    ids: [551, 478],
  },
  {
    key: "ux",
    label: "UX",
    latestNormalId: 376,
    isSpecialization: true,
    ids: [376],
  },
];

const ALL_IDS = FAMILIES.flatMap((f) => f.ids);

function normLogin(login) {
  return String(login ?? "").trim().toLowerCase();
}

function parseLevel(raw) {
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function gql(query, variables, token) {
  const res = await fetch(GQL_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from Hasura`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join("; "));
  }
  return json.data;
}

function buildHistogram(values) {
  const counts = new Map();
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v === null) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) return { min: null, max: null, rows: [], gaps: [] };

  const rows = [];
  const gaps = [];
  for (let lvl = min; lvl <= max; lvl += 1) {
    const c = counts.get(lvl) ?? 0;
    if (c > 0) rows.push(`${lvl}: ${c}`);
    else gaps.push(lvl);
  }
  return { min, max, rows, gaps };
}

function formatRange(hist) {
  return hist.min === null ? "—" : `${hist.min}–${hist.max}`;
}

function formatDate(iso) {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : String(iso);
}

function countOverlap(setA, setB) {
  let count = 0;
  for (const login of setA) {
    if (setB.has(login)) count += 1;
  }
  return count;
}

function recommendRule(family, latestStats) {
  if (!latestStats || latestStats.total === 0) return "needs manual review (empty latest edition)";
  if (family.key === "go") {
    const missing = latestStats.missingFrom41;
    const present = latestStats.total - missing;
    if (missing > 0 && present > 0) {
      return `candidate: moduleMembership (event 41) — ${present} in module, ${missing} absent (verify no false negatives)`;
    }
    return "needs manual review (check moduleMembership against historical Go cohorts)";
  }
  if (latestStats.modHist.gaps.length > 0) {
    return `possible moduleLevel gap(s) at [${latestStats.modHist.gaps.join(", ")}] — inspect histogram before finalizing`;
  }
  if (family.isSpecialization && latestStats.pisHist.gaps.length > 0) {
    return `possible piscineLevel gap(s) at [${latestStats.pisHist.gaps.join(", ")}] — inspect histogram before finalizing`;
  }
  return "needs manual review (no clean zero-count gap in latest histogram)";
}

async function main() {
  const token = process.env.ZONE01_JWT?.trim();
  if (!token) {
    console.error("Missing ZONE01_JWT env var. Usage: ZONE01_JWT='<token>' node scripts/discover-piscine-thresholds.mjs");
    process.exit(1);
  }

  // 1. Fetch event metadata + shared /oujda/module (eventId 41) map once
  const metaQuery = `
    query DiscoverMeta($ids: [Int!]!, $moduleEventId: Int!) {
      events: event(where: { id: { _in: $ids } }) {
        id
        path
        startAt
        endAt
        object {
          name
          type
        }
      }
      moduleUsers: event_user(where: { eventId: { _eq: $moduleEventId } }) {
        userLogin
        level
      }
    }
  `;

  const metaData = await gql(metaQuery, { ids: ALL_IDS, moduleEventId: MODULE_EVENT_ID }, token);
  const eventMetaById = new Map();
  for (const ev of metaData.events ?? []) {
    eventMetaById.set(Number(ev.id), ev);
  }

  const moduleLevelByLogin = new Map();
  for (const row of metaData.moduleUsers ?? []) {
    const login = normLogin(row.userLogin);
    const lvl = parseLevel(row.level);
    if (!login) continue;
    if (lvl === null) {
      if (!moduleLevelByLogin.has(login)) moduleLevelByLogin.set(login, null);
      continue;
    }
    const prev = moduleLevelByLogin.get(login);
    if (prev === undefined || prev === null || lvl > prev) {
      moduleLevelByLogin.set(login, lvl);
    }
  }

  // 2. Fetch event_user per confirmed eventId in parallel batches
  const editionUsersById = new Map();
  const batchSize = 6;
  for (let i = 0; i < ALL_IDS.length; i += batchSize) {
    const batch = ALL_IDS.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (id) => {
        const data = await gql(
          `query EventUsers($id: Int!) { event_user(where: { eventId: { _eq: $id } }) { userLogin level } }`,
          { id },
          token
        );
        const byLogin = new Map();
        for (const row of data.event_user ?? []) {
          const login = normLogin(row.userLogin);
          if (!login) continue;
          const lvl = parseLevel(row.level);
          const prev = byLogin.get(login);
          if (prev === undefined || (lvl !== null && (prev === null || lvl > prev))) {
            byLogin.set(login, lvl);
          }
        }
        return { id, byLogin };
      })
    );
    for (const r of results) editionUsersById.set(r.id, r.byLogin);
  }

  // Precompute global Rust and Java login sets for JS progression signal
  const rustSet = new Set();
  for (const id of FAMILIES.find((f) => f.key === "rust").ids) {
    for (const login of editionUsersById.get(id)?.keys() ?? []) rustSet.add(login);
  }
  const javaSet = new Set();
  for (const id of FAMILIES.find((f) => f.key === "java").ids) {
    for (const login of editionUsersById.get(id)?.keys() ?? []) javaSet.add(login);
  }

  console.log(`# Piscine Threshold Discovery Report`);
  console.log(`- Shared module event (\`eventId: ${MODULE_EVENT_ID}\`) unique logins: **${moduleLevelByLogin.size}**\n`);

  const statsById = new Map();

  for (const family of FAMILIES) {
    // Chronological order by startAt asc (fallback id asc) for retake detection
    const orderedIds = [...family.ids].sort((a, b) => {
      const sa = Date.parse(eventMetaById.get(a)?.startAt ?? "");
      const sb = Date.parse(eventMetaById.get(b)?.startAt ?? "");
      if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa - sb;
      return a - b;
    });

    console.log(`## ${family.label}`);
    const extraCol = family.key === "js" ? " | In Rust | In Java" : "";
    const extraSep = family.key === "js" ? " | ---: | ---:" : "";
    console.log(`| eventId | path | startAt | endAt | total | missingFrom41 | retakesInLater | modLvl | pisLvl${extraCol} | flags |`);
    console.log(`| ---: | --- | --- | --- | ---: | ---: | ---: | --- | ---${extraSep} | --- |`);

    const familyStats = [];
    for (const id of [...orderedIds].reverse()) {
      const meta = eventMetaById.get(id);
      const users = editionUsersById.get(id) ?? new Map();
      const loginSet = new Set(users.keys());
      const modVals = [];
      const pisVals = [];
      let missingFrom41 = 0;

      for (const [login, pisLvl] of users.entries()) {
        pisVals.push(pisLvl);
        if (!moduleLevelByLogin.has(login)) {
          missingFrom41 += 1;
        } else {
          modVals.push(moduleLevelByLogin.get(login));
        }
      }

      const curIdx = orderedIds.indexOf(id);
      const laterIds = orderedIds.slice(curIdx + 1);
      let retakesInLater = 0;
      for (const login of loginSet) {
        if (laterIds.some((lid) => editionUsersById.get(lid)?.has(login))) {
          retakesInLater += 1;
        }
      }

      const modHist = buildHistogram(modVals);
      const pisHist = buildHistogram(pisVals);
      const flags = [];
      if (users.size === 0) flags.push("EMPTY");
      if (meta?.startAt && meta?.endAt) {
        const durMin = Math.round((Date.parse(meta.endAt) - Date.parse(meta.startAt)) / 60000);
        if (durMin >= 0 && durMin <= 60) flags.push(`SHORT(${durMin}m)`);
      }
      if ([619, 598, 239].includes(id)) flags.push("CHECKED");

      const row = {
        id,
        total: users.size,
        missingFrom41,
        retakesInLater,
        modHist,
        pisHist,
        loginSet,
      };
      statsById.set(id, row);
      familyStats.push(row);

      const jsCols =
        family.key === "js"
          ? ` | ${countOverlap(loginSet, rustSet)} | ${countOverlap(loginSet, javaSet)}`
          : "";
      console.log(
        `| ${id} | ${meta?.path ?? "—"} | ${formatDate(meta?.startAt)} | ${formatDate(meta?.endAt)} | ${users.size} | ${missingFrom41} | ${retakesInLater} | ${formatRange(modHist)} | ${formatRange(pisHist)}${jsCols} | ${flags.join(", ") || "—"} |`
      );
    }

    const latest = statsById.get(family.latestNormalId);
    if (latest) {
      console.log(`\n- **Latest normal (${family.latestNormalId}) moduleLevel histogram:** ${latest.modHist.rows.join(", ") || "—"}`);
      if (latest.modHist.gaps.length > 0) {
        console.log(`  - Empty moduleLevel gaps: \`${latest.modHist.gaps.join(", ")}\``);
      }
      if (family.isSpecialization) {
        console.log(`- **Latest normal (${family.latestNormalId}) piscineLevel histogram:** ${latest.pisHist.rows.join(", ") || "—"}`);
        if (latest.pisHist.gaps.length > 0) {
          console.log(`  - Empty piscineLevel gaps: \`${latest.pisHist.gaps.join(", ")}\``);
        }
      }
    }

    if (family.key === "ai") {
      const s471 = statsById.get(471)?.loginSet ?? new Set();
      const s462 = statsById.get(462)?.loginSet ?? new Set();
      console.log(`- **Overlap check (471 vs 462):** ${countOverlap(s471, s462)} shared logins (471: ${s471.size}, 462: ${s462.size})`);
    }

    console.log(`- **Recommended rule:** ${recommendRule(family, latest)}\n`);
  }
}

main().catch((err) => {
  console.error("Discovery failed:", err.message);
  process.exit(1);
});
