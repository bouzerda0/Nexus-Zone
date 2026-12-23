import type {
  PiscineResolutionMethod,
  PiscineSnapshotState,
  PiscineStatusCounts,
  PiscineStatusResolution,
} from "@/lib/piscine-status";

export type PiscineTechKey =
  | "go"
  | "javascript"
  | "rust"
  | "java"
  | "python"
  | "c"
  | "ai"
  | "ux"
  | string;

export interface SchemaCapabilityReport {
  accessibleEntities: string[];
  restrictedEntities: Array<{ entity: string; reason: string }>;
  peerTransactionsAccessible: boolean;
  peerProgressAccessible: boolean;
  peerResultsAccessible: boolean;
  programHierarchyAccessible: boolean;
  availabilityAccessible: boolean;
  registrationAccessible: boolean;
  pathArchiveAccessible: boolean;
  peerLevelsAccessible?: boolean;
  cachedOutcomesCount?: number;
  crossUserViews?: string[];
  selfOnlyViews?: string[];
}

export interface PiscineSubEvent {
  id: number;
  path: string;
  createdAt: string | null;
  endAt: string | null;
  parentId: number | null;
  objectId: number | null;
  name: string;
  type: string;
  attrs: Record<string, any> | null;
}

export interface PiscineSession {
  eventId: number;
  slug: string;
  name: string;
  techKey: PiscineTechKey;
  techLabel: string;
  path: string;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  durationLabel: string | null;
  durationDays: number | null;
  participantCount: number;
  cohorts: string[];
  objectId: number | null;
  objectType: string | null;
  attrs: Record<string, any> | null;
  registrationStart: string | null;
  registrationEnd: string | null;
  subEvents: PiscineSubEvent[];
  status: "active" | "completed" | "upcoming" | "unknown";
  currentUserEnrolled: boolean;
  currentUserLevel: number | null;
}

export interface PiscineCatalogItem {
  slug: string;
  name: string;
  techKey: PiscineTechKey;
  techLabel: string;
  description: string | null;
  sessions: PiscineSession[];
  latestSession: PiscineSession;
  totalParticipantsAllSessions: number;
  allCohorts: string[];
}

export interface PiscineProgramNode {
  id: number;
  key: string;
  name: string;
  type: string;
  index: number;
  path: string | null;
  description: string | null;
  attrs: Record<string, any> | null;
  relationAttrs?: Record<string, any> | null;
  validationHint: string | null;
  availabilityFrom: string | null;
  availabilityTo: string | null;
  xpAmount: number | null;
  // User progress (authenticated student only, or null if not attempted / restricted)
  userStatus: "validated" | "failed" | "in_progress" | "not_attempted" | "unknown";
  userGrade: number | null;
  userAttempts: number;
  userLastActivity: string | null;
  children: PiscineProgramNode[];
}

export interface PiscineParticipantRow {
  login: string;
  userId: number | null;
  userName: string;
  firstName: string;
  lastName: string;
  fullName: string;
  avatarUrl: string | null;
  level: number | null;
  hasLevel: boolean;
  moduleLevel?: number | null;
  startModuleLevel?: number | null;
  moduleDelta?: number | null;
  moduleEventId?: number | null;
  retakeEventId?: number | null;
  auditRatio: number;
  joinedAt: string | null;
  cohort: string | null;
  // Session-scoped metrics (from event transactions/progress/results when permitted)
  sessionXp: number | null;
  validatedExercises: number | null;
  completedProjects: number | null;
  totalValidatedItems: number | null;
  completionPercent: number | null;
  lastActivity: string | null;
  rank: number;
  isCurrentUser: boolean;
  xpDataRestricted: boolean;
  progressDataRestricted: boolean;
  piscineStatus: PiscineStatusResolution;
}

export interface PiscineSessionDetails {
  session: PiscineSession;
  programRoots: PiscineProgramNode[];
  programFlatCount: number;
  programTypeCounts: Record<string, number>;
  participants: PiscineParticipantRow[];
  userPersonalStats: {
    enrolled: boolean;
    sessionXp: number;
    level: number;
    auditRatio: number;
    validatedExercises: number;
    completedProjects: number;
    failedAttempts: number;
    totalAttempts: number;
    completionPercent: number | null;
    xpTimeline: Array<{
      id: number;
      amount: number;
      createdAt: string;
      path: string;
      name: string;
    }>;
  } | null;
  capabilities: SchemaCapabilityReport;
  snapshotState?: PiscineSnapshotState | null;
  dataSourceLabel?: "Locked snapshot" | "Module Δ snapshot" | "Auto-gap" | "Baseline" | "Live";
  primaryMethod?: PiscineResolutionMethod;
  hasModuleDelta?: boolean;
  hasSignificantOverlap?: boolean;
}

export interface PiscineProgramData {
  slug: string;
  objectId: number | null;
  programRoots: PiscineProgramNode[];
  programFlatCount: number;
  programTypeCounts: Record<string, number>;
  accessibleEntities: string[];
  restrictedEntities: Array<{ entity: string; reason: string }>;
}

export interface PiscineObjectMetadata {
  description: string | null;
  instructions: string | null;
  subjectUrl: string | null;
  requirements: string[];
  constraints: string[];
  allowedFunctions: string[];
  expectedFiles: string[];
  technicalSpecs: Array<{ label: string; value: string }>;
  extraAttributes: Array<{ key: string; value: string }>;
}

export interface PiscineObjectParentRef {
  id: number;
  name: string;
  type: string;
  attrs?: Record<string, any> | null;
}

export interface PiscineObjectAttempt {
  id: number;
  source: "progress" | "result";
  grade: number | null;
  isDone: boolean;
  path: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PiscineObjectDetail {
  object: {
    id: number;
    name: string;
    type: string;
    attrs: Record<string, any> | null;
  };
  metadata: PiscineObjectMetadata;
  parents: PiscineObjectParentRef[];
  children: PiscineProgramNode[];
  siblings: PiscineProgramNode[];
  availability: { from: string | null; to: string | null } | null;
  userProgress: {
    status: "validated" | "failed" | "in_progress" | "not_attempted" | "unknown";
    bestGrade: number | null;
    attemptsCount: number;
    xpEarned: number;
    lastActivity: string | null;
    history: PiscineObjectAttempt[];
  };
  accessibleEntities: string[];
  restrictedEntities: Array<{ entity: string; reason: string }>;
}

export interface PiscineDiscoveryResult {
  catalog: PiscineCatalogItem[];
  allSessions: PiscineSession[];
  regularCursusCount: number;
  capabilities: SchemaCapabilityReport;
  moduleEventId?: number;
  moduleLevelsByLogin?: Record<string, number>;
  moduleMemberLogins?: string[];
  enrollmentsByEventId?: Record<number, string[]>;
  editionStatusCounts?: Record<number, PiscineStatusCounts & { retakes: number }>;
  snapshotStatesByEventId?: Record<number, PiscineSnapshotState>;
}
