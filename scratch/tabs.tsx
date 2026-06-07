// ─── Listings Tab ──────────────────────────────────────────────────
const ListingTableRow = React.memo(({ listing, onDelete }: any) => {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
      <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{listing.title}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{listing.login}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{listing.price} DH</td>
      <td>
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-500 border border-amber-500/20">{listing.status}</span>
      </td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(listing.createdAt).toLocaleDateString()}</td>
      <td className="py-3 pr-3 text-right">
        <button
          title="Delete Listing"
          onClick={() => onDelete(listing.id, listing.title)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );
});

function ListingsTab() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const utils = trpc.useUtils();
  const queryInput = useMemo(() => ({
    page, limit, search: debouncedSearch || undefined
  }), [page, limit, debouncedSearch]);

  const { data: listings, isLoading, isError, error } = trpc.admin.getAllListings.useQuery(queryInput, { refetchOnWindowFocus: false });

  const deleteListingMut = trpc.admin.deleteListing.useMutation({
    onSuccess: () => { toast.success("Listing deleted"); utils.admin.getAllListings.invalidate(); utils.admin.getLocalStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const handleDeleteListing = useCallback((listingId: number, title: string) => {
    if (confirm(`Delete listing "${title}"?`)) {
      deleteListingMut.mutate({ listingId });
    }
  }, [deleteListingMut]);

  if (isLoading) return <TableSkeleton />;
  if (isError) return <AdminErrorState error={error} />;

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <Home size={14} className="text-amber-500" /> Habitat Listings (Page {page})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search listings..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-amber-500/50 transition-colors" />
        </div>
      </div>

      {listings && listings.length === 0 ? (
        <EmptyState icon={Home} message="No habitat listings yet. Once users post housing, they will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
                <th className="pb-3 pl-3">Title</th>
                <th className="pb-3">Host</th>
                <th className="pb-3">Price</th>
                <th className="pb-3">Status</th>
                <th className="pb-3">Date</th>
                <th className="pb-3 text-right pr-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(listings || []).map((listing) => (
                <ListingTableRow key={listing.id} listing={listing} onDelete={handleDeleteListing} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {listings && listings.length > 0 && (
        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/30">
          <button
            disabled={page === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <ChevronLeft size={14} /> Previous
          </button>
          <span className="text-xs font-medium text-slate-500">Page {page}</span>
          <button
            disabled={!listings || listings.length < limit}
            onClick={() => setPage(p => p + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </GlassCard>
  );
}

// ─── Eats Tab ──────────────────────────────────────────────────
const EatsTableRow = React.memo(({ session, onDelete }: any) => {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/30 hover:bg-slate-500/5 transition-colors">
      <td className="py-3 pl-3 font-semibold text-slate-800 dark:text-slate-200 max-w-[200px] truncate">{session.restaurantName}</td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{session.login}</td>
      <td>
        <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-orange-500/10 text-orange-500 border border-orange-500/20">{session.status}</span>
      </td>
      <td className="text-slate-500 dark:text-slate-400 text-xs">{new Date(session.createdAt).toLocaleDateString()}</td>
      <td className="py-3 pr-3 text-right">
        <button
          title="Delete Session"
          onClick={() => onDelete(session.id, session.restaurantName)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );
});

function EatsTab() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const limit = 50;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const utils = trpc.useUtils();
  const queryInput = useMemo(() => ({
    page, limit, search: debouncedSearch || undefined
  }), [page, limit, debouncedSearch]);

  const { data: sessions, isLoading, isError, error } = trpc.admin.getAllEatsSessions.useQuery(queryInput, { refetchOnWindowFocus: false });

  const deleteEatsSessionMut = trpc.admin.deleteEatsSession.useMutation({
    onSuccess: () => { toast.success("Eats session deleted"); utils.admin.getAllEatsSessions.invalidate(); utils.admin.getLocalStats.invalidate(); },
    onError: (err) => toast.error(err.message),
  });

  const handleDeleteEatsSession = useCallback((sessionId: number, restaurantName: string) => {
    if (confirm(`Delete eats session for "${restaurantName}"?`)) {
      deleteEatsSessionMut.mutate({ sessionId });
    }
  }, [deleteEatsSessionMut]);

  if (isLoading) return <TableSkeleton />;
  if (isError) return <AdminErrorState error={error} />;

  return (
    <GlassCard>
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <UtensilsCrossed size={14} className="text-orange-500" /> Eats Sessions (Page {page})
        </h3>
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search sessions..." value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full text-sm rounded-xl pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-white outline-none focus:border-orange-500/50 transition-colors" />
        </div>
      </div>

      {sessions && sessions.length === 0 ? (
        <EmptyState icon={UtensilsCrossed} message="No eats sessions yet. Once users host group orders, they will appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700/50">
                <th className="pb-3 pl-3">Restaurant</th>
                <th className="pb-3">Host</th>
                <th className="pb-3">Status</th>
                <th className="pb-3">Date</th>
                <th className="pb-3 text-right pr-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(sessions || []).map((session) => (
                <EatsTableRow key={session.id} session={session} onDelete={handleDeleteEatsSession} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sessions && sessions.length > 0 && (
        <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/30">
          <button
            disabled={page === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            <ChevronLeft size={14} /> Previous
          </button>
          <span className="text-xs font-medium text-slate-500">Page {page}</span>
          <button
            disabled={!sessions || sessions.length < limit}
            onClick={() => setPage(p => p + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}
    </GlassCard>
  );
}
