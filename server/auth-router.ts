import { createRouter, authedQuery } from "./middleware.js";

export const authRouter = createRouter({
  me: authedQuery.query(({ ctx }) => {
    const { intraJwtSealed: _sealed, ...me } = ctx.user;
    return me;
  }),
});
