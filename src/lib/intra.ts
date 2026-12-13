// Zone 01 intra — GraphQL queries, types, and computation helpers.

// ── Types ─────────────────────────────────────────────────────────────
export interface IntraObject {
  name?: string;
  type?: string;
}

export interface Progress {
  id: number | string;
  userId?: number | string;
  objectId?: number | string;
  groupId?: number | string;
  grade?: number | null;
  path?: string;
  isDone: boolean;
  createdAt: string;
  updatedAt: string;
  object?: IntraObject | null;
}

export interface Group {
  id: number | string;
  objectId?: number | string;
  status: string;
  path?: string;
  createdAt: string;
  object?: IntraObject | null;
}

export interface Result {
  id: number | string;
  objectId?: number | string;
  userId?: number | string;
  grade?: number | null;
  type?: string;
  createdAt: string;
  object?: IntraObject | null;
}

export interface Transaction {
  id: number | string;
  type: string;
  amount: number;
  objectId?: number | string;
  eventId?: number | string;
  path?: string;
  createdAt: string;
  object?: IntraObject | null;
}

export interface Audit {
  id: number | string;
  auditorId: number | string;
  groupId?: number | string;
  grade?: number | null;
  createdAt: string;
  group?: { object?: IntraObject | null } | null;
}

export interface Insight {
  label: string;
  value: string;
  icon: string;
}

export interface Milestone {
  label: string;
  achieved: boolean;
  description: string;
}

export interface ComputedProject {
  name: string;
  path?: string;
  status: string;
  grade?: number;
  isDone: boolean;
  lastActivity: string;
}

// ── Computation helpers ───────────────────────────────────────────────
export function computeProjects(
  progress: Progress[],
  groups: Group[],
  results: Result[]
): ComputedProject[] {
  const projects = new Map<
    string,
    {
      name: string;
      path?: string;
      status: string;
      grade?: number;
      isDone: boolean;
      lastActivity: string;
    }
  >();

  for (const p of progress) {
    const name = p.object?.name || 'Unknown';
    const existing = projects.get(name);
    if (!existing || new Date(p.updatedAt) > new Date(existing.lastActivity)) {
      projects.set(name, {
        name,
        path: p.path,
        status: p.isDone ? 'completed' : 'in_progress',
        grade: p.grade ?? undefined,
        isDone: p.isDone,
        lastActivity: p.updatedAt,
      });
    }
  }

  for (const g of groups) {
    const name = g.object?.name || 'Unknown';
    if (!projects.has(name)) {
      projects.set(name, {
        name,
        path: g.path,
        status:
          g.status === 'validated'
            ? 'completed'
            : g.status === 'locked'
              ? 'locked'
              : 'in_progress',
        isDone: g.status === 'validated',
        lastActivity: g.createdAt,
      });
    }
  }

  for (const r of results) {
    const name = r.object?.name || 'Unknown';
    const passed = (r.grade ?? 0) > 0;
    const existing = projects.get(name);
    if (existing) {
      existing.grade = r.grade ?? undefined;
      if (passed) {
        existing.status = 'completed';
        existing.isDone = true;
      } else {
        existing.status = 'failed';
      }
    } else {
      projects.set(name, {
        name,
        status: passed ? 'completed' : 'failed',
        grade: r.grade ?? undefined,
        isDone: passed,
        lastActivity: r.createdAt,
      });
    }
  }

  return Array.from(projects.values()).sort(
    (a, b) =>
      new Date(b.lastActivity).getTime() - new Date(a.lastActivity).getTime()
  );
}

export function computeInsights(
  transactions: Transaction[],
  audits: Audit[],
  currentUserId: string,
  projects: { isDone: boolean; lastActivity: string }[]
): Insight[] {
  const now = new Date();
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const oneMonthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const xpThisWeek = transactions
    .filter((t) => t.type === 'xp' && new Date(t.createdAt) >= oneWeekAgo)
    .reduce((sum, t) => sum + t.amount, 0);

  const xpThisMonth = transactions
    .filter((t) => t.type === 'xp' && new Date(t.createdAt) >= oneMonthAgo)
    .reduce((sum, t) => sum + t.amount, 0);

  const projectsCompletedThisMonth = projects.filter(
    (p) => p.isDone && new Date(p.lastActivity) >= oneMonthAgo
  ).length;

  const auditsThisWeek = audits.filter(
    (a) =>
      String(a.auditorId) === String(currentUserId) &&
      new Date(a.createdAt) >= oneWeekAgo
  ).length;

  const doneProjects = projects.filter((p) => p.isDone);
  const avgXpPerProject =
    doneProjects.length > 0
      ? Math.round(
          transactions
            .filter((t) => t.type === 'xp')
            .reduce((sum, t) => sum + t.amount, 0) / doneProjects.length
        )
      : 0;

  return [
    { label: 'XP This Week', value: xpThisWeek.toLocaleString(), icon: 'trending-up' },
    { label: 'XP This Month', value: xpThisMonth.toLocaleString(), icon: 'calendar' },
    { label: 'Projects Completed (30d)', value: String(projectsCompletedThisMonth), icon: 'check-circle' },
    { label: 'Audits This Week', value: String(auditsThisWeek), icon: 'shield' },
    { label: 'Avg XP / Project', value: avgXpPerProject.toLocaleString(), icon: 'bar-chart' },
  ];
}

export function computeGamification(
  totalXp: number,
  level: number | null,
  audits: Audit[],
  currentUserId: string
): Milestone[] {
  const milestones: Milestone[] = [];
  const numericLevel = level ?? -1;

  const xpThresholds = [1000, 5000, 10000, 25000, 50000, 100000, 200000, 500000];
  for (const threshold of xpThresholds) {
    milestones.push({
      label: `${threshold.toLocaleString()} XP Club`,
      achieved: totalXp >= threshold,
      description: `Reach ${threshold.toLocaleString()} total XP`,
    });
  }

  const levelThresholds = [1, 5, 10, 15, 20, 25, 30];
  for (const lt of levelThresholds) {
    milestones.push({
      label: `Level ${lt} Reached`,
      achieved: numericLevel >= lt,
      description: `Achieve level ${lt}`,
    });
  }

  const auditsDone = audits.filter(
    (a) => String(a.auditorId) === String(currentUserId)
  ).length;
  const auditThresholds = [10, 50, 100, 250, 500];
  for (const at of auditThresholds) {
    milestones.push({
      label: `${at} Audits Performed`,
      achieved: auditsDone >= at,
      description: `Complete ${at} code audits`,
    });
  }

  return milestones;
}

// ── GraphQL queries organized by responsibility ───────────────────────

// Main cursus event path, as used by all working public-student queries.
export const MAIN_EVENT_PATH = '/oujda/module';

export const CURRENT_USER_QUERY = `
  query CurrentUser {
    user {
      id
      firstName
      lastName
      login
      email
      campus
      avatarUrl
      auditRatio
      totalUp
      totalDown
    }
  }
`;

export const USER_XP_QUERY = `
  query UserXp {
    transaction(
      where: {
        type: { _eq: "xp" }
        path: { _nlike: "%piscine%" }
      }
      order_by: { createdAt: asc }
    ) {
      id
      type
      amount
      objectId
      eventId
      path
      createdAt
      object {
        name
        type
      }
    }
  }
`;

export const USER_PROGRESS_QUERY = `
  query UserProgress {
    progress(order_by: { updatedAt: desc }) {
      id
      userId
      objectId
      groupId
      grade
      path
      isDone
      createdAt
      updatedAt
      object {
        name
        type
      }
    }
  }
`;

export const USER_AUDITS_QUERY = `
  query UserAudits {
    audit(order_by: { createdAt: desc }) {
      id
      auditorId
      groupId
      grade
      createdAt
      group {
        object {
          name
        }
      }
    }
  }
`;

export const USER_RESULTS_QUERY = `
  query UserResults {
    result(order_by: { createdAt: desc }) {
      id
      objectId
      userId
      grade
      type
      createdAt
      object {
        name
        type
      }
    }
  }
`;

export const USER_EVENTS_QUERY = `
  query UserEvents {
    event_user(order_by: { createdAt: desc }, limit: 200) {
      id
      eventId
      userId
      level
      userLogin
      event {
        id
        path
        startAt
        endAt
        object {
          name
          type
        }
      }
    }
  }
`;

export const USER_GROUPS_QUERY = `
  query UserGroups {
    group(order_by: { createdAt: desc }) {
      id
      objectId
      status
      path
      createdAt
      object {
        name
        type
      }
    }
  }
`;

export const ALL_TRANSACTIONS_QUERY = `
  query AllTransactions($offset: Int, $limit: Int) {
    transaction(order_by: { createdAt: desc }, offset: $offset, limit: $limit) {
      id
      type
      amount
      objectId
      eventId
      path
      createdAt
      object {
        name
        type
      }
    }
  }
`;

export const TALENTS_USERS_QUERY = `
  query Talents($offset: Int, $limit: Int, $search: String) {
    event_user(
      where: { userLogin: { _ilike: $search } }
      order_by: [{ level: desc }, { id: asc }]
      offset: $offset
      limit: $limit
    ) {
      id
      userId
      userLogin
      level
      publicUser {
        id
        firstName
        lastName
        campus
        avatarUrl
      }
      event {
        id
        path
        object {
          name
          type
        }
      }
    }
  }
`;

export const PUBLIC_USER_QUERY = `
  query PublicUser($login: String!) {
    event_user(
      where: { event: { path: { _eq: "${MAIN_EVENT_PATH}" } }, userLogin: { _eq: $login } }
      limit: 1
    ) {
      id
      userLogin
      userName
      level
      userAuditRatio
      createdAt
      publicUser {
        id
        firstName
        lastName
        campus
        avatarUrl
      }
    }
  }
`;

export const LEADERBOARD_XP_QUERY = `
  query LeaderboardXp {
    xp_view(where: { event: { path: { _eq: "${MAIN_EVENT_PATH}" } } }) {
      userId
      amount
    }
  }
`;

export const XP_BY_USER_QUERY = `
  query UserXpByUser($userId: Int!) {
    xp_view(
      where: { event: { path: { _eq: "${MAIN_EVENT_PATH}" } }, userId: { _eq: $userId } }
    ) {
      amount
    }
  }
`;