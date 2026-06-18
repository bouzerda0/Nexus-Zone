import React, { useState, useEffect, useCallback, useMemo } from "react";

async function gqlFetch<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  return {} as T;
}

export function useGQL<T>(query: string, variables?: Record<string, unknown>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stringifiedVariables = JSON.stringify(variables);
  const memoizedVariables = useMemo(() => {
    return stringifiedVariables ? JSON.parse(stringifiedVariables) : undefined;
  }, [stringifiedVariables]);

  const executeFetch = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await gqlFetch<T>(query, memoizedVariables);
      setData(result);
    } catch (e) {
      if (e instanceof Error) setError(e.message);
      else setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [query, memoizedVariables]);

  useEffect(() => {
    let ignore = false;
    async function doFetch() {
      try {
        setLoading(true);
        setError(null);
        const result = await gqlFetch<T>(query, memoizedVariables);
        if (!ignore) setData(result);
      } catch (e) {
        if (!ignore) {
          if (e instanceof Error) setError(e.message);
          else setError(String(e));
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    doFetch();
    return () => { ignore = true; };
  }, [query, memoizedVariables, ...deps]);

  return { data, loading, error, refetch: executeFetch };
}
