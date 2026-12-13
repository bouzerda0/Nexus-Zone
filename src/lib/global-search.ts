import {
  CAMPUS_LAYOUT,
  getTotalSeatsForBuilding,
  type FloorplanZoneId,
} from "@/config/campusLayout";
import { getProgramNodeRoute } from "@/lib/piscine-graphql";
import { isExerciseNodeType, formatNodeTitle, formatNodeTypeLabel } from "@/components/piscine/piscine-format";
import type { BuildingNumber, SeatPresence } from "@contracts/nexus-map";
import type {
  PiscineDiscoveryResult,
  PiscineProgramData,
  PiscineProgramNode,
} from "@/types/piscine";
import type { GithubSubjectsIndex } from "@/types/piscine-github";

export const OPEN_GLOBAL_SEARCH_EVENT = "nexus:open-global-search";

export function openGlobalSearch(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_GLOBAL_SEARCH_EVENT));
  }
}

export type GlobalSearchCategory =
  | "all"
  | "subject"
  | "exercise"
  | "squad"
  | "map";

export interface GlobalSearchItem {
  id: string;
  category: Exclude<GlobalSearchCategory, "all">;
  title: string;
  subtitle: string;
  meta: string;
  route: string;
  keywords: string[];
}

export interface SquadSearchInput {
  id: number | string;
  projectName: string;
  language?: string;
  status?: string;
  currentMembers?: number;
  maxMembers?: number;
  members?: Array<{ login: string }>;
}

const ZONE_LABELS: Record<FloorplanZoneId, string> = {
  "top-right-vertical": "Top-Right Cluster",
  "mid-left-horizontal": "Middle-Left Cluster",
  "mid-right-horizontal": "Middle-Right Cluster",
  "bottom-center-vertical": "Bottom-Center Cluster",
  "b2-north": "North Wing",
  "b2-south": "South Wing",
};

const WORKSTATION_RE = /^z([12])r(\d{1,2})s(\d{1,2})$/i;

export function parseWorkstationQuery(query: string): GlobalSearchItem | null {
  const trimmed = query.trim().toLowerCase();
  const match = trimmed.match(WORKSTATION_RE);
  if (!match) return null;

  const buildingNum = Number(match[1]) as BuildingNumber;
  const rowNum = Number(match[2]);
  const seatNum = Number(match[3]);
  const rowId = `R${rowNum}`;
  const layout = CAMPUS_LAYOUT[buildingNum];
  const row = layout?.rows.find((r) => r.id.toUpperCase() === rowId);
  if (!row || seatNum < 1 || seatNum > row.seatCount) return null;

  const seatId = `z${buildingNum}r${rowNum}s${seatNum}`;
  return {
    id: `map:seat:${seatId}`,
    category: "map",
    title: `Workstation ${seatId}`,
    subtitle: `${layout.name} · ${row.label} Seat ${seatNum}`,
    meta: ZONE_LABELS[row.zone],
    route: `/map?building=${buildingNum}&q=${encodeURIComponent(seatId)}`,
    keywords: [seatId, layout.name, row.label, `seat ${seatNum}`, ZONE_LABELS[row.zone]],
  };
}

export function buildCampusMapSearchItems(seats: SeatPresence[] = []): GlobalSearchItem[] {
  const items: GlobalSearchItem[] = [];

  for (const b of [1, 2] as const) {
    const layout = CAMPUS_LAYOUT[b];
    const totalSeats = getTotalSeatsForBuilding(b);
    items.push({
      id: `map:building:${b}`,
      category: "map",
      title: layout.name,
      subtitle: layout.subtitle,
      meta: `${layout.rows.length} rows · ${totalSeats} workstations`,
      route: `/map?building=${b}`,
      keywords: [
        layout.name,
        `building ${b}`,
        `b${b}`,
        `z${b}`,
        layout.subtitle,
        "campus map",
        "cluster",
      ],
    });

    for (const row of layout.rows) {
      const rowNum = row.id.replace(/^R/i, "");
      const prefix = `z${b}r${rowNum}`;
      const zoneLabel = ZONE_LABELS[row.zone];
      items.push({
        id: `map:row:${b}:${row.id}`,
        category: "map",
        title: `${layout.name} · Row ${row.id}`,
        subtitle: zoneLabel,
        meta: `${row.seatCount} seats · ${prefix}s1–${prefix}s${row.seatCount}`,
        route: `/map?building=${b}&q=${encodeURIComponent(row.id)}`,
        keywords: [
          layout.name,
          `b${b}`,
          row.id,
          `row ${rowNum}`,
          prefix,
          zoneLabel,
          "workstation",
        ],
      });
    }
  }

  for (const seat of seats) {
    const buildingLabel = `Building 0${seat.building}`;
    items.push({
      id: `map:occupant:${seat.seatId}:${seat.login}`,
      category: "map",
      title: `${seat.fullName || seat.login} (@${seat.login})`,
      subtitle: `${buildingLabel} · ${seat.row} Seat ${seat.position} · ${seat.seatId}`,
      meta: seat.isAuditor ? "Online · Auditor" : "Online · Student",
      route: `/map?building=${seat.building}&q=${encodeURIComponent(seat.seatId)}`,
      keywords: [
        seat.login,
        seat.fullName,
        seat.seatId,
        seat.row,
        buildingLabel,
        seat.isAuditor ? "auditor" : "student",
      ],
    });
  }

  return items;
}

function flattenProgramNodes(
  nodes: PiscineProgramNode[],
  trackSlug: string,
  trackName: string,
  parentLabel?: string,
  out: GlobalSearchItem[] = [],
  seenIds = new Set<string>()
): GlobalSearchItem[] {
  for (const node of nodes) {
    const isExercise = isExerciseNodeType(node.type);
    const category: "subject" | "exercise" = isExercise ? "exercise" : "subject";
    const route = getProgramNodeRoute(trackSlug, node);
    const displayTitle = formatNodeTitle(node.name);
    const itemId = `${category}:${trackSlug}:${node.id ?? node.key}`;

    if (!seenIds.has(itemId) && route) {
      seenIds.add(itemId);
      const typeLabel = formatNodeTypeLabel(node.type);
      const context = parentLabel ? `${trackName} · ${parentLabel}` : trackName;
      out.push({
        id: itemId,
        category,
        title: displayTitle,
        subtitle: context,
        meta:
          typeof node.xpAmount === "number" && node.xpAmount > 0
            ? `${typeLabel} · ${node.xpAmount} XP`
            : typeLabel,
        route,
        keywords: [
          node.name,
          displayTitle,
          trackName,
          trackSlug,
          typeLabel,
          parentLabel || "",
          node.userStatus || "",
        ].filter(Boolean),
      });
    }

    if (node.children && node.children.length > 0) {
      flattenProgramNodes(
        node.children,
        trackSlug,
        trackName,
        displayTitle,
        out,
        seenIds
      );
    }
  }
  return out;
}

function guessTrackForGithubDir(
  dirName: string,
  catalog: PiscineDiscoveryResult["catalog"]
): { slug: string; name: string } | null {
  const lower = dirName.toLowerCase();
  if (lower.startsWith("piscine-")) {
    const matched = catalog.find((c) => c.slug.toLowerCase() === lower);
    if (matched) return { slug: matched.slug, name: matched.name };
  }
  return null;
}

export function buildPiscineSearchItems(params: {
  discovery?: PiscineDiscoveryResult | null;
  programsBySlug?: Record<string, PiscineProgramData | undefined>;
  githubIndex?: GithubSubjectsIndex | null;
}): GlobalSearchItem[] {
  const { discovery, programsBySlug = {}, githubIndex } = params;
  const items: GlobalSearchItem[] = [];
  const seenProgramKeys = new Set<string>();
  const indexedNodeNames = new Set<string>();

  const catalog = discovery?.catalog ?? [];
  for (const track of catalog) {
    const enrolled = track.sessions.some((s) => s.currentUserEnrolled);
    items.push({
      id: `subject:track:${track.slug}`,
      category: "subject",
      title: track.name,
      subtitle: `${track.techLabel} Track`,
      meta: `${track.sessions.length} session${track.sessions.length === 1 ? "" : "s"}${enrolled ? " · Enrolled" : ""}`,
      route: `/piscine/${encodeURIComponent(track.slug)}?tab=program`,
      keywords: [
        track.name,
        track.slug,
        track.techLabel,
        track.techKey,
        ...track.allCohorts,
      ],
    });
    indexedNodeNames.add(track.slug.toLowerCase());
    indexedNodeNames.add(track.name.toLowerCase());

    const program = programsBySlug[track.slug];
    if (program?.programRoots) {
      const nodes = flattenProgramNodes(
        program.programRoots,
        track.slug,
        track.name,
        undefined,
        [],
        seenProgramKeys
      );
      for (const nodeItem of nodes) {
        items.push(nodeItem);
        indexedNodeNames.add(nodeItem.title.toLowerCase());
        nodeItem.keywords.forEach((k) => indexedNodeNames.add(k.toLowerCase()));
      }
    }
  }

  for (const [slug, program] of Object.entries(programsBySlug)) {
    if (!program?.programRoots) continue;
    if (catalog.some((c) => c.slug === slug)) continue;
    const nodes = flattenProgramNodes(
      program.programRoots,
      slug,
      formatNodeTitle(slug),
      undefined,
      [],
      seenProgramKeys
    );
    for (const nodeItem of nodes) {
      items.push(nodeItem);
      indexedNodeNames.add(nodeItem.title.toLowerCase());
    }
  }

  if (githubIndex?.directories) {
    for (const rawDir of githubIndex.directories) {
      const relPath = rawDir.replace(/^subjects\/+/i, "").trim();
      if (!relPath) continue;
      if (/(^|\/)(audit|resources|images|assets|tests?)$/i.test(relPath)) {
        continue;
      }

      const parts = relPath.split("/").filter(Boolean);
      const leafName = parts[parts.length - 1] || relPath;
      const rootDir = parts[0] || relPath;
      const normalized = leafName.toLowerCase();
      if (indexedNodeNames.has(normalized)) continue;

      const trackHint = guessTrackForGithubDir(rootDir, catalog);
      const files = githubIndex.filesByDirectory?.[rawDir] ?? [];
      const isExerciseLikely =
        !leafName.startsWith("piscine-") &&
        !leafName.startsWith("quest-") &&
        !leafName.startsWith("checkpoint-") &&
        files.length <= 4;

      const title = formatNodeTitle(leafName);
      if (indexedNodeNames.has(title.toLowerCase())) continue;

      const category: "subject" | "exercise" = isExerciseLikely
        ? "exercise"
        : "subject";
      const route = trackHint
        ? parts.length > 1
          ? `/piscine/${encodeURIComponent(trackHint.slug)}?tab=program&q=${encodeURIComponent(leafName)}`
          : `/piscine/${encodeURIComponent(trackHint.slug)}?tab=program`
        : `/piscine?q=${encodeURIComponent(leafName)}`;

      const subtitle =
        parts.length > 1
          ? `01-Edu · ${formatNodeTitle(parts.slice(0, -1).join(" / "))}`
          : "01-Edu Curriculum Subject";

      items.push({
        id: `${category}:github:${relPath}`,
        category,
        title,
        subtitle,
        meta:
          files.length > 0
            ? `${files.length} file${files.length === 1 ? "" : "s"}`
            : "Subject directory",
        route,
        keywords: [leafName, relPath, title, rawDir],
      });
    }
  }

  return items;
}

export function buildSquadSearchItems(squads: SquadSearchInput[]): GlobalSearchItem[] {
  const seen = new Set<string>();
  const items: GlobalSearchItem[] = [];

  for (const squad of squads) {
    const dedupeKey = `${squad.id}:${squad.projectName.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const lang = squad.language || "General";
    const membersLabel =
      typeof squad.currentMembers === "number" && typeof squad.maxMembers === "number"
        ? `${squad.currentMembers}/${squad.maxMembers} members`
        : "Squad";
    const status = squad.status || "In Progress";
    const memberLogins = (squad.members || [])
      .map((m) => m.login)
      .filter(Boolean);

    items.push({
      id: `squad:${squad.id}`,
      category: "squad",
      title: squad.projectName,
      subtitle: `${lang} · ${membersLabel}`,
      meta: status,
      route: `/squads?q=${encodeURIComponent(squad.projectName)}`,
      keywords: [squad.projectName, lang, status, ...memberLogins],
    });
  }

  return items;
}

function scoreFieldMatch(text: string, tokens: string[]): number {
  const lower = text.toLowerCase();
  if (!lower) return 0;
  const fullQuery = tokens.join(" ");
  if (lower === fullQuery) return 120;
  if (lower.startsWith(fullQuery)) return 90;

  let score = 0;
  for (const token of tokens) {
    if (lower === token) {
      score += 55;
    } else if (lower.startsWith(token)) {
      score += 38;
    } else if (new RegExp(`(^|[\\s._/-])${escapeRegExp(token)}`).test(lower)) {
      score += 26;
    } else if (lower.includes(token)) {
      score += 14;
    } else {
      return 0;
    }
  }
  return score;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function searchGlobalItems(
  items: GlobalSearchItem[],
  rawQuery: string,
  category: GlobalSearchCategory = "all",
  limit = 28
): GlobalSearchItem[] {
  const filteredByCategory =
    category === "all"
      ? items
      : items.filter((item) => item.category === category);

  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) {
    // When query is empty, surface a balanced cross-category starter list
    if (category !== "all") {
      return filteredByCategory.slice(0, limit);
    }
    const perCategoryCap = Math.max(2, Math.floor(limit / 4));
    const buckets: Record<Exclude<GlobalSearchCategory, "all">, GlobalSearchItem[]> = {
      subject: [],
      exercise: [],
      squad: [],
      map: [],
    };
    for (const item of filteredByCategory) {
      if (buckets[item.category].length < perCategoryCap) {
        buckets[item.category].push(item);
      }
    }
    return [
      ...buckets.subject,
      ...buckets.exercise,
      ...buckets.squad,
      ...buckets.map,
    ].slice(0, limit);
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const directSeat =
    category === "all" || category === "map"
      ? parseWorkstationQuery(trimmed)
      : null;

  const scored: Array<{ item: GlobalSearchItem; score: number }> = [];
  if (directSeat) {
    scored.push({ item: directSeat, score: 200 });
  }

  for (const item of filteredByCategory) {
    if (directSeat && item.id === directSeat.id) continue;

    const combined = `${item.title} ${item.subtitle} ${item.meta} ${item.keywords.join(" ")}`.toLowerCase();
    if (!tokens.every((token) => combined.includes(token))) {
      continue;
    }

    const titleScore = scoreFieldMatch(item.title, tokens);
    const subtitleScore = Math.round(scoreFieldMatch(item.subtitle, tokens) * 0.55);
    const keywordScore = item.keywords.reduce(
      (best, kw) => Math.max(best, Math.round(scoreFieldMatch(kw, tokens) * 0.7)),
      0
    );
    const metaScore = Math.round(scoreFieldMatch(item.meta, tokens) * 0.35);

    const bestScore =
      titleScore > 0
        ? titleScore * 2 + subtitleScore + keywordScore
        : Math.max(subtitleScore, keywordScore, metaScore, 8);

    scored.push({ item, score: bestScore });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.title.localeCompare(b.item.title);
  });

  return scored.slice(0, limit).map((entry) => entry.item);
}
