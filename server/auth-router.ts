import { createRouter, authedQuery } from "./middleware.js";

export const authRouter = createRouter({
  me: authedQuery.query(({ ctx }) => ctx.user),
});
