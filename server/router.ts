import { authRouter } from "./auth-router.js";
import { transitRouter } from "./routers/transit.js";
import { habitatRouter } from "./routers/habitat.js";
import { forumRouter } from "./routers/forum.js";
import { spiritRouter } from "./routers/spirit.js";
import { zone01Router } from "./routers/zone01.js";
import { eatsRouter } from "./routers/eats.js";
import { hubRouter } from "./routers/hub.js";
import { adminRouter } from "./routers/admin.js";
import { notificationsRouter } from "./routers/notifications.js";
import { TalentsRouter } from "./routers/talents.js";
import { squadsRouter } from "./routers/squads.js";
import { piscineRunnerRouter } from "./routers/piscineRunner.js";
import { mapRouter } from "./routers/map.js";
import { createRouter, publicQuery } from "./middleware.js";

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
  Talents: TalentsRouter,
  squads: squadsRouter,
  piscineRunner: piscineRunnerRouter,
  map: mapRouter,
});

export type AppRouter = typeof appRouter;
