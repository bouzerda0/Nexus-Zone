import { sql, type SQL } from "drizzle-orm";
import { APP_TIME_ZONE } from "../../lib/analytics.js";
import { adminQuery, createRouter } from "../../middleware.js";
import { query, rangeInput, type Range } from "./shared.js";
import { USER_CONTENT } from "./users.js";

const TZ = sql.raw(`'${APP_TIME_ZONE}'`);
const RANGE_HOURS: Record<Exclude<Range, "all">, number> = { "24h": 24, "7d": 168, "30d": 720, "90d": 2160 };

const hoursAgo = (hours: number) => sql`(now() - make_interval(hours => ${hours}::int))`;
const rangeStart = (range: Range) =>
  range === "all" ? sql`'-infinity'::timestamptz` : hoursAgo(RANGE_HOURS[range]);
const previousStart = (range: Range) =>
  range === "all" ? sql`'-infinity'::timestamptz` : hoursAgo(RANGE_HOURS[range] * 2);

/**
 * Page views with a "who" identity: the account when known, including earlier
 * anonymous views that day from the same visitor, otherwise the daily hash.
 */
const viewsSince = (start: SQL) => sql`(
  select *, coalesce('u' || coalesce(user_id, max(user_id) over (partition by visitor_hash)), visitor_hash) as who
  from page_views where created_at >= ${start}
)`;

/** `users.created_at` is a UTC timestamp without time zone. */
const JOINED = sql.raw("(users.created_at at time zone 'utc')");

export const percentChange = (current: number, previous: number): number | null =>
  previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10;

const metric = (value: number, previous: number | null) => ({
  value,
  delta: previous === null ? null : percentChange(value, previous),
});

export async function trafficSummary(range: Range) {
  const start = rangeStart(range);
  const previous = previousStart(range);
  const isAll = range === "all";
  // Raw views older than 90 days are pruned, so longer comparisons would be wrong.
  const comparable = !isAll && range !== "90d";
  const [[views], [people], [signups], [archived]] = await Promise.all([
    query<Record<string, number>>(sql`
      select
        count(*) filter (where created_at >= ${start})::int as views,
        count(*) filter (where created_at < ${start})::int as prev_views,
        count(distinct who) filter (where created_at >= ${start})::int as visitors,
        count(distinct who) filter (where created_at < ${start})::int as prev_visitors
      from ${viewsSince(previous)} v
    `),
    query<Record<string, number>>(sql`
      with bounds as (select date_trunc('day', now() at time zone ${TZ}) at time zone ${TZ} as today)
      select
        count(distinct who) filter (where created_at >= today)::int as today,
        count(distinct who) filter (where created_at >= today - interval '1 day' and created_at < now() - interval '1 day')::int as prev_today,
        count(distinct who) filter (where created_at >= ${hoursAgo(168)})::int as week,
        count(distinct who) filter (where created_at >= ${hoursAgo(336)} and created_at < ${hoursAgo(168)})::int as prev_week,
        count(distinct who) filter (where created_at >= ${hoursAgo(720)})::int as month,
        count(distinct who) filter (where created_at >= ${hoursAgo(1440)} and created_at < ${hoursAgo(720)})::int as prev_month,
        count(distinct who)::int as total,
        count(distinct user_id) filter (where created_at >= ${hoursAgo(24)})::int as dau,
        count(distinct user_id) filter (where created_at >= ${hoursAgo(168)})::int as wau,
        count(distinct user_id) filter (where created_at >= ${hoursAgo(720)})::int as mau,
        count(distinct visitor_hash) filter (where created_at >= now() - interval '5 minutes' and who = visitor_hash)::int as online_guests,
        (select count(*)::int from user_activity where last_seen_at >= now() - interval '5 minutes') as online_users
      from ${viewsSince(sql`'-infinity'::timestamptz`)} v cross join bounds
    `),
    query<Record<string, number>>(sql`
      select
        count(*)::int as users_total,
        count(*) filter (where ${JOINED} >= ${start})::int as signups,
        count(*) filter (where ${JOINED} >= ${previous} and ${JOINED} < ${start})::int as prev_signups,
        (select count(distinct v.user_id)::int from page_views v join users on users.id = v.user_id
          where v.created_at >= ${start} and ${JOINED} >= ${start}) as new_visitors,
        (select count(distinct v.user_id)::int from page_views v join users on users.id = v.user_id
          where v.created_at >= ${start} and ${JOINED} < ${start}) as returning_visitors
      from users
    `),
    query<Record<string, number>>(sql`
      select coalesce(sum(views), 0)::int as views, coalesce(sum(visitors), 0)::int as visitors
      from analytics_daily where module = 'all'
    `),
  ]);
  const n = (row: Record<string, number> | undefined, key: string) => row?.[key] ?? 0;
  const pageViews = n(views, "views") + (isAll ? n(archived, "views") : 0);
  const visitors = n(views, "visitors") + (isAll ? n(archived, "visitors") : 0);
  return {
    pageViews: metric(pageViews, comparable ? n(views, "prev_views") : null),
    visitors: metric(visitors, comparable ? n(views, "prev_visitors") : null),
    viewsPerVisitor: visitors ? Math.round((pageViews / visitors) * 10) / 10 : 0,
    uniqueVisitors: {
      today: metric(n(people, "today"), n(people, "prev_today")),
      week: metric(n(people, "week"), n(people, "prev_week")),
      month: metric(n(people, "month"), n(people, "prev_month")),
      allTime: metric(n(people, "total") + n(archived, "visitors"), null),
    },
    active: { dau: n(people, "dau"), wau: n(people, "wau"), mau: n(people, "mau") },
    online: { users: n(people, "online_users"), guests: n(people, "online_guests") },
    usersTotal: n(signups, "users_total"),
    signups: metric(n(signups, "signups"), isAll ? null : n(signups, "prev_signups")),
    newVisitors: isAll ? null : n(signups, "new_visitors"),
    returningVisitors: isAll ? null : n(signups, "returning_visitors"),
  };
}

export type SeriesPoint = { at: string; views: number; visitors: number; signups: number };

export async function trafficSeries(range: Range) {
  let start = rangeStart(range);
  let bucket: "hour" | "day" | "week" = range === "24h" ? "hour" : "day";
  if (range === "all") {
    const [first] = await query<{ at: string; days: number }>(sql`
      select at::text as at, extract(day from now() - at)::int as days from (
        select least(now(), (select min(created_at) from page_views),
          (select min(day)::timestamp at time zone ${TZ} from analytics_daily),
          (select min(${JOINED}) from users)) as at
      ) f
    `);
    start = sql`${first?.at ?? new Date().toISOString()}::timestamptz`;
    if ((first?.days ?? 0) > 120) bucket = "week";
  }
  const unit = sql.raw(`'${bucket}'`);
  const trunc = (value: SQL) => sql`date_trunc(${unit}, ${value} at time zone ${TZ})`;
  const points = await query<SeriesPoint>(sql`
    with buckets as (
      select generate_series(${trunc(start)}, ${trunc(sql`now()`)}, ('1 ' || ${unit})::interval) as at
    ), views as (
      select ${trunc(sql`created_at`)} as at, count(*)::int as views, count(distinct who)::int as visitors
      from ${viewsSince(start)} v group by 1
    ), archived as (
      select date_trunc(${unit}, day::timestamp) as at, sum(views)::int as views, sum(visitors)::int as visitors
      from analytics_daily where module = 'all' and ${range === "all"} group by 1
    ), joined as (
      select ${trunc(JOINED)} as at, count(*)::int as signups
      from users where ${JOINED} >= ${start} group by 1
    )
    select to_char(b.at, 'YYYY-MM-DD"T"HH24:MI') as at,
      coalesce(v.views, 0) + coalesce(a.views, 0) as views,
      coalesce(v.visitors, 0) + coalesce(a.visitors, 0) as visitors,
      coalesce(j.signups, 0) as signups
    from buckets b left join views v using (at) left join archived a using (at) left join joined j using (at)
    order by b.at
  `);
  return { bucket, points };
}

export type BreakdownRow = { name: string; views: number; visitors: number };

const DIMENSIONS = ["module", "path", "device", "browser", "os", "referrer"] as const;

function breakdownBy(dimension: (typeof DIMENSIONS)[number], range: Range) {
  const column = sql.raw(dimension);
  return query<BreakdownRow>(sql`
    select ${column} as name, count(*)::int as views, count(distinct who)::int as visitors
    from ${viewsSince(rangeStart(range))} v where ${column} is not null
    group by 1 order by views desc, name limit 10
  `);
}

export type ActivityItem = {
  kind: string;
  actor: string | null;
  label: string;
  device: string | null;
  at: string;
};

/** Latest visits, sign-ins, sign-ups and new content across the app. */
export function recentActivity(limit: number) {
  const latest = (select: SQL, order: SQL) =>
    sql`(${select} order by ${order} desc limit ${limit})`;
  const content = (kind: string, table: string, owner: string, label: string) =>
    latest(
      sql`select ${kind}::text as kind, u.login as actor, ${sql.raw(label)}::text as label, null::text as device, t."createdAt" at time zone 'utc' as at
        from ${sql.raw(table)} t left join users u on u.id = t.${sql.raw(`"${owner}"`)}`,
      sql.raw('t."createdAt"')
    );
  return query<ActivityItem>(sql`
    select kind, actor, label, device, to_char(at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at from (
      ${latest(
        sql`select 'visit'::text as kind, u.login as actor, v.path::text as label, (v.device || ', ' || v.browser)::text as device, v.created_at as at
          from page_views v left join users u on u.id = v.user_id`,
        sql.raw("v.created_at")
      )}
      union all ${latest(
        sql`select 'login', u.login, 'Signed in', e.device || ', ' || e.browser, e.created_at
          from login_events e join users u on u.id = e.user_id`,
        sql.raw("e.created_at")
      )}
      union all ${latest(
        sql`select 'signup', u.login, 'Joined Nexus-Zone', null, u.created_at at time zone 'utc' from users u`,
        sql.raw("u.created_at")
      )}
      union all ${content("post", "forum_posts", "userId", "t.title")}
      union all ${content("ride", "transit_posts", "userId", `t."fromLocation" || ' → ' || t."toLocation"`)}
      union all ${content("match", "arena_matches", "userId", "'Match at ' || t.location")}
      union all ${content("order", "eats_order_sessions", "hostId", `t."restaurantName"`)}
      union all ${content("listing", "habitat_listings", "hostId", "t.title")}
      union all ${content("squad", "squad_posts", "authorId", `t."projectName"`)}
    ) feed order by feed.at desc limit ${limit}
  `);
}

export const analyticsRouter = createRouter({
  summary: adminQuery.input(rangeInput).query(({ input }) => trafficSummary(input.range)),

  series: adminQuery.input(rangeInput).query(({ input }) => trafficSeries(input.range)),

  breakdown: adminQuery.input(rangeInput).query(async ({ input }) => {
    const [modules, pages, devices, browsers, systems, referrers] = await Promise.all(
      DIMENSIONS.map((dimension) => breakdownBy(dimension, input.range))
    );
    return {
      modules: modules ?? [],
      pages: pages ?? [],
      devices: devices ?? [],
      browsers: browsers ?? [],
      systems: systems ?? [],
      referrers: referrers ?? [],
    };
  }),

  heatmap: adminQuery.input(rangeInput).query(({ input }) =>
    query<{ day: number; hour: number; views: number }>(sql`
      select extract(isodow from created_at at time zone ${TZ})::int as day,
        extract(hour from created_at at time zone ${TZ})::int as hour, count(*)::int as views
      from page_views where created_at >= ${rangeStart(input.range)} group by 1, 2
    `)
  ),

  activity: adminQuery.query(() => recentActivity(40)),

  engagement: adminQuery.input(rangeInput).query(async ({ input }) => {
    const start = rangeStart(input.range);
    const [[retention], usage, powerUsers, unanswered] = await Promise.all([
      query<{ d1_eligible: number; d1: number; d7_eligible: number; d7: number }>(sql`
        with days as (
          select distinct user_id, (created_at at time zone ${TZ})::date as day from page_views where user_id is not null
        ), firsts as (
          select user_id, min(day) as first from days group by user_id
        ), flags as (
          select f.first,
            exists (select 1 from days d where d.user_id = f.user_id and d.day = f.first + 1) as next_day,
            exists (select 1 from days d where d.user_id = f.user_id and d.day between f.first + 1 and f.first + 7) as in_week
          from firsts f
        ), today as (select (now() at time zone ${TZ})::date as day)
        select count(*) filter (where first <= day - 1)::int as d1_eligible,
          count(*) filter (where first <= day - 1 and next_day)::int as d1,
          count(*) filter (where first <= day - 7)::int as d7_eligible,
          count(*) filter (where first <= day - 7 and in_week)::int as d7
        from flags cross join today
      `),
      query<{ kind: string; actions: number; people: number }>(sql`
        select kind, count(*)::int as actions, count(distinct user_id)::int as people
        from ${USER_CONTENT} c where at at time zone 'utc' >= ${start}
        group by kind order by actions desc
      `),
      query<{ id: number; login: string; actions: number; views: number }>(sql`
        select u.id, u.login, coalesce(c.actions, 0)::int as actions, coalesce(v.views, 0)::int as views
        from users u
        left join (select user_id, count(*) as actions from ${USER_CONTENT} c where at at time zone 'utc' >= ${start} group by 1) c on c.user_id = u.id
        left join (select user_id, count(*) as views from page_views where created_at >= ${start} group by 1) v on v.user_id = u.id
        where coalesce(c.actions, 0) + coalesce(v.views, 0) > 0
        order by actions desc, views desc limit 10
      `),
      query<{ module: string; id: number; title: string; at: string }>(sql`
        select module, id, title, to_char(at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at from (
          select 'forum-posts' as module, p.id, p.title, p."createdAt" as at from forum_posts p
            where not exists (select 1 from forum_comments c where c."postId" = p.id)
              and not exists (select 1 from forum_polls q join forum_poll_votes w on w."pollId" = q.id where q."postId" = p.id)
          union all select 'rides', r.id, r."fromLocation" || ' → ' || r."toLocation", r."createdAt" from transit_posts r
            where not exists (select 1 from transit_bookings b where b."postId" = r.id)
          union all select 'listings', l.id, l.title, l."createdAt" from habitat_listings l
            where not exists (select 1 from habitat_bookings b where b."listingId" = l.id)
          union all select 'squads', s.id, s."projectName", s."createdAt" from squad_posts s
            where not exists (select 1 from squad_requests q where q."postId" = s.id)
          union all select 'orders', o.id, o."restaurantName", o."createdAt" from eats_order_sessions o
            where not exists (select 1 from eats_order_items i where i."sessionId" = o.id)
        ) z where at < now() at time zone 'utc' - interval '2 days' and at at time zone 'utc' >= ${start}
        order by at desc limit 12
      `),
    ]);
    const rate = (part = 0, whole = 0) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
    return {
      retention: {
        d1: { rate: rate(retention?.d1, retention?.d1_eligible), users: retention?.d1_eligible ?? 0 },
        d7: { rate: rate(retention?.d7, retention?.d7_eligible), users: retention?.d7_eligible ?? 0 },
      },
      usage,
      powerUsers,
      unanswered,
    };
  }),
});
