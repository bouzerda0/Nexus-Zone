import { useQuery } from "@tanstack/react-query";
import {
  discoverPiscines,
  fetchPiscineObjectDetail,
  fetchPiscineProgram,
  fetchPiscineSessionDetails,
} from "@/lib/piscine-graphql";
import {
  extractMarkdownHeadings,
  fetchGithubSubjectForItem,
  fetchRawRepoFileText,
  GITHUB_CONFIG,
} from "@/lib/piscine-github";
import type { PiscineCatalogItem, PiscineSession } from "@/types/piscine";

export function usePiscineDiscovery() {
  const token = localStorage.getItem("jwt");
  return useQuery({
    queryKey: ["piscine", "discovery", token?.slice(-12) || "none"],
    queryFn: ({ signal }) => discoverPiscines(signal),
    enabled: Boolean(token),
    staleTime: 2 * 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
  });
}

export function usePiscineProgram(catalogItem: PiscineCatalogItem | null) {
  const token = localStorage.getItem("jwt");
  const primaryObjectId =
    catalogItem?.latestSession.objectId ??
    catalogItem?.sessions.find((s) => s.objectId !== null)?.objectId ??
    null;

  return useQuery({
    queryKey: [
      "piscine",
      "program",
      catalogItem?.slug ?? null,
      primaryObjectId,
      token?.slice(-12) || "none",
    ],
    queryFn: ({ signal }) => {
      if (!catalogItem) throw new Error("No Piscine catalog item found");
      return fetchPiscineProgram(
        {
          slug: catalogItem.slug,
          name: catalogItem.name,
          basePath: catalogItem.latestSession.path,
          objectId: primaryObjectId,
          sessions: catalogItem.sessions,
        },
        signal
      );
    },
    enabled: Boolean(token && catalogItem),
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    retry: 1,
  });
}

export function usePiscineObjectDetail(objectId: number | null, parentId?: number | null) {
  const token = localStorage.getItem("jwt");
  return useQuery({
    queryKey: [
      "piscine",
      "object-detail",
      objectId,
      parentId ?? null,
      token?.slice(-12) || "none",
    ],
    queryFn: ({ signal }) => {
      if (!objectId || !Number.isFinite(objectId)) {
        throw new Error("Invalid subject or exercise ID");
      }
      return fetchPiscineObjectDetail({ objectId, parentId }, signal);
    },
    enabled: Boolean(token && objectId && Number.isFinite(objectId)),
    staleTime: 3 * 60_000,
    gcTime: 15 * 60_000,
    retry: 1,
  });
}

export function usePiscineGithubSubject(params: {
  objectId: number | null;
  itemName: string | null;
  itemType: string | null;
  trackKey: string;
  attrs: Record<string, unknown> | null;
}) {
  const { objectId, itemName, itemType, trackKey, attrs } = params;
  const subjectAttrKey =
    typeof attrs?.subject === "string"
      ? attrs.subject
      : typeof attrs?.githubPath === "string"
      ? attrs.githubPath
      : "";

  return useQuery({
    queryKey: [
      "piscine",
      "github-subject",
      GITHUB_CONFIG.branch,
      objectId,
      itemName,
      itemType,
      trackKey,
      subjectAttrKey,
    ],
    queryFn: ({ signal }) => {
      if (!itemName) throw new Error("Missing subject name");
      return fetchGithubSubjectForItem({
        itemName,
        itemType: itemType || "item",
        trackKey,
        attrs,
        signal,
      });
    },
    enabled: Boolean(objectId && itemName),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
  });
}

export function usePiscineGithubMarkdownFile(repoPath: string | null) {
  return useQuery({
    queryKey: ["piscine", "github-md", GITHUB_CONFIG.branch, repoPath],
    queryFn: async ({ signal }) => {
      if (!repoPath) throw new Error("Missing file path");
      const content = await fetchRawRepoFileText(repoPath, GITHUB_CONFIG.branch, signal);
      return {
        path: repoPath,
        content,
        headings: extractMarkdownHeadings(content),
      };
    },
    enabled: Boolean(repoPath),
    staleTime: 15 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
  });
}

export function usePiscineSessionDetails(params: {
  session: PiscineSession | null;
  startDate?: string;
  endDate?: string;
  cohort?: string;
  allSessions?: PiscineSession[];
  moduleEventId?: number | null;
  moduleLevelsByLogin?: Record<string, number> | null;
  moduleMemberLogins?: string[] | null;
  enrollmentsByEventId?: Record<number, string[]> | null;
}) {
  const {
    session,
    startDate,
    endDate,
    cohort,
    allSessions,
    moduleEventId,
    moduleLevelsByLogin,
    moduleMemberLogins,
    enrollmentsByEventId,
  } = params;
  const token = localStorage.getItem("jwt");

  return useQuery({
    queryKey: [
      "piscine",
      "session-details",
      session?.eventId ?? null,
      startDate || "",
      endDate || "",
      cohort || "All",
      moduleEventId ?? null,
      token?.slice(-12) || "none",
    ],
    queryFn: ({ signal }) => {
      if (!session) throw new Error("No Piscine session selected");
      return fetchPiscineSessionDetails(
        {
          session,
          startDate,
          endDate,
          cohort,
          allSessions,
          moduleEventId,
          moduleLevelsByLogin,
          moduleMemberLogins,
          enrollmentsByEventId,
        },
        signal
      );
    },
    enabled: Boolean(token && session),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
  });
}
