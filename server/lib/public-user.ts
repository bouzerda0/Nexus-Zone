import { users } from "../../db/schema.js";

/** The only `users` columns that may be selected to show one student to another. */
export const publicUserColumns = {
  id: users.id,
  login: users.login,
  avatarUrl: users.avatarUrl,
};
