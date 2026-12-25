export interface RawGroupMember {
  userLogin?: string | null;
}

export interface RawSquadGroup {
  id?: number | string | null;
  captainLogin?: string | null;
  createdAt?: string | null;
  status?: string | null;
  path?: string | null;
  object?: {
    id?: number | string | null;
    name?: string | null;
    type?: string | null;
    attrs?: {
      groupMax?: number | null;
      language?: string | null;
    } | null;
  } | null;
  members?: Array<RawGroupMember | null> | null;
}

export interface SquadMemberEntry {
  login: string;
  avatarUrl: string | null;
  displayName?: string | null;
  isLeader: boolean;
}

export interface ProfileLookupEntry {
  login: string;
  avatarUrl: string | null;
  displayName?: string | null;
}

export const ZONE01_BASE_URL = "https://learn.zone01oujda.ma";

export function normalizeLogin(login: string | null | undefined): string {
  return typeof login === "string" ? login.trim().toLowerCase() : "";
}

export function expandLoginCaseVariants(
  logins: Array<string | null | undefined>
): string[] {
  const result = new Set<string>();
  for (const raw of logins) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    result.add(trimmed);
    result.add(trimmed.toLowerCase());
  }
  return Array.from(result);
}


export function normalizeZone01Avatar(
  rawAvatar: string | null | undefined,
  baseDomain = ZONE01_BASE_URL
): string | null {
  if (typeof rawAvatar !== "string") return null;
  const trimmed = rawAvatar.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const cleanBase = baseDomain.replace(/\/$/, "");
  if (trimmed.startsWith("/")) return `${cleanBase}${trimmed}`;
  return `${cleanBase}/git/avatars/${trimmed}`;
}

export function buildProfileLookup(
  entries: Array<{
    login?: string | null;
    avatarUrl?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    displayName?: string | null;
  }>
): Map<string, ProfileLookupEntry> {
  const map = new Map<string, ProfileLookupEntry>();
  for (const entry of entries) {
    const rawLogin = typeof entry.login === "string" ? entry.login.trim() : "";
    const key = normalizeLogin(rawLogin);
    if (!key) continue;
    const avatarUrl = normalizeZone01Avatar(entry.avatarUrl);
    const fullName =
      entry.displayName?.trim() ||
      [entry.firstName, entry.lastName]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .join(" ")
        .trim() ||
      null;

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        login: rawLogin,
        avatarUrl,
        displayName: fullName,
      });
    } else if (!existing.avatarUrl && avatarUrl) {
      map.set(key, {
        login: existing.login,
        avatarUrl,
        displayName: existing.displayName || fullName,
      });
    } else if (!existing.displayName && fullName) {
      map.set(key, {
        ...existing,
        displayName: fullName,
      });
    }
  }
  return map;
}

export function collectGroupLogins(groups: Array<RawSquadGroup | null | undefined>): string[] {
  const seen = new Map<string, string>();
  for (const group of groups) {
    if (!group) continue;
    const captain = typeof group.captainLogin === "string" ? group.captainLogin.trim() : "";
    const captainKey = normalizeLogin(captain);
    if (captainKey && !seen.has(captainKey)) {
      seen.set(captainKey, captain);
    }
    const rawMembers = Array.isArray(group.members) ? group.members : [];
    for (const member of rawMembers) {
      const login = typeof member?.userLogin === "string" ? member.userLogin.trim() : "";
      const key = normalizeLogin(login);
      if (key && !seen.has(key)) {
        seen.set(key, login);
      }
    }
  }
  return Array.from(seen.values());
}

export function findMissingProfileLogins(
  groups: Array<RawSquadGroup | null | undefined>,
  profileMap: Map<string, ProfileLookupEntry>
): string[] {
  const missing = new Map<string, string>();
  for (const group of groups) {
    if (!group) continue;
    const captain = typeof group.captainLogin === "string" ? group.captainLogin.trim() : "";
    const captainKey = normalizeLogin(captain);
    if (captainKey) {
      const entry = profileMap.get(captainKey);
      if (!entry || !entry.avatarUrl) {
        missing.set(captainKey, captain);
      }
    }
    const rawMembers = Array.isArray(group.members) ? group.members : [];
    for (const member of rawMembers) {
      const login = typeof member?.userLogin === "string" ? member.userLogin.trim() : "";
      const key = normalizeLogin(login);
      if (key && !profileMap.has(key) && !missing.has(key)) {
        missing.set(key, login);
      }
    }
  }
  return Array.from(missing.values());
}

export function resolveSquadLeaderAndMembers(
  group: RawSquadGroup,
  profileMap: Map<string, ProfileLookupEntry>
): {
  captainLogin: string | null;
  captainAvatarUrl: string | null;
  members: SquadMemberEntry[];
} {
  const rawCaptain = typeof group.captainLogin === "string" ? group.captainLogin.trim() : "";
  const captainKey = normalizeLogin(rawCaptain);
  const captainLogin = captainKey ? rawCaptain : null;

  const memberByKey = new Map<string, string>();
  const rawMembers = Array.isArray(group.members) ? group.members : [];
  for (const member of rawMembers) {
    const login = typeof member?.userLogin === "string" ? member.userLogin.trim() : "";
    const key = normalizeLogin(login);
    if (!key) continue;
    if (!memberByKey.has(key)) {
      memberByKey.set(key, login);
    }
  }

  // Ensure captain is present once without duplicating when casing differs
  if (captainKey && captainLogin && !memberByKey.has(captainKey)) {
    memberByKey.set(captainKey, captainLogin);
  }

  const orderedEntries: Array<{ key: string; login: string }> = [];
  if (captainKey) {
    const canonicalLogin = memberByKey.get(captainKey) || captainLogin!;
    orderedEntries.push({ key: captainKey, login: canonicalLogin });
  }
  for (const [key, login] of memberByKey.entries()) {
    if (captainKey && key === captainKey) continue;
    orderedEntries.push({ key, login });
  }

  const members: SquadMemberEntry[] = orderedEntries.map(({ key, login }) => {
    const profile = profileMap.get(key);
    return {
      login: profile?.login || login,
      avatarUrl: profile?.avatarUrl ?? null,
      displayName: profile?.displayName ?? null,
      isLeader: Boolean(captainKey && key === captainKey),
    };
  });

  const resolvedCaptain = captainKey
    ? members.find((m) => m.isLeader) || null
    : null;

  return {
    captainLogin: resolvedCaptain?.login ?? captainLogin,
    captainAvatarUrl:
      resolvedCaptain?.avatarUrl ??
      (captainKey ? profileMap.get(captainKey)?.avatarUrl ?? null : null),
    members,
  };
}

export function resolveCardLeaderLogin(post: {
  captainLogin?: string | null;
  members?: Array<{ login: string; isLeader?: boolean }>;
  authorId?: number;
  authorLogin?: string;
}): string | null {
  if (post.captainLogin !== undefined) {
    const clean = typeof post.captainLogin === "string" ? post.captainLogin.trim() : "";
    return clean || null;
  }

  const flaggedLeader = post.members?.find((m) => m.isLeader === true)?.login?.trim();
  if (flaggedLeader) return flaggedLeader;

  // For legacy DB-backed squad board posts (authorId > 0), author is the post creator
  if (typeof post.authorId === "number" && post.authorId > 0) {
    const author = post.authorLogin?.trim();
    return author || null;
  }

  return null;
}

export function isSquadMemberLeader(
  member: { login: string; isLeader?: boolean },
  resolvedLeaderLogin: string | null
): boolean {
  if (resolvedLeaderLogin) {
    return normalizeLogin(member.login) === normalizeLogin(resolvedLeaderLogin);
  }
  return false;
}
