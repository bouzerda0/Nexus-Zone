import fs from 'fs';

let content = fs.readFileSync('src/pages/Admin.tsx', 'utf8');

// 1. Remove eslint-disable
content = content.replace('/* eslint-disable @typescript-eslint/no-explicit-any */\n', '');

// 2. Fix gqlFetch
content = content.replace(
  'async function gqlFetch<T = any>(query: string, variables?: Record<string, any>): Promise<T>',
  'async function gqlFetch<T = unknown>(query: string, variables?: Record<string, unknown>): Promise<T>'
);

// 3. Add types
const newTypes = `
interface PlatformStatsResponse {
  user_aggregate?: { aggregate?: { count?: number } };
  transaction_aggregate?: { aggregate?: { sum?: { amount?: number }, count?: number } };
  progress_aggregate?: { aggregate?: { count?: number } };
  group_aggregate?: { aggregate?: { count?: number } };
}

interface RecentXPResponse {
  transaction?: GQLTransaction[];
}

interface TopStudentsResponse {
  user?: Array<{
    id: number;
    login: string;
    transactions_aggregate?: { aggregate?: { sum?: { amount?: number } } };
  }>;
}

interface UsersResponse {
  user?: GQLUser[];
  user_aggregate?: { aggregate?: { count?: number } };
}

interface UserProgressResponse {
  transaction?: GQLTransaction[];
  user?: GQLUser[];
}
`;
if (!content.includes('interface PlatformStatsResponse')) {
  content = content.replace('// ─── Auth Hook', newTypes + '\n// ─── Auth Hook');
}

content = content.replace('attrs?: any;', 'attrs?: unknown;');

// 4. Fix useGQL hook
content = content.replace(/function useGQL<T>[\s\S]*?return { data, loading, error, refetch: fetch };\n}/, 
`function useGQL<T>(query: string, variables?: Record<string, unknown>) {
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
    } catch (e: unknown) {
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
      } catch (e: unknown) {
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
  }, [query, memoizedVariables]);

  return { data, loading, error, refetch: executeFetch };
}`);

// Replace <any> uses in useGQL calls
content = content.replace(/useGQL<any>\(PLATFORM_STATS_QUERY\)/g, 'useGQL<PlatformStatsResponse>(PLATFORM_STATS_QUERY)');
content = content.replace(/useGQL<any>\(RECENT_XP_QUERY/g, 'useGQL<RecentXPResponse>(RECENT_XP_QUERY');
content = content.replace(/useGQL<any>\(TOP_STUDENTS_QUERY\)/g, 'useGQL<TopStudentsResponse>(TOP_STUDENTS_QUERY)');
content = content.replace(/useGQL<any>\([\s\n]*USERS_QUERY/g, 'useGQL<UsersResponse>(\n    USERS_QUERY');
content = content.replace(/useGQL<any>\([\s\n]*USER_PROGRESS_QUERY/g, 'useGQL<UserProgressResponse>(\n    USER_PROGRESS_QUERY');

// Remove deps arg from USERS_QUERY and USER_PROGRESS_QUERY
content = content.replace(/,\n\s*\[debouncedSearch, page\]/g, '');
content = content.replace(/,\n\s*\[user\.id\]/g, '');

// Replace icon: any
content = content.replace(/icon: any/g, 'icon: React.ElementType');

// Replace EmptyState props
content = content.replace(/\{ icon: Icon, message \}: \{ icon: any; message: string \}/g, '{ icon: Icon, message }: { icon: React.ElementType; message: string }');

// Replace AdminErrorState props
content = content.replace(/error: any/g, 'error: unknown');
content = content.replace(/\{error\?.message \|\|/g, '{((error as Error)?.message || (error as { message?: string })?.message) ||');

// Replace mapping any types
content = content.replace(/\(u: any, idx: number\)/g, '(u, idx)');
content = content.replace(/\(act: any, i: number\)/g, '(act: { type: string; title: string; createdAt: string | number | Date }, i: number)');
content = content.replace(/\(row: any\)/g, '(row: T)');

// Replace CRUDTabConfig
const crudConfigOld = `interface CRUDTabConfig {
  label: string;
  icon: React.ElementType;
  color: string;
  query: any;
  deleteMutation: any;
  columns: Array<{ key: string; label: string; render?: (row: any) => React.ReactNode }>;
  searchPlaceholder: string;
  emptyMessage: string;
}

function CRUDTab({
  label, icon: Icon, color, query, deleteMutation,
  columns, searchPlaceholder, emptyMessage,
}: CRUDTabConfig) {`;

const crudConfigNew = `interface CRUDTabConfig<T> {
  label: string;
  icon: React.ElementType;
  color: string;
  query: unknown;
  deleteMutation: unknown;
  mutateArgBuilder: (id: number) => unknown;
  columns: Array<{ key: string; label: string; render?: (row: T) => React.ReactNode }>;
  searchPlaceholder: string;
  emptyMessage: string;
}

function CRUDTab<T extends { id: number }>({
  label, icon: Icon, color, query, deleteMutation, mutateArgBuilder,
  columns, searchPlaceholder, emptyMessage,
}: CRUDTabConfig<T>) {
  const useQueryHook = query as (input: { page: number; limit: number; search?: string }, opts?: { refetchOnWindowFocus?: boolean }) => { data: T[] | undefined; isLoading: boolean; isError: boolean; error: { message: string } | null };
  const useDeleteMutHook = deleteMutation as (opts: { onSuccess: () => void; onError: (err: Error) => void }) => { mutate: (args: unknown) => void; isPending: boolean };`;

content = content.replace(/interface CRUDTabConfig \{[\s\S]*?\}: CRUDTabConfig\) \{/, crudConfigNew);

// Replace query inside CRUDTab
content = content.replace(/query\(\n\s*useMemo/g, 'useQueryHook(\n    useMemo');

// Replace deleteMutation inside CRUDTab
content = content.replace(/deleteMutation\(\{/g, 'useDeleteMutHook({');

// Replace row.id call in CRUDTab
content = content.replace(/deleteMut\.mutate\(\{ \[`\$\{label\.slice\(0, -1\)\.toLowerCase\(\)\}Id`\]: row\.id \}\);/g, 'deleteMut.mutate(mutateArgBuilder(row.id));');

// Replace CRUDTab usages in renderTab
const mutateArgs = {
  Posts: 'postId',
  Matches: 'matchId',
  Rides: 'rideId',
  Listings: 'listingId',
  Sessions: 'sessionId'
};

for (const [label, argKey] of Object.entries(mutateArgs)) {
  const matchOld = `            deleteMutation={trpc.admin.delete${label === 'Sessions' ? 'EatsSession' : label === 'Rides' ? 'Ride' : label.slice(0, -1)}.useMutation}\n            searchPlaceholder`;
  const matchNew = `            deleteMutation={trpc.admin.delete${label === 'Sessions' ? 'EatsSession' : label === 'Rides' ? 'Ride' : label.slice(0, -1)}.useMutation}\n            mutateArgBuilder={(id) => ({ ${argKey}: id })}\n            searchPlaceholder`;
  content = content.replace(matchOld, matchNew);
}

fs.writeFileSync('src/pages/Admin.tsx', content);
