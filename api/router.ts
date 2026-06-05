import { authRouter } from "./auth-router";
import { transitRouter } from "./routers/transit";
import { habitatRouter } from "./routers/habitat";
import { forumRouter } from "./routers/forum";
import { spiritRouter } from "./routers/spirit";
import { zone01Router } from "./routers/zone01";
import { eatsRouter } from "./routers/eats";
import { hubRouter } from "./routers/hub";
import { adminRouter } from "./routers/admin";
import { notificationsRouter } from "./routers/notifications";
import { communityRouter } from "./routers/community";
import { createRouter, publicQuery } from "./middleware";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth: authRouter,
  transit: transitRouter,
  habitat: habitatRouter,
  forum: forumRouter,
  spirit: spiritRouter,
  zone01: zone01Router,
  eats: eatsRouter,
  hub: hubRouter,
  admin: adminRouter,
  notifications: notificationsRouter,
  community: communityRouter,
});

export type AppRouter = typeof appRouter;
