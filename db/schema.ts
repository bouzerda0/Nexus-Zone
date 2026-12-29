import { sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  varchar,
  text,
  timestamp,
  serial,
  integer,
  index,
  uniqueIndex,
  decimal,
  boolean,
  jsonb,
  real,
  primaryKey,
  bigserial,
  date,
} from "drizzle-orm/pg-core";

// ─── Enums ───────────────────────────────────────────────────────────

export const roleEnum = pgEnum("role", ["user", "admin"]);
export const transitDirectionEnum = pgEnum("transit_direction", ["aller", "retour"]);
export const vehicleTypeEnum = pgEnum("vehicle_type", ["car", "moto"]);
export const transitStatusEnum = pgEnum("transit_status", ["open", "full", "completed", "cancelled"]);
export const habitatPostStatusEnum = pgEnum("habitat_post_status", ["open", "filled", "closed"]);
export const habitatRequestStatusEnum = pgEnum("habitat_request_status", ["pending", "accepted", "rejected"]);
export const forumTypeEnum = pgEnum("forum_type", ["Post", "poll", "discussion"]);
export const forumPostTypeEnum = pgEnum("forum_post_type", ["DEFAULT", "EVENT"]);
export const matchTypeEnum = pgEnum("match_type", ["football", "basketball"]);
export const matchDayEnum = pgEnum("match_day", ["FRIDAY", "SATURDAY"]);
export const matchStatusEnum = pgEnum("match_status", ["scheduled", "cancelled"]);
export const teamEnum = pgEnum("team", ["A", "B"]);
export const eatsStatusEnum = pgEnum("eats_status", ["OPEN", "LOCKED", "ARRIVED", "COMPLETED"]);
export const habitatListingStatusEnum = pgEnum("habitat_listing_status", ["AVAILABLE", "FILLED"]);
export const sleepScheduleEnum = pgEnum("sleep_schedule", ["EARLY_BIRD", "NIGHT_OWL", "FLEXIBLE"]);
export const noiseLevelEnum = pgEnum("noise_level", ["QUIET", "MODERATE", "LOUD"]);
export const notificationTypeEnum = pgEnum("notification_type", ["POLL", "EVENT", "TRANSIT", "EAT", "MATCH"]);
export const squadPostStatusEnum = pgEnum("squad_post_status", ["open", "closed"]);
export const squadRequestStatusEnum = pgEnum("squad_request_status", ["pending", "accepted", "rejected"]);

// ─── Users (Auth) ────────────────────────────────────────────────────

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  intraId: integer("intra_id").notNull().unique(),
  login: varchar("login", { length: 255 }).notNull().unique(),
  email: varchar("email", { length: 320 }),
  avatarUrl: text("avatar_url"),
  role: roleEnum("role").default("user").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
  lastSignInAt: timestamp("last_sign_in_at").defaultNow().notNull(),
  bio: text("bio"),
  githubUrl: varchar("github_url", { length: 255 }),
  linkedinUrl: varchar("linkedin_url", { length: 255 }),
  discordUsername: varchar("discord_username", { length: 255 }),
  portfolioUrl: varchar("portfolio_url", { length: 255 }),
  skills: text("skills"),
  totalXp: integer("total_xp").default(0),
  level: decimal("level", { precision: 5, scale: 2 }).default("0"),
  cohort: varchar("cohort", { length: 50 }),
  skillsData: jsonb("skills_data"),
  projectsData: jsonb("projects_data"),
  intraJwtSealed: text("intra_jwt_sealed"),
  intraJwtStale: boolean("intra_jwt_stale").default(false).notNull(),
  lastAuditSyncAt: timestamp("last_audit_sync_at"),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ─── Profiles ────────────────────────────────────────────────────────

export const profiles = pgTable("profiles", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().unique(),
  bio: text("bio"),
  phone: varchar("phone", { length: 20 }),
  location: varchar("location", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type Profile = typeof profiles.$inferSelect;

// ─── Module 1: Nexus Transit ────────────────────────────────────────

export const transitPosts = pgTable("transit_posts", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  direction: transitDirectionEnum("direction").notNull(),
  fromLocation: varchar("fromLocation", { length: 255 }).notNull(),
  toLocation: varchar("toLocation", { length: 255 }).notNull(),
  departureTime: timestamp("departureTime").notNull(),
  meetingPoint: varchar("meetingPoint", { length: 255 }).notNull(),
  notes: text("notes"),
  vehicleType: vehicleTypeEnum("vehicleType").default("car").notNull(),
  seats: integer("seats").notNull().default(4),
  status: transitStatusEnum("status").default("open").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type TransitPost = typeof transitPosts.$inferSelect;

export const transitBookings = pgTable(
  "transit_bookings",
  {
    id: serial("id").primaryKey(),
    postId: integer("postId").notNull(),
    userId: integer("userId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("transit_booking_unique").on(table.postId, table.userId),
  ]
);

export type TransitBooking = typeof transitBookings.$inferSelect;

// ─── Module 2: Nexus Habitat ────────────────────────────────────────

export const habitatPosts = pgTable("habitat_posts", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description").notNull(),
  address: varchar("address", { length: 500 }).notNull(),
  rentPerPerson: integer("rentPerPerson").notNull(),
  spotsAvailable: integer("spotsAvailable").notNull(),
  tags: text("tags").notNull(), // JSON stringified array
  rules: text("rules").notNull(),
  status: habitatPostStatusEnum("status").default("open").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type HabitatPost = typeof habitatPosts.$inferSelect;

export const habitatRequests = pgTable(
  "habitat_requests",
  {
    id: serial("id").primaryKey(),
    postId: integer("postId").notNull(),
    userId: integer("userId").notNull(),
    message: text("message"),
    status: habitatRequestStatusEnum("status").default("pending").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("habitat_request_unique").on(table.postId, table.userId),
  ]
);

export type HabitatRequest = typeof habitatRequests.$inferSelect;

// ─── Module 4: Nexus Forum ──────────────────────────────────────────

export const forumPosts = pgTable("forum_posts", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content").notNull(),
  type: forumTypeEnum("type").notNull(),
  imageUrl: text("imageUrl"),
  postType: forumPostTypeEnum("postType").default("DEFAULT").notNull(),
  eventDate: timestamp("eventDate"),
  eventLocation: varchar("eventLocation", { length: 255 }),
  originalLink: varchar("originalLink", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type ForumPost = typeof forumPosts.$inferSelect;

export const forumComments = pgTable("forum_comments", {
  id: serial("id").primaryKey(),
  postId: integer("postId").notNull(),
  userId: integer("userId").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ForumComment = typeof forumComments.$inferSelect;

export const forumPolls = pgTable("forum_polls", {
  id: serial("id").primaryKey(),
  postId: integer("postId").notNull().unique(),
  question: varchar("question", { length: 500 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ForumPoll = typeof forumPolls.$inferSelect;

export const forumPollOptions = pgTable("forum_poll_options", {
  id: serial("id").primaryKey(),
  pollId: integer("pollId").notNull(),
  optionText: varchar("optionText", { length: 255 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ForumPollOption = typeof forumPollOptions.$inferSelect;

export const forumPollVotes = pgTable(
  "forum_poll_votes",
  {
    id: serial("id").primaryKey(),
    pollId: integer("pollId").notNull(),
    optionId: integer("optionId").notNull(),
    userId: integer("userId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("forum_poll_vote_unique").on(table.pollId, table.userId),
  ]
);

export type ForumPollVote = typeof forumPollVotes.$inferSelect;

// ─── Module 5: Nexus Spirit & Arena ─────────────────────────────────

export const prayerTimesCache = pgTable("prayer_times_cache", {
  id: serial("id").primaryKey(),
  date: varchar("date", { length: 10 }).notNull().unique(),
  fajr: varchar("fajr", { length: 10 }).notNull(),
  dhuhr: varchar("dhuhr", { length: 10 }).notNull(),
  asr: varchar("asr", { length: 10 }).notNull(),
  maghrib: varchar("maghrib", { length: 10 }).notNull(),
  isha: varchar("isha", { length: 10 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PrayerTimesCache = typeof prayerTimesCache.$inferSelect;

export const arenaMatches = pgTable('arena_matches', {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  matchType: matchTypeEnum("matchType").notNull(),
  teamA: varchar("teamA", { length: 255 }),
  teamB: varchar("teamB", { length: 255 }),
  location: varchar("location", { length: 255 }).notNull(),
  matchDay: matchDayEnum("matchDay").notNull(),
  matchTime: varchar("matchTime", { length: 50 }).notNull().default("18:00"),
  maxPlayers: integer("maxPlayers").notNull().default(10),
  notes: text("notes"),
  status: matchStatusEnum("status").default("scheduled").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type ArenaMatch = typeof arenaMatches.$inferSelect;

export const arenaMatchPlayers = pgTable(
  "arena_match_players",
  {
    id: serial("id").primaryKey(),
    matchId: integer("matchId").notNull(),
    userId: integer("userId").notNull(),
    team: teamEnum("team").default("A").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("arena_match_player_unique").on(table.matchId, table.userId),
  ]
);

export type ArenaMatchPlayer = typeof arenaMatchPlayers.$inferSelect;

// ─── Module 6: Nexus Eats ───────────────────────────────────────────

export const eatsOrderSessions = pgTable("eats_order_sessions", {
  id: serial("id").primaryKey(),
  hostId: integer("hostId").notNull(),
  restaurantName: varchar("restaurantName", { length: 255 }).notNull(),
  menuUrl: text("menuUrl"),
  deliveryFee: integer("deliveryFee").notNull().default(0),
  status: eatsStatusEnum("status").default("OPEN").notNull(),
  closesAt: timestamp("closesAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type EatsOrderSession = typeof eatsOrderSessions.$inferSelect;
export type InsertEatsOrderSession = typeof eatsOrderSessions.$inferInsert;

export const eatsOrderItems = pgTable("eats_order_items", {
  id: serial("id").primaryKey(),
  sessionId: integer("sessionId").notNull(),
  userId: integer("userId").notNull(),
  itemName: varchar("itemName", { length: 255 }).notNull(),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type EatsOrderItem = typeof eatsOrderItems.$inferSelect;
export type InsertEatsOrderItem = typeof eatsOrderItems.$inferInsert;

// ─── Module 2b: Nexus Habitat (Listings, Bookings & Profiles) ──────

export const habitatListings = pgTable("habitat_listings", {
  id: serial("id").primaryKey(),
  hostId: integer("hostId").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description").notNull(),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  location: varchar("location", { length: 255 }).notNull(),
  amenities: text("amenities"),
  rules: text("rules"),
  totalSpots: integer("totalSpots").notNull().default(1),
  availableSpots: integer("availableSpots").notNull().default(1),
  filledAt: timestamp("filledAt"),
  status: habitatListingStatusEnum("status").default("AVAILABLE").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type HabitatListing = typeof habitatListings.$inferSelect;

export const habitatBookings = pgTable(
  "habitat_bookings",
  {
    id: serial("id").primaryKey(),
    listingId: integer("listingId").notNull(),
    userId: integer("userId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("habitat_booking_unique").on(table.listingId, table.userId),
  ]
);

export type HabitatBooking = typeof habitatBookings.$inferSelect;

export const habitatProfiles = pgTable("habitat_profiles", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().unique(),
  bio: text("bio"),
  maxBudget: decimal("maxBudget", { precision: 10, scale: 2 }).notNull(),
  isSmoker: boolean("isSmoker").default(false).notNull(),
  sleepSchedule: sleepScheduleEnum("sleepSchedule").default("FLEXIBLE").notNull(),
  noiseLevel: noiseLevelEnum("noiseLevel").default("MODERATE").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type HabitatProfile = typeof habitatProfiles.$inferSelect;

// ─── Notifications ───────────────────────────────────────────────────

export interface AuditMemberDetail {
  login: string;
  avatarUrl: string | null;
  accepted?: boolean;
  isLeader?: boolean;
}

export interface AuditNotificationMetadata {
  auditId: number;
  projectName: string;
  projectType: string | null;
  groupId?: number | null;
  groupPath: string | null;
  groupCreatedAt?: string | null;
  captainLogin: string;
  captainAvatar: string | null;
  members: string[];
  memberDetails?: AuditMemberDetail[];
  auditCode: string | null;
  createdAt?: string | null;
  endAt: string | null;
  grade?: number | null;
}

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: integer("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    login: varchar("login", { length: 255 }),
    senderId: integer("senderId").references(() => users.id, {
      onDelete: "set null",
    }),
    type: varchar("type", { length: 64 }).notNull(),
    title: varchar("title", { length: 255 }).default("Notification").notNull(),
    message: text("message").default("").notNull(),
    link: varchar("link", { length: 512 }),
    externalId: varchar("external_id", { length: 255 }),
    metadata: jsonb("metadata")
      .$type<AuditNotificationMetadata | Record<string, unknown> | null>()
      .default(sql`'{}'::jsonb`),
    postId: integer("postId").references(() => squadPosts.id, {
      onDelete: "cascade",
    }),
    isRead: boolean("isRead").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    index("notifications_user_id_idx").on(table.userId),
    index("notifications_login_idx").on(table.login),
    uniqueIndex("notifications_user_external_id_unique")
      .on(table.userId, table.externalId)
      .where(sql`${table.externalId} IS NOT NULL`),
  ]
);

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  endpoint: varchar("endpoint", { length: 512 }).notNull().unique(),
  p256dh: varchar("p256dh", { length: 255 }).notNull(),
  auth: varchar("auth", { length: 255 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type InsertPushSubscription = typeof pushSubscriptions.$inferInsert;

// ─── Module 7: Nexus Squads ──────────────────────────────────────────

export const squadPosts = pgTable("squad_posts", {
  id: serial("id").primaryKey(),
  authorId: integer("authorId").notNull().references(() => users.id),
  projectId: varchar("projectId", { length: 255 }).notNull(),
  projectName: varchar("projectName", { length: 255 }).notNull(),
  description: text("description"),
  currentMembers: integer("currentMembers").default(1).notNull(),
  maxMembers: integer("maxMembers").notNull(),
  status: squadPostStatusEnum("status").default("open").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type SquadPost = typeof squadPosts.$inferSelect;
export type InsertSquadPost = typeof squadPosts.$inferInsert;

export const squadRequests = pgTable(
  "squad_requests",
  {
    id: serial("id").primaryKey(),
    postId: integer("postId").notNull().references(() => squadPosts.id, { onDelete: "cascade" }),
    applicantId: integer("applicantId").notNull().references(() => users.id),
    status: squadRequestStatusEnum("status").default("pending").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("squad_request_unique").on(table.postId, table.applicantId),
  ]
);

export type SquadRequest = typeof squadRequests.$inferSelect;
export type InsertSquadRequest = typeof squadRequests.$inferInsert;

// ─── Module 9: Piscine IDE Workspaces & Execution History ────────────

export const piscineWorkspaces = pgTable(
  "piscine_workspaces",
  {
    id: serial("id").primaryKey(),
    userKey: varchar("user_key", { length: 128 }).notNull(),
    trackKey: varchar("track_key", { length: 32 }).notNull(),
    exerciseSlug: varchar("exercise_slug", { length: 128 }).notNull(),
    objectId: integer("object_id"),
    files: jsonb("files").$type<Record<string, string>>().notNull(),
    activeFile: varchar("active_file", { length: 160 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("piscine_workspace_user_track_ex_idx").on(
      table.userKey,
      table.trackKey,
      table.exerciseSlug
    ),
  ]
);

export type PiscineWorkspaceRecord = typeof piscineWorkspaces.$inferSelect;
export type InsertPiscineWorkspaceRecord = typeof piscineWorkspaces.$inferInsert;

export const piscineExecutionHistory = pgTable("piscine_execution_history", {
  id: serial("id").primaryKey(),
  userKey: varchar("user_key", { length: 128 }).notNull(),
  trackKey: varchar("track_key", { length: 32 }).notNull(),
  exerciseSlug: varchar("exercise_slug", { length: 128 }).notNull(),
  scope: varchar("scope", { length: 24 }).notNull().default("exercise"),
  jobId: varchar("job_id", { length: 128 }).notNull(),
  mode: varchar("mode", { length: 16 }).notNull(),
  status: varchar("status", { length: 32 }).notNull(),
  passedCount: integer("passed_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  totalCount: integer("total_count").notNull().default(0),
  durationMs: integer("duration_ms"),
  errorSummary: text("error_summary"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type PiscineExecutionHistoryRecord = typeof piscineExecutionHistory.$inferSelect;
export type InsertPiscineExecutionHistoryRecord = typeof piscineExecutionHistory.$inferInsert;

// ─── Module 10: Discord Announcements Feed ────────────────────────────

export interface AnnouncementAttachment {
  url: string;
  filename: string;
  contentType: string | null;
}

export interface AnnouncementEmbed {
  title: string | null;
  description: string | null;
  url: string | null;
  imageUrl: string | null;
}

export const announcements = pgTable(
  "announcements",
  {
    id: serial("id").primaryKey(),
    discordMessageId: varchar("discord_message_id", { length: 64 })
      .notNull()
      .unique(),
    authorName: varchar("author_name", { length: 255 }).notNull(),
    authorAvatar: text("author_avatar"),
    content: text("content").default("").notNull(),
    attachments: jsonb("attachments")
      .$type<AnnouncementAttachment[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    embeds: jsonb("embeds")
      .$type<AnnouncementEmbed[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    publishedAt: timestamp("published_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("announcements_published_at_idx").on(table.publishedAt),
  ]
);

export type AnnouncementRecord = typeof announcements.$inferSelect;
export type InsertAnnouncementRecord = typeof announcements.$inferInsert;

export const announcementsMeta = pgTable("announcements_meta", {
  id: integer("id").primaryKey().default(1),
  lastSyncedAt: timestamp("last_synced_at").defaultNow().notNull(),
});

// ─── System Configuration (key-value store) ─────────────────────────

export const systemConfig = pgTable("system_config", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export type SystemConfigRecord = typeof systemConfig.$inferSelect;
export type InsertSystemConfigRecord = typeof systemConfig.$inferInsert;

export interface CardCustomLink {
  label: string;
  url: string;
}

export const userCardProfiles = pgTable("user_card_profiles", {
  userLogin: varchar("user_login", { length: 128 }).primaryKey(),
  headline: varchar("headline", { length: 60 }),
  bio: varchar("bio", { length: 160 }),
  githubUrl: varchar("github_url", { length: 255 }),
  linkedinUrl: varchar("linkedin_url", { length: 255 }),
  portfolioUrl: varchar("portfolio_url", { length: 255 }),
  customLinks: jsonb("custom_links")
    .$type<CardCustomLink[]>()
    .default(sql`'[]'::jsonb`)
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UserCardProfileRecord = typeof userCardProfiles.$inferSelect;
export type InsertUserCardProfileRecord = typeof userCardProfiles.$inferInsert;

// ─── Module 11: Projects Subject Cache ────────────────────────────────

export const projectSubjectsCache = pgTable("project_subjects_cache", {
  slug: text("slug").primaryKey(),
  sourceUrl: text("source_url").notNull(),
  content: text("content").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ProjectSubjectCacheRecord = typeof projectSubjectsCache.$inferSelect;
export type InsertProjectSubjectCacheRecord = typeof projectSubjectsCache.$inferInsert;

// ─── Module 12: Piscine Verified Outcomes Cache (No JWTs Stored) ──────

export const piscineOutcomes = pgTable(
  "piscine_outcomes",
  {
    userLogin: text("user_login").notNull(),
    piscineKey: text("piscine_key").notNull(),
    eventId: integer("event_id"),
    level: real("level"),
    status: text("status").notNull(),
    source: text("source").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userLogin, table.piscineKey] })]
);

export type PiscineOutcomeRecord = typeof piscineOutcomes.$inferSelect;
export type InsertPiscineOutcomeRecord = typeof piscineOutcomes.$inferInsert;

// ─── Module 13: Piscine Edition Snapshots (No JWTs Stored) ────────────

export const piscineSnapshots = pgTable(
  "piscine_snapshots",
  {
    eventId: integer("event_id").notNull(),
    phase: text("phase").notNull(),
    userLogin: text("user_login").notNull(),
    moduleLevel: integer("module_level"),
    piscineLevel: integer("piscine_level"),
    capturedAt: timestamp("captured_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.phase, table.userLogin] }),
    index("piscine_snapshots_event_phase_idx").on(table.eventId, table.phase),
  ]
);

export type PiscineSnapshotRecord = typeof piscineSnapshots.$inferSelect;
export type InsertPiscineSnapshotRecord = typeof piscineSnapshots.$inferInsert;

export const piscineSnapshotState = pgTable("piscine_snapshot_state", {
  eventId: integer("event_id").primaryKey(),
  startCapturedAt: timestamp("start_captured_at", { withTimezone: true }),
  finalUpdatedAt: timestamp("final_updated_at", { withTimezone: true }),
  isLocked: boolean("is_locked").default(false).notNull(),
});

export type PiscineSnapshotStateRecord = typeof piscineSnapshotState.$inferSelect;
export type InsertPiscineSnapshotStateRecord = typeof piscineSnapshotState.$inferInsert;

export const userProjectOutcomes = pgTable(
  "user_project_outcomes",
  {
    userLogin: text("user_login").notNull(),
    userId: integer("user_id").notNull(),
    path: text("path").notNull(),
    objectName: text("object_name").notNull(),
    grade: real("grade"),
    isDone: boolean("is_done").default(false).notNull(),
    outcome: text("outcome").notNull(),
    source: text("source").notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userLogin, table.path] }),
    index("user_project_outcomes_object_name_idx").on(table.objectName),
  ]
);

export type UserProjectOutcomeRecord = typeof userProjectOutcomes.$inferSelect;
export type InsertUserProjectOutcomeRecord = typeof userProjectOutcomes.$inferInsert;

export const groupAuditCache = pgTable(
  "group_audit_cache",
  {
    auditId: integer("audit_id").primaryKey(),
    groupId: integer("group_id").notNull(),
    path: text("path").notNull(),
    auditorLogin: text("auditor_login").notNull(),
    grade: real("grade"),
    endAt: timestamp("end_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("group_audit_cache_group_id_idx").on(table.groupId)]
);

export type GroupAuditCacheRecord = typeof groupAuditCache.$inferSelect;
export type InsertGroupAuditCacheRecord = typeof groupAuditCache.$inferInsert;

// ─── Module 14: Admin Command Center (analytics, audit, operations) ───

export const pageViews = pgTable(
  "page_views",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    visitorHash: varchar("visitor_hash", { length: 32 }).notNull(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    path: varchar("path", { length: 160 }).notNull(),
    module: varchar("module", { length: 32 }).notNull(),
    referrer: varchar("referrer", { length: 120 }),
    device: varchar("device", { length: 16 }).notNull(),
    browser: varchar("browser", { length: 24 }).notNull(),
    os: varchar("os", { length: 24 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("page_views_created_at_idx").on(table.createdAt),
    index("page_views_user_created_idx").on(table.userId, table.createdAt),
  ]
);

/** Daily totals kept after raw page views are pruned; module "all" is the site total. */
export const analyticsDaily = pgTable(
  "analytics_daily",
  {
    day: date("day").notNull(),
    module: varchar("module", { length: 32 }).notNull(),
    views: integer("views").notNull(),
    visitors: integer("visitors").notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.module] })]
);

export const userActivity = pgTable("user_activity", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  loginCount: integer("login_count").default(0).notNull(),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
});

export const loginEvents = pgTable(
  "login_events",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    method: varchar("method", { length: 16 }).notNull(),
    device: varchar("device", { length: 16 }).notNull(),
    browser: varchar("browser", { length: 24 }).notNull(),
    os: varchar("os", { length: 24 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("login_events_created_at_idx").on(table.createdAt),
    index("login_events_user_created_idx").on(table.userId, table.createdAt),
  ]
);

/** Append-only: the migration installs a trigger rejecting UPDATE and DELETE. */
export const adminAuditLogs = pgTable(
  "admin_audit_logs",
  {
    id: serial("id").primaryKey(),
    actorEmail: varchar("actor_email", { length: 320 }).notNull(),
    action: varchar("action", { length: 64 }).notNull(),
    targetType: varchar("target_type", { length: 64 }).notNull(),
    targetId: varchar("target_id", { length: 255 }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default(sql`'{}'::jsonb`).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("admin_audit_logs_created_at_idx").on(table.createdAt)]
);

export const announcementSyncRuns = pgTable(
  "announcement_sync_runs",
  {
    id: serial("id").primaryKey(),
    trigger: varchar("trigger", { length: 16 }).notNull(),
    ok: boolean("ok").notNull(),
    durationMs: integer("duration_ms").notNull(),
    fetched: integer("fetched").default(0).notNull(),
    inserted: integer("inserted").default(0).notNull(),
    updated: integer("updated").default(0).notNull(),
    removed: integer("removed").default(0).notNull(),
    retryAfterMs: integer("retry_after_ms"),
    message: text("message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("announcement_sync_runs_created_at_idx").on(table.createdAt)]
);

/** Hiding survives re-syncs, unlike deleting the announcement row. */
export const hiddenAnnouncements = pgTable("hidden_announcements", {
  discordMessageId: varchar("discord_message_id", { length: 64 }).primaryKey(),
  hiddenAt: timestamp("hidden_at", { withTimezone: true }).defaultNow().notNull(),
});

export const errorLogs = pgTable(
  "error_logs",
  {
    id: serial("id").primaryKey(),
    source: varchar("source", { length: 120 }).notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("error_logs_created_at_idx").on(table.createdAt)]
);
