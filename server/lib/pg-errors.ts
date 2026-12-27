function pgCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = current.cause;
  }
  return undefined;
}

/** True when a table does not exist yet, i.e. the admin migration is pending. */
export function isMissingTable(error: unknown): boolean {
  return pgCode(error) === "42P01";
}

export async function ifMigrated<T>(query: PromiseLike<T>, fallback: T): Promise<T> {
  try {
    return await query;
  } catch (error) {
    if (isMissingTable(error)) return fallback;
    throw error;
  }
}
