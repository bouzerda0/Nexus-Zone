import { useState } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { motion, AnimatePresence } from "framer-motion";
import { UtensilsCrossed, Plus, X, Pencil, Clock, Users, ChevronRight, CircleCheck as CheckCircle2, CircleAlert as AlertCircle, Receipt, ExternalLink, Utensils, Link2, DollarSign } from "lucide-react";
import { format } from "date-fns";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { EmptyState as BaseEmptyState } from "@/components/EmptyState";

const ACCENT = "#F97316";
const ACCENT_BG = "rgba(249,115,22,0.15)";
const ACCENT_BORDER = "rgba(249,115,22,0.4)";

const QUICK_ITEMS = [
  { name: "Café Noir", price: 8 },
  { name: "Tacos Mixte", price: 35 },
  { name: "Pizza Margherita", price: 45 },
  { name: "Panini Poulet", price: 25 },
  { name: "Jus d'Orange", price: 12 },
  { name: "Msemen + Thé", price: 10 },
];

export default function Eats() {
  return <ErrorBoundary><EatsComponent /></ErrorBoundary>;
}

function EatsComponent() {
  const { user } = useAuth();
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingSession, setEditingSession] = useState<any | null>(null);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  const showToast = (message: string, type: "success" | "error") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const utils = trpc.useUtils();
  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: sessions, isLoading } = trpc.eats.getActiveSessions.useQuery(undefined, { enabled: !isDemo });

  const updateSessionMutation = trpc.eats.updateSession.useMutation({
    onSuccess: () => {
      utils.eats.getActiveSessions.invalidate();
      if (selectedId) utils.eats.getSessionDetails.invalidate({ id: selectedId });
      setEditingSession(null);
      showToast("Session updated!", "success");
    },
    onError: (err) => showToast(err.message, "error"),
  });

  return (
    <div className="min-h-screen px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 right-6 z-50 glass-card px-4 py-3 flex items-center gap-2"
            style={{ borderLeft: `3px solid ${toast.type === "success" ? "#55EFC4" : "#E17055"}` }}>
            {toast.type === "success" ? <CheckCircle2 size={16} color="#55EFC4" /> : <AlertCircle size={16} color="#E17055" />}
            <span className="text-sm" style={{ color: "hsl(var(--foreground))" }}>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <div className="mb-8">
        <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
          <Link to="/hub" className="transition-colors" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
          <span className="mx-2">/</span><span>Eats</span>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold pl-4" style={{ color: "hsl(var(--foreground))", borderLeft: `4px solid ${ACCENT}` }}>
              Nexus Eats
            </h1>
            <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
              Group food orders &amp; bill splitting
            </p>
          </div>
          <button onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm transition-all hover:shadow-lg"
            style={{ background: ACCENT, color: "#fff" }}>
            <Plus size={18} /> Start Group Order
          </button>
        </div>
      </div>

      {/* Main Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
        {/* Sidebar - Quick Reorder */}
        <div className="glass-card p-5 h-fit">
          <h3 className="text-sm font-semibold uppercase tracking-wider mb-4" style={{ color: ACCENT }}>
            ⚡ Quick Items
          </h3>
          <div className="flex flex-col gap-2">
            {QUICK_ITEMS.map((item) => (
              <QuickItemButton key={item.name} item={item} selectedId={selectedId} showToast={showToast} />
            ))}
          </div>
        </div>

        {/* Main Content */}
        <div className="flex flex-col gap-6">
          {selectedId ? (
            <SessionDetails id={selectedId} onBack={() => setSelectedId(null)} showToast={showToast} onEdit={(session) => setEditingSession(session)} />
          ) : (
            <>
              <h2 className="text-lg font-semibold" style={{ color: "hsl(var(--foreground))" }}>
                Active Group Orders
              </h2>
              {isDemo ? (
                <BaseEmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Utensils} className="mt-8" />
              ) : isLoading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="glass-card p-6 animate-pulse">
                      <div className="h-4 rounded w-1/3 mb-4" style={{ background: "hsl(var(--foreground) / 0.05)" }} />
                      <div className="h-3 rounded w-2/3 mb-2" style={{ background: "hsl(var(--foreground) / 0.05)" }} />
                      <div className="h-8 rounded w-full" style={{ background: "hsl(var(--foreground) / 0.05)" }} />
                    </div>
                  ))}
                </div>
              ) : sessions && sessions.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {sessions.map((s) => (
                    <SessionCard key={s.id} session={s} onSelect={() => setSelectedId(s.id)} onEdit={s.hostId === user?.id ? (session) => setEditingSession(session) : undefined} />
                  ))}
                </div>
              ) : (
                <EmptyState onCreate={() => setShowCreate(true)} />
              )}
            </>
          )}
        </div>
      </div>

      {/* Create Modal */}
      <AnimatePresence>
        {showCreate && <CreateSessionModal onClose={() => setShowCreate(false)} showToast={showToast} />}
      </AnimatePresence>

      {/* Edit Modal */}
      <AnimatePresence>
        {editingSession && (
          <EditSessionModal
            session={editingSession}
            onClose={() => setEditingSession(null)}
            onSave={(data) => updateSessionMutation.mutate({ id: editingSession.id, ...data })}
            isPending={updateSessionMutation.isPending}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─── Quick Item Button ─── */
function QuickItemButton({ item, selectedId, showToast }: { item: { name: string; price: number }; selectedId: number | null; showToast: (m: string, t: "success" | "error") => void }) {
  const utils = trpc.useUtils();
  const joinMutation = trpc.eats.joinOrder.useMutation({
    onSuccess: (d) => { showToast(d.message, "success"); utils.eats.getActiveSessions.invalidate(); if (selectedId) utils.eats.getSessionDetails.invalidate({ id: selectedId }); },
    onError: (e) => showToast(e.message, "error"),
  });

  return (
    <button
      onClick={() => {
        if (!selectedId) { showToast("Select a group order first", "error"); return; }
        joinMutation.mutate({ sessionId: selectedId, itemName: item.name, price: item.price });
      }}
      disabled={joinMutation.isPending}
      className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm transition-all hover:scale-[1.02]"
      style={{ background: "hsl(var(--foreground) / 0.04)", border: "1px solid hsl(var(--foreground) / 0.06)" }}
    >
      <span style={{ color: "hsl(var(--foreground) / 0.8)" }}>{item.name}</span>
      <span className="font-semibold" style={{ color: ACCENT }}>{item.price} DH</span>
    </button>
  );
}

/* ─── Session Card ─── */
function SessionCard({ session, onSelect, onEdit }: { session: any; onSelect: () => void; onEdit?: (session: any) => void }) {
  const closesAt = session.closesAt ? new Date(session.closesAt) : null;
  const isExpired = closesAt ? closesAt < new Date() : false;
  const statusColor = session.status === "OPEN" && !isExpired ? "#55EFC4" : session.status === "LOCKED" ? "#FDCB6E" : "#E17055";

  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -4, boxShadow: `0 12px 40px ${ACCENT}26`, borderColor: ACCENT_BORDER }}
      onClick={onSelect}
      className="glass-card p-5 flex flex-col gap-3 cursor-pointer transition-all duration-300">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold" style={{ color: "hsl(var(--foreground))" }}>
          🍽️ {session.restaurantName}
        </h3>
        <div className="flex items-center gap-2">
          {onEdit && (
            <button onClick={(e) => { e.stopPropagation(); onEdit(session); }}
              className="p-1.5 rounded-lg hover:bg-slate-700/50 transition-colors"
              title="Edit session">
              <Pencil className="h-4 w-4 text-slate-400 hover:text-orange-500 transition-colors cursor-pointer" />
            </button>
          )}
          <span className="text-xs px-2 py-1 rounded-md font-medium"
            style={{ background: `${statusColor}15`, color: statusColor }}>
            {isExpired ? "EXPIRED" : session.status}
          </span>
        </div>
      </div>

      <Link to={`/profile/${session.host?.login}`} className="no-underline flex items-center gap-2 group/host" onClick={(e) => e.stopPropagation()}>
        {session.host?.avatarUrl ? (
          <img src={session.host.avatarUrl} alt="" className="w-6 h-6 rounded-full object-cover group-hover/host:ring-2 group-hover/host:ring-orange-500/40 transition-all" />
        ) : (
          <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white group-hover/host:ring-2 group-hover/host:ring-orange-500/40 transition-all"
            style={{ background: `linear-gradient(135deg, ${ACCENT}, #FB923C)` }}>
            {session.host?.login?.[0]?.toUpperCase() || "?"}
          </div>
        )}
        <span className="text-sm group-hover/host:text-orange-500 transition-colors" style={{ color: "hsl(var(--foreground) / 0.6)" }}>
          {session.host?.login || "Unknown"}
        </span>
      </Link>

      <div className="flex items-center justify-between" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
        <div className="flex items-center gap-1.5 text-xs">
          <Clock size={12} />
          <span>{closesAt ? format(closesAt, "h:mm a") : "—"}</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <Users size={12} />
          <span>{session.participantCount} joined</span>
        </div>
        <ChevronRight size={14} style={{ color: ACCENT }} />
      </div>
    </motion.div>
  );
}

/* ─── Session Details + Bill Splitter ─── */
function SessionDetails({ id, onBack, showToast, onEdit }: { id: number; onBack: () => void; showToast: (m: string, t: "success" | "error") => void; onEdit?: (session: any) => void }) {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data: session, isLoading } = trpc.eats.getSessionDetails.useQuery({ id });
  const [form, setForm] = useState({ itemName: "", price: "", notes: "" });

  const joinMutation = trpc.eats.joinOrder.useMutation({
    onSuccess: (d) => {
      showToast(d.message, "success");
      setForm({ itemName: "", price: "", notes: "" });
      utils.eats.getSessionDetails.invalidate({ id });
      utils.eats.getActiveSessions.invalidate();
    },
    onError: (e) => showToast(e.message, "error"),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.itemName || !form.price) return;
    joinMutation.mutate({ sessionId: id, itemName: form.itemName, price: parseFloat(form.price), notes: form.notes || undefined });
  };

  if (isLoading) return <div className="glass-card p-8 animate-pulse"><div className="h-6 rounded w-1/3 mb-4" style={{ background: "hsl(var(--foreground) / 0.05)" }} /></div>;
  if (!session) return <div className="glass-card p-8 text-center" style={{ color: "hsl(var(--foreground) / 0.5)" }}>Session not found</div>;

  const summary = session._summary;

  return (
    <div className="flex flex-col gap-5">
      <button onClick={onBack} className="flex items-center gap-1 text-sm w-fit transition-colors" style={{ color: ACCENT }}>
        ← Back to orders
      </button>

      {/* Session Header */}
      <div className="glass-card p-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-bold" style={{ color: "hsl(var(--foreground))" }}>🍽️ {session.restaurantName}</h2>
          <div className="flex items-center gap-2">
            {session.hostId === user?.id && (
              <button onClick={() => onEdit?.(session)}
                className="p-1.5 rounded-lg hover:bg-slate-700/50 transition-colors"
                title="Edit session">
                <Pencil className="h-4 w-4 text-slate-400 hover:text-orange-500 transition-colors cursor-pointer" />
              </button>
            )}
            <span className="text-xs px-2.5 py-1 rounded-md font-medium"
              style={{ background: session.status === "OPEN" ? "rgba(85,239,196,0.15)" : "rgba(253,203,110,0.15)", color: session.status === "OPEN" ? "#55EFC4" : "#FDCB6E" }}>
              {session.status}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3 text-sm" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          <span>Host: <strong style={{ color: "hsl(var(--foreground) / 0.8)" }}>{session.host?.login || "Unknown"}</strong></span>
          {session.menuUrl && (
            <a href={session.menuUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 underline" style={{ color: ACCENT }}>
              Menu <ExternalLink size={12} />
            </a>
          )}
        </div>
      </div>

      {/* Items List */}
      <div className="glass-card p-6">
        <h3 className="text-sm font-semibold uppercase tracking-wider mb-4" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Order Items ({session.items?.length || 0})
        </h3>
        {session.items && session.items.length > 0 ? (
          <div className="flex flex-col gap-2">
            {session.items.map((item: any) => (
              <div key={item.id} className="flex items-center justify-between px-3 py-2.5 rounded-xl"
                style={{ background: "hsl(var(--foreground) / 0.03)", border: "1px solid hsl(var(--foreground) / 0.05)" }}>
                <div className="flex items-center gap-2.5">
                  <Link to={`/profile/${item.user?.login}`} className="no-underline flex-shrink-0 group/iuser">
                    {item.user?.avatarUrl ? (
                      <img src={item.user.avatarUrl} alt="" className="w-6 h-6 rounded-full object-cover group-hover/iuser:ring-2 group-hover/iuser:ring-orange-500/40 transition-all" />
                    ) : (
                      <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white group-hover/iuser:ring-2 group-hover/iuser:ring-orange-500/40 transition-all"
                        style={{ background: `linear-gradient(135deg, ${ACCENT}, #FB923C)` }}>
                        {item.user?.login?.[0]?.toUpperCase() || "?"}
                      </div>
                    )}
                  </Link>
                  <div>
                    <span className="text-sm font-medium" style={{ color: "hsl(var(--foreground))" }}>{item.itemName}</span>
                    {item.notes && <p className="text-xs italic" style={{ color: "hsl(var(--foreground) / 0.4)" }}>{item.notes}</p>}
                  </div>
                </div>
                <span className="text-sm font-semibold" style={{ color: ACCENT }}>{Number(item.price).toFixed(2)} DH</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-center py-4" style={{ color: "hsl(var(--foreground) / 0.4)" }}>No items yet. Be the first!</p>
        )}
      </div>

      {/* Bill Summary */}
      <div className="glass-card p-6" style={{ border: `1px solid ${ACCENT_BORDER}` }}>
        <div className="flex items-center gap-2 mb-4">
          <Receipt size={18} color={ACCENT} />
          <h3 className="text-sm font-semibold uppercase tracking-wider" style={{ color: ACCENT }}>Bill Summary</h3>
        </div>
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex justify-between" style={{ color: "hsl(var(--foreground) / 0.6)" }}>
            <span>Subtotal</span><span>{summary.itemsTotal.toFixed(2)} DH</span>
          </div>
          <div className="flex justify-between" style={{ color: "hsl(var(--foreground) / 0.6)" }}>
            <span>Delivery Fee</span><span>{summary.deliveryFee.toFixed(2)} DH</span>
          </div>
          <div className="flex justify-between" style={{ color: "hsl(var(--foreground) / 0.6)" }}>
            <span>Participants</span><span>{summary.participantCount}</span>
          </div>
          <div className="h-px my-1" style={{ background: "hsl(var(--foreground) / 0.1)" }} />
          <div className="flex justify-between" style={{ color: "hsl(var(--foreground) / 0.6)" }}>
            <span>Delivery / Person</span><span>{summary.deliveryFeePerPerson.toFixed(2)} DH</span>
          </div>
          <div className="flex justify-between text-base font-bold mt-1" style={{ color: "hsl(var(--foreground))" }}>
            <span>Grand Total</span><span style={{ color: ACCENT }}>{summary.grandTotal.toFixed(2)} DH</span>
          </div>
        </div>
      </div>

      {/* Join Order Form */}
      {session.status === "OPEN" && (
        <form onSubmit={handleSubmit} className="glass-card p-6">
          <h3 className="text-sm font-semibold uppercase tracking-wider mb-4" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
            Add Your Item
          </h3>
          <div className="flex flex-col gap-3">
            <input type="text" placeholder="Item name" value={form.itemName} onChange={(e) => setForm({ ...form, itemName: e.target.value })}
              className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }} />
            <input type="number" step="0.01" min="0" placeholder="Price (DH)" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })}
              className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }} />
            <input type="text" placeholder="Notes (e.g. no onions)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }} />
            <button type="submit" disabled={joinMutation.isPending || !form.itemName || !form.price}
              className="w-full h-11 rounded-xl text-sm font-medium transition-all hover:shadow-lg disabled:opacity-40"
              style={{ background: ACCENT, color: "#fff" }}>
              {joinMutation.isPending ? "Adding..." : "Add to Order"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/* ─── Empty State ─── */
function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-20">
      <div className="w-20 h-20 rounded-full flex items-center justify-center mb-4" style={{ background: ACCENT_BG }}>
        <UtensilsCrossed size={40} color={`${ACCENT}88`} />
      </div>
      <h3 className="text-lg font-medium mb-2" style={{ color: "hsl(var(--foreground))" }}>No active orders</h3>
      <p className="text-sm mb-6 text-center" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
        Start a group order and split the delivery fee with classmates!
      </p>
      <button onClick={onCreate} className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm transition-all hover:shadow-lg"
        style={{ background: ACCENT, color: "#fff" }}>
        <Plus size={18} /> Start Group Order
      </button>
    </div>
  );
}

/* ─── Edit Session Modal ─── */
function EditSessionModal({ session, onClose, onSave, isPending }: {
  session: any;
  onClose: () => void;
  onSave: (data: any) => void;
  isPending: boolean;
}) {
  const formatDateForInput = (date: any) => {
    if (!date) return "";
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return "";
      const pad = (n: number) => n.toString().padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch { return ""; }
  };

  const [form, setForm] = useState({
    restaurantName: session.restaurantName || "",
    menuUrl: session.menuUrl || "",
    deliveryFee: session.deliveryFee?.toString() || "0",
    closesAt: formatDateForInput(session.closesAt),
  });
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const data: any = {};
    if (form.restaurantName !== session.restaurantName) data.restaurantName = form.restaurantName;
    if (form.menuUrl !== (session.menuUrl || "")) data.menuUrl = form.menuUrl || undefined;
    const fee = parseInt(form.deliveryFee) || 0;
    if (fee !== session.deliveryFee) data.deliveryFee = fee;
    if (form.closesAt !== formatDateForInput(session.closesAt)) {
      const closesAtDate = new Date(form.closesAt);
      if (isNaN(closesAtDate.getTime()) || closesAtDate <= new Date()) {
        setFormError("Closing time must be in the future.");
        return;
      }
      data.closesAt = closesAtDate.toISOString();
    }
    if (Object.keys(data).length === 0) { onClose(); return; }
    onSave(data);
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xl"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        className="glass-modal w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-bold text-foreground">Edit Session</h2>
          <button onClick={onClose} className="text-foreground/40 hover:text-foreground transition-colors"><X size={20} /></button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <input type="text" value={form.restaurantName} onChange={(e) => setForm({ ...form, restaurantName: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
            placeholder="Restaurant Name" />
          <input type="url" value={form.menuUrl} onChange={(e) => setForm({ ...form, menuUrl: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
            placeholder="Menu URL (optional)" />
          <input type="number" min="0" value={form.deliveryFee} onChange={(e) => setForm({ ...form, deliveryFee: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
            placeholder="Delivery Fee (DH)" />
          <input type="datetime-local" value={form.closesAt} onChange={(e) => setForm({ ...form, closesAt: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)", colorScheme: "dark" }} />
          {formError && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm"
              style={{ background: "rgba(225,112,85,0.12)", border: "1px solid rgba(225,112,85,0.3)", color: "#E17055" }}>
              <AlertCircle size={14} /><span>{formError}</span>
            </div>
          )}
          <button type="submit" disabled={isPending}
            className="w-full h-11 rounded-xl text-sm font-medium transition-all disabled:opacity-40"
            style={{ background: ACCENT, color: "#fff" }}>
            {isPending ? "Saving..." : "Save Changes"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}

/* ─── Create Session Modal ─── */
function CreateSessionModal({ onClose, showToast }: { onClose: () => void; showToast: (m: string, t: "success" | "error") => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState({ restaurantName: "", menuUrl: "", deliveryFee: "0", closesAt: "" });
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = trpc.eats.createSession.useMutation({
    onSuccess: () => { showToast("Group order created!", "success"); utils.eats.getActiveSessions.invalidate(); onClose(); },
    onError: (e) => setFormError(e.message),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.restaurantName || !form.closesAt) { setFormError("Restaurant name and closing time are required."); return; }
    const closesAtDate = new Date(form.closesAt);
    if (isNaN(closesAtDate.getTime()) || closesAtDate <= new Date()) { setFormError("Closing time must be in the future."); return; }
    createMutation.mutate({
      restaurantName: form.restaurantName,
      menuUrl: form.menuUrl || undefined,
      deliveryFee: parseInt(form.deliveryFee) || 0,
      closesAt: closesAtDate.toISOString(),
    });
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.7)", backdropFilter: "blur(8px)" }} onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        className="relative w-full max-w-md bg-slate-950/65 backdrop-blur-xl border border-slate-800/80 rounded-3xl p-6 shadow-[0_20px_50px_rgba(0,0,0,0.5)] flex flex-col"
        onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-slate-400">
            Start Group Order
          </h2>
          <button onClick={onClose} className="text-slate-500 hover:text-white transition-colors duration-200">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          {/* Restaurant Name */}
          <div>
            <label className="text-xs font-semibold text-orange-400/80 uppercase tracking-wider mb-2 block">
              Restaurant Name *
            </label>
            <div className="relative">
              <Utensils className="absolute left-4 top-3.5 h-5 w-5" style={{ color: "#64748B" }} />
              <input type="text" value={form.restaurantName}
                onChange={(e) => setForm({ ...form, restaurantName: e.target.value })}
                className="w-full bg-slate-900/50 border border-slate-700/50 rounded-xl pl-11 pr-4 py-3 text-slate-100 placeholder-slate-500 outline-none transition-all duration-300 focus:border-orange-500/60 focus:bg-slate-900/80 focus:shadow-[0_0_15px_rgba(249,115,22,0.1)]"
                placeholder="e.g. Café Central" />
            </div>
          </div>

          {/* Menu URL */}
          <div>
            <label className="text-xs font-semibold text-orange-400/80 uppercase tracking-wider mb-2 block">
              Menu URL
            </label>
            <div className="relative">
              <Link2 className="absolute left-4 top-3.5 h-5 w-5" style={{ color: "#64748B" }} />
              <input type="url" value={form.menuUrl}
                onChange={(e) => setForm({ ...form, menuUrl: e.target.value })}
                className="w-full bg-slate-900/50 border border-slate-700/50 rounded-xl pl-11 pr-4 py-3 text-slate-100 placeholder-slate-500 outline-none transition-all duration-300 focus:border-orange-500/60 focus:bg-slate-900/80 focus:shadow-[0_0_15px_rgba(249,115,22,0.1)]"
                placeholder="https://menulink.com" />
            </div>
          </div>

          {/* Delivery Fee */}
          <div>
            <label className="text-xs font-semibold text-orange-400/80 uppercase tracking-wider mb-2 block">
              Delivery Fee (DH)
            </label>
            <div className="relative">
              <DollarSign className="absolute left-4 top-3.5 h-5 w-5" style={{ color: "#64748B" }} />
              <input type="number" min="0" value={form.deliveryFee}
                onChange={(e) => setForm({ ...form, deliveryFee: e.target.value })}
                className="w-full bg-slate-900/50 border border-slate-700/50 rounded-xl pl-11 pr-4 py-3 text-slate-100 placeholder-slate-500 outline-none transition-all duration-300 focus:border-orange-500/60 focus:bg-slate-900/80 focus:shadow-[0_0_15px_rgba(249,115,22,0.1)]"
                placeholder="0" />
            </div>
          </div>

          {/* Closes At */}
          <div>
            <label className="text-xs font-semibold text-orange-400/80 uppercase tracking-wider mb-2 block">
              Closes At *
            </label>
            <div className="relative">
              <Clock className="absolute left-4 top-3.5 h-5 w-5" style={{ color: "#64748B" }} />
              <input type="datetime-local" value={form.closesAt}
                onChange={(e) => setForm({ ...form, closesAt: e.target.value })}
                className="w-full bg-slate-900/50 border border-slate-700/50 rounded-xl pl-11 pr-4 py-3 text-slate-100 placeholder-slate-500 outline-none transition-all duration-300 focus:border-orange-500/60 focus:bg-slate-900/80 focus:shadow-[0_0_15px_rgba(249,115,22,0.1)]"
                style={{ colorScheme: "dark" }} />
            </div>
          </div>

          {/* Error */}
          {formError && (
            <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm"
              style={{ background: "rgba(225,112,85,0.12)", border: "1px solid rgba(225,112,85,0.3)", color: "#E17055" }}>
              <AlertCircle size={14} /><span>{formError}</span>
            </div>
          )}

          {/* Submit Button */}
          <button type="submit" disabled={createMutation.isPending || !form.restaurantName || !form.closesAt}
            className="w-full mt-1 py-3.5 px-4 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold rounded-xl shadow-lg shadow-orange-500/20 hover:shadow-orange-600/30 active:scale-[0.98] transition-all duration-300 flex items-center justify-center gap-2 text-sm uppercase tracking-wider disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100">
            {createMutation.isPending ? (
              <>
                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                Creating...
              </>
            ) : (
              <>
                <Plus size={18} />
                Create Order
              </>
            )}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}
