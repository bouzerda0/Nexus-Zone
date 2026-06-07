import {
  mysqlTable,
  mysqlEnum,

  varchar,
  text,
  longtext,
  timestamp,
  bigint,
  int,
  uniqueIndex,
  decimal,
  boolean,
} from "drizzle-orm/mysql-core";

// ─── Users (Auth) ────────────────────────────────────────────────────

export const users = mysqlTable("users", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  intraId: int("intraId").notNull().unique(),
  login: varchar("login", { length: 255 }).notNull().unique(),
  email: varchar("email", { length: 320 }),
  avatarUrl: text("avatarUrl"),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().$onUpdate(() => new Date()),
  lastSignInAt: timestamp("lastSignInAt").defaultNow().notNull(),
  bio: text("bio"),
  githubUrl: varchar("githubUrl", { length: 255 }),
  linkedinUrl: varchar("linkedinUrl", { length: 255 }),
  discordUsername: varchar("discordUsername", { length: 255 }),
  portfolioUrl: varchar("portfolioUrl", { length: 255 }),
  skills: text("skills"),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ─── Profiles ────────────────────────────────────────────────────────

export const profiles = mysqlTable("profiles", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull().unique(),
  bio: text("bio"),
  phone: varchar("phone", { length: 20 }),
  location: varchar("location", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type Profile = typeof profiles.$inferSelect;

// ─── Module 1: Nexus Transit ────────────────────────────────────────

export const transitPosts = mysqlTable("transit_posts", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  direction: mysqlEnum("direction", ["aller", "retour"]).notNull(),
  fromLocation: varchar("fromLocation", { length: 255 }).notNull(),
  toLocation: varchar("toLocation", { length: 255 }).notNull(),
  departureTime: timestamp("departureTime").notNull(),
  meetingPoint: varchar("meetingPoint", { length: 255 }).notNull(),
  notes: text("notes"),
  vehicleType: mysqlEnum("vehicleType", ["car", "moto"]).default("car").notNull(),
  seats: int("seats").notNull().default(4),
  status: mysqlEnum("status", ["open", "full", "completed", "cancelled"]).default("open").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type TransitPost = typeof transitPosts.$inferSelect;

export const transitBookings = mysqlTable(
  "transit_bookings",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    postId: bigint("postId", { mode: "number", unsigned: true }).notNull(),
    userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("transit_booking_unique").on(table.postId, table.userId),
  ]
);

export type TransitBooking = typeof transitBookings.$inferSelect;

// ─── Module 2: Nexus Habitat ────────────────────────────────────────

export const habitatPosts = mysqlTable("habitat_posts", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description").notNull(),
  address: varchar("address", { length: 500 }).notNull(),
  rentPerPerson: int("rentPerPerson").notNull(),
  spotsAvailable: int("spotsAvailable").notNull(),
  tags: text("tags").notNull(), // JSON stringified array
  rules: text("rules").notNull(),
  status: mysqlEnum("status", ["open", "filled", "closed"]).default("open").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type HabitatPost = typeof habitatPosts.$inferSelect;

export const habitatRequests = mysqlTable(
  "habitat_requests",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    postId: bigint("postId", { mode: "number", unsigned: true }).notNull(),
    userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
    message: text("message"),
    status: mysqlEnum("status", ["pending", "accepted", "rejected"]).default("pending").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("habitat_request_unique").on(table.postId, table.userId),
  ]
);

export type HabitatRequest = typeof habitatRequests.$inferSelect;

// ─── Module 4: Nexus Forum ──────────────────────────────────────────

export const forumPosts = mysqlTable("forum_posts", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content").notNull(),
  type: mysqlEnum("type", ["Post", "poll", "discussion"]).notNull(),
  imageUrl: longtext("imageUrl"),
  postType: mysqlEnum("postType", ["DEFAULT", "EVENT"]).default("DEFAULT").notNull(),
  eventDate: timestamp("eventDate"),
  eventLocation: varchar("eventLocation", { length: 255 }),
  originalLink: varchar("originalLink", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type ForumPost = typeof forumPosts.$inferSelect;

export const forumComments = mysqlTable("forum_comments", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  postId: bigint("postId", { mode: "number", unsigned: true }).notNull(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ForumComment = typeof forumComments.$inferSelect;

export const forumPolls = mysqlTable("forum_polls", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  postId: bigint("postId", { mode: "number", unsigned: true }).notNull().unique(),
  question: varchar("question", { length: 500 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ForumPoll = typeof forumPolls.$inferSelect;

export const forumPollOptions = mysqlTable("forum_poll_options", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  pollId: bigint("pollId", { mode: "number", unsigned: true }).notNull(),
  optionText: varchar("optionText", { length: 255 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ForumPollOption = typeof forumPollOptions.$inferSelect;

export const forumPollVotes = mysqlTable(
  "forum_poll_votes",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    pollId: bigint("pollId", { mode: "number", unsigned: true }).notNull(),
    optionId: bigint("optionId", { mode: "number", unsigned: true }).notNull(),
    userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("forum_poll_vote_unique").on(table.pollId, table.userId),
  ]
);

export type ForumPollVote = typeof forumPollVotes.$inferSelect;

// ─── Module 5: Nexus Spirit & Arena ─────────────────────────────────

export const prayerTimesCache = mysqlTable("prayer_times_cache", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  date: varchar("date", { length: 10 }).notNull().unique(),
  fajr: varchar("fajr", { length: 10 }).notNull(),
  dhuhr: varchar("dhuhr", { length: 10 }).notNull(),
  asr: varchar("asr", { length: 10 }).notNull(),
  maghrib: varchar("maghrib", { length: 10 }).notNull(),
  isha: varchar("isha", { length: 10 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PrayerTimesCache = typeof prayerTimesCache.$inferSelect;

export const arenaMatches = mysqlTable('arena_matches', {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  matchType: mysqlEnum("matchType", ["football", "basketball"]).notNull(),
  teamA: varchar("teamA", { length: 255 }),
  teamB: varchar("teamB", { length: 255 }),
  location: varchar("location", { length: 255 }).notNull(),
  matchDay: mysqlEnum("matchDay", ["FRIDAY", "SATURDAY"]).notNull(),
  maxPlayers: int("maxPlayers").notNull().default(10),
  notes: text("notes"),
  status: mysqlEnum("status", ["scheduled", "cancelled"]).default("scheduled").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

export type ArenaMatch = typeof arenaMatches.$inferSelect;

export const arenaMatchPlayers = mysqlTable(
  "arena_match_players",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    matchId: bigint("matchId", { mode: "number", unsigned: true }).notNull(),
    userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
    team: mysqlEnum("team", ["A", "B"]).default("A").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("arena_match_player_unique").on(table.matchId, table.userId),
  ]
);

export type ArenaMatchPlayer = typeof arenaMatchPlayers.$inferSelect;

// ─── Module 6: Nexus Eats ───────────────────────────────────────────

export const eatsOrderSessions = mysqlTable("eats_order_sessions", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  hostId: bigint("hostId", { mode: "number", unsigned: true }).notNull(),
  restaurantName: varchar("restaurantName", { length: 255 }).notNull(),
  menuUrl: text("menuUrl"),
  deliveryFee: int("deliveryFee").notNull().default(0),
  status: mysqlEnum("status", ["OPEN", "LOCKED", "ARRIVED", "COMPLETED"]).default("OPEN").notNull(),
  closesAt: timestamp("closesAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type EatsOrderSession = typeof eatsOrderSessions.$inferSelect;
export type InsertEatsOrderSession = typeof eatsOrderSessions.$inferInsert;

export const eatsOrderItems = mysqlTable("eats_order_items", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  sessionId: bigint("sessionId", { mode: "number", unsigned: true }).notNull(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  itemName: varchar("itemName", { length: 255 }).notNull(),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type EatsOrderItem = typeof eatsOrderItems.$inferSelect;
export type InsertEatsOrderItem = typeof eatsOrderItems.$inferInsert;

// ─── Module 2b: Nexus Habitat (Listings, Bookings & Profiles) ──────

export const habitatListings = mysqlTable("habitat_listings", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  hostId: bigint("hostId", { mode: "number", unsigned: true }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description").notNull(),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  location: varchar("location", { length: 255 }).notNull(),
  amenities: text("amenities"),
  rules: text("rules"),
  totalSpots: int("totalSpots").notNull().default(1),
  availableSpots: int("availableSpots").notNull().default(1),
  filledAt: timestamp("filledAt"),
  status: mysqlEnum("status", ["AVAILABLE", "FILLED"]).default("AVAILABLE").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type HabitatListing = typeof habitatListings.$inferSelect;

export const habitatBookings = mysqlTable(
  "habitat_bookings",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    listingId: bigint("listingId", { mode: "number", unsigned: true }).notNull(),
    userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("habitat_booking_unique").on(table.listingId, table.userId),
  ]
);

export type HabitatBooking = typeof habitatBookings.$inferSelect;

export const habitatProfiles = mysqlTable("habitat_profiles", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull().unique(),
  bio: text("bio"),
  maxBudget: decimal("maxBudget", { precision: 10, scale: 2 }).notNull(),
  isSmoker: boolean("isSmoker").default(false).notNull(),
  sleepSchedule: mysqlEnum("sleepSchedule", ["EARLY_BIRD", "NIGHT_OWL", "FLEXIBLE"]).default("FLEXIBLE").notNull(),
  noiseLevel: mysqlEnum("noiseLevel", ["QUIET", "MODERATE", "LOUD"]).default("MODERATE").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type HabitatProfile = typeof habitatProfiles.$inferSelect;

// ─── Notifications ───────────────────────────────────────────────────

export const notifications = mysqlTable("notifications", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  type: mysqlEnum("type", ["POLL", "EVENT", "TRANSIT", "EAT", "MATCH"]).notNull(),
  read: boolean("read").default(false).notNull(),
  link: varchar("link", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

export const pushSubscriptions = mysqlTable("push_subscriptions", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true }).notNull(),
  endpoint: varchar("endpoint", { length: 512 }).notNull().unique(),
  p256dh: varchar("p256dh", { length: 255 }).notNull(),
  auth: varchar("auth", { length: 255 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type InsertPushSubscription = typeof pushSubscriptions.$inferInsert;
