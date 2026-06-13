import { useState } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { motion, AnimatePresence } from "framer-motion";
import { Car, ArrowRight, Clock, MapPin, Plus, Minus, X, Pencil, CircleCheck as CheckCircle2, Users, CircleAlert as AlertCircle, Bike, ExternalLink } from "lucide-react";
import { format } from "date-fns";
import { useTheme } from "@/components/ThemeProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState as BaseEmptyState } from "@/components/EmptyState";

type FilterType = "all" | "aller" | "retour" | "mine";

export default function Transit() {
  return (
    <ErrorBoundary>
      <TransitComponent />
    </ErrorBoundary>
  );
}

function TransitComponent() {
  const { user } = useAuth();
  const [filter, setFilter] = useState<FilterType>("all");
  const [showCreate, setShowCreate] = useState(false);
  const [editingPost, setEditingPost] = useState<any | null>(null);
  const [viewingBookingsPost, setViewingBookingsPost] = useState<any | null>(null);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  const utils = trpc.useUtils();

  const queryInput =
    filter === "mine" ? { mine: true } : filter !== "all" ? { direction: filter as "aller" | "retour" } : {};

  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: posts, isLoading } = trpc.transit.list.useQuery(queryInput, { enabled: !isDemo });
  const bookMutation = trpc.transit.book.useMutation({
    onSuccess: (data) => {
      setToast({ message: data.message, type: "success" });
      utils.transit.list.invalidate();
      setTimeout(() => setToast(null), 3000);
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
      setTimeout(() => setToast(null), 3000);
    },
  });
  const cancelBookingMutation = trpc.transit.cancelBooking.useMutation({
    onSuccess: () => {
      setToast({ message: "Booking cancelled", type: "success" });
      utils.transit.list.invalidate();
      setTimeout(() => setToast(null), 3000);
    },
  });
  const updateMutation = trpc.transit.update.useMutation({
    onSuccess: () => {
      utils.transit.list.invalidate();
      setEditingPost(null);
      setToast({ message: "Ride updated!", type: "success" });
      setTimeout(() => setToast(null), 3000);
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
      setTimeout(() => setToast(null), 3000);
    },
  });

  const formatDepartureTime = (time: any) => {
    if (!time) return "Invalid Date";
    try {
      const d = new Date(time);
      if (isNaN(d.getTime())) return "Invalid Date";
      return format(d, "MMM d, yyyy h:mm a");
    } catch {
      return "Invalid Date";
    }
  };

  const getSeatCount = (post: typeof posts extends (infer T)[] | undefined ? T : never) => {
    if (!post) return 0;
    return post._count?.bookings ?? post.bookings?.length ?? 0;
  };

  const hasBooked = (post: typeof posts extends (infer T)[] | undefined ? T : never) => {
    if (!post) return false;
    return post.bookings?.some((b) => b.userId === user?.id) ?? false;
  };

  const isOwner = (post: typeof posts extends (infer T)[] | undefined ? T : never) => {
    if (!post) return false;
    return post.userId === user?.id;
  };

  return (
    <div className="min-h-screen px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 right-6 z-50 glass-card px-4 py-3 flex items-center gap-2"
            style={{ borderLeft: `3px solid ${toast.type === "success" ? "#55EFC4" : "#E17055"}` }}
          >
            {toast.type === "success" ? <CheckCircle2 size={16} color="#55EFC4" /> : <AlertCircle size={16} color="#E17055" />}
            <span className="text-sm" style={{ color: "hsl(var(--foreground))" }}>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Breadcrumb + Header */}
      <div className="mb-8">
        <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
          <Link to="/hub" className="transition-colors" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
          <span className="mx-2">/</span>
          <span>Transit</span>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold module-header-border-transit pl-4" style={{ color: "hsl(var(--foreground))" }}>
              Nexus Transit
            </h1>
            <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
              Find or offer rides to Zone 01 Oujda
            </p>
          </div>
          <button
            onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm transition-all hover:shadow-lg"
            style={{ background: "#00CEC9", color: "#0A0A0F" }}
          >
            <Plus size={18} />
            Offer a Ride
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2 mb-6">
        {(["all", "aller", "retour", "mine"] as FilterType[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`filter-pill ${filter === f ? "active-transit" : ""}`}
          >
            {f === "all" ? "All" : f === "aller" ? "Aller to Campus" : f === "retour" ? "Retour from Campus" : "My Rides"}
          </button>
        ))}
      </div>

      {/* Ride Cards Grid */}
      {isDemo ? (
        <BaseEmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Car} className="my-12" />
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[280px]" />
          ))}
        </div>
      ) : posts && posts.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {posts.map((post) => {
            const seatCount = getSeatCount(post);
            const seatsLeft = (post.seats ?? 4) - seatCount;
            const isFull = post.status === "full" || seatsLeft <= 0;
            const isCancelled = post.status === "cancelled";
            
            const departureDate = post.departureTime ? new Date(post.departureTime) : null;
            const isPast = departureDate && !isNaN(departureDate.getTime()) ? departureDate < new Date() : false;
            
            const userBooked = hasBooked(post);
            const userIsOwner = isOwner(post);

            return (
              <motion.div
                key={post.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={{ y: -4, boxShadow: "0 12px 40px rgba(0, 206, 201, 0.15)", borderColor: "rgba(0, 206, 201, 0.4)" }}
                className="glass-card p-6 flex flex-col gap-4 transition-all duration-300"
              >
                {/* Top row */}
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase px-3 py-1 rounded-md"
                    style={{ background: "rgba(0,206,201,0.15)", color: "#00CEC9" }}>
                    {post.direction}
                  </span>
                  <div className="flex items-center gap-2">
                    {userIsOwner && (
                      <button onClick={(e) => { e.stopPropagation(); setEditingPost(post); }}
                        className="p-1.5 rounded-lg hover:bg-slate-700/50 transition-colors"
                        title="Edit ride">
                        <Pencil className="h-4 w-4 text-slate-400 hover:text-orange-500 transition-colors cursor-pointer" />
                      </button>
                    )}
                    <span className={`text-xs px-2 py-1 rounded-md ${isFull ? "text-amber-400" : isCancelled ? "text-red-400" : "text-emerald-400"}`}
                      style={{ background: isFull ? "rgba(253,203,110,0.1)" : isCancelled ? "rgba(239,68,68,0.1)" : "rgba(52,211,153,0.1)" }}>
                      {isFull ? "Full" : isCancelled ? "Cancelled" : "Open"}
                    </span>
                  </div>
                </div>

                {/* Route */}
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium" style={{ color: "hsl(var(--foreground))" }}>{post.fromLocation}</span>
                  <ArrowRight size={14} color="#00CEC9" />
                  <span className="text-sm font-medium" style={{ color: "hsl(var(--foreground))" }}>{post.toLocation}</span>
                </div>

                {/* Details */}
                <div className="flex flex-col gap-2" style={{ color: "hsl(var(--foreground) / 0.6)" }}>
                  <div className="flex items-center gap-2 text-sm">
                    <Clock size={14} />
                    <span>{formatDepartureTime(post.departureTime)}</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <MapPin size={14} />
                    <span>{post.meetingPoint}</span>
                  </div>
                </div>

                {/* Driver */}
                <Link to={`/profile/${post.user?.login}`} className="no-underline flex items-center gap-2 group/driver">
                  {post.user?.avatarUrl ? (
                    <img src={post.user.avatarUrl} alt={post.user?.login || "Driver"} className="w-7 h-7 rounded-full object-cover group-hover/driver:ring-2 group-hover/driver:ring-cyan-500/40 transition-all" />
                  ) : (
                    <div className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold text-white group-hover/driver:ring-2 group-hover/driver:ring-cyan-500/40 transition-all"
                      style={{ background: "linear-gradient(135deg, #6C5CE7, #A29BFE)" }}>
                      {post.user?.login?.[0]?.toUpperCase() || "?"}
                    </div>
                  )}
                  <span className="text-sm group-hover/driver:text-cyan-500 transition-colors" style={{ color: "hsl(var(--foreground) / 0.7)" }}>
                    {post.user?.login || "Unknown"}
                  </span>
                </Link>

                {/* Passengers */}
                <div className="flex items-center gap-2">
                  <Users size={14} color="hsl(var(--foreground) / 0.5)" />
                  <div className="flex -space-x-2">
                    {Array.from({ length: post.seats ?? 4 }).map((_, i) => {
                      const b = post.bookings?.[i];
                      if (b) {
                        return b.user?.avatarUrl ? (
                          <img key={i} src={b.user.avatarUrl} alt={b.user?.login || "User"} className="w-6 h-6 rounded-full border-2 object-cover" style={{ borderColor: "hsl(var(--background))" }} />
                        ) : (
                          <div key={i} className="w-6 h-6 rounded-full border-2 flex items-center justify-center text-[10px] font-semibold text-white"
                            style={{ background: "linear-gradient(135deg, #6C5CE7, #A29BFE)", borderColor: "hsl(var(--background))" }}>
                            {b.user?.login?.[0]?.toUpperCase() || "?"}
                          </div>
                        );
                      }
                      return (
                        <div key={i} className="w-6 h-6 rounded-full border-2 border-dashed flex items-center justify-center"
                          style={{ borderColor: "hsl(var(--foreground) / 0.2)", background: "hsl(var(--foreground) / 0.02)" }}>
                        </div>
                      );
                    })}
                  </div>
                  <span className="text-xs ml-1" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
                    {seatCount}/{post.seats ?? 4}
                  </span>
                </div>

                {/* Seats & Action */}
                <div className="mt-auto pt-3" style={{ borderTop: "1px solid hsl(var(--foreground) / 0.06)" }}>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-medium" style={{ color: isFull ? "#FDCB6E" : seatsLeft <= 1 ? "#E17055" : "hsl(var(--foreground) / 0.7)" }}>
                      {isFull ? "FULL" : isCancelled ? "Cancelled" : isPast ? "Departed" : `${seatsLeft} seat${seatsLeft !== 1 ? "s" : ""} left`}
                    </span>
                  </div>

                  {userIsOwner ? (
                    <button
                      onClick={() => setViewingBookingsPost(post)}
                      className="w-full h-10 rounded-xl text-sm font-medium transition-all hover:opacity-80 flex items-center justify-center gap-2"
                      style={{ background: "rgba(0,206,201,0.15)", color: "#00CEC9", border: "1px solid rgba(0,206,201,0.3)" }}
                    >
                      <Users size={16} /> Manage Bookings
                    </button>
                  ) : userBooked ? (
                    <button
                      onClick={() => cancelBookingMutation.mutate({ postId: post.id })}
                      className="w-full h-10 rounded-xl text-sm font-medium transition-all hover:opacity-80"
                      style={{ background: "rgba(239,68,68,0.15)", color: "#ef4444", border: "1px solid rgba(239,68,68,0.3)" }}
                    >
                      Cancel Booking
                    </button>
                  ) : (
                    <button
                      onClick={() => bookMutation.mutate({ postId: post.id })}
                      disabled={isFull || isCancelled || isPast || bookMutation.isPending}
                      className="w-full h-10 rounded-xl text-sm font-medium transition-all hover:shadow-lg disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ background: "#00CEC9", color: "#0A0A0F" }}
                    >
                      {bookMutation.isPending ? "Booking..." : isFull ? "Full" : isPast ? "Departed" : "Book Seat"}
                    </button>
                  )}
                </div>

                {post.notes && (
                  <p className="text-xs italic" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
                    {post.notes}
                  </p>
                )}
              </motion.div>
            );
          })}
        </div>
      ) : (
        <EmptyState onCreate={() => setShowCreate(true)} />
      )}

      {/* Create Modal */}
      <AnimatePresence>
        {showCreate && <CreateRideModal onClose={() => setShowCreate(false)} activeFilterInput={queryInput} />}
      </AnimatePresence>

      {/* Edit Modal */}
      <AnimatePresence>
        {editingPost && (
          <EditRideModal
            post={editingPost}
            onClose={() => setEditingPost(null)}
            onSave={(data) => updateMutation.mutate({ id: editingPost.id, ...data })}
            isPending={updateMutation.isPending}
          />
        )}
        {viewingBookingsPost && (
          <ManageBookingsModal
            title="Ride Bookings"
            usersList={viewingBookingsPost.bookings?.map((b: any) => b.user).filter(Boolean) || []}
            onClose={() => setViewingBookingsPost(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
 
function ManageBookingsModal({
  onClose,
  title,
  usersList,
}: {
  onClose: () => void;
  title: string;
  usersList: { id: number; login: string; avatarUrl: string | null }[];
}) {
  const formatFullName = (login: string) => {
    return login
      .split(".")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  };
 
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xl"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.95, opacity: 0, y: 20 }}
        className="w-full max-w-md p-6 rounded-3xl bg-slate-900/60 backdrop-blur-2xl border border-white/10 shadow-2xl text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6 border-b border-white/10 pb-4">
          <h2 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-slate-400">
            {title}
          </h2>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors p-1 rounded-full hover:bg-white/5"
          >
            <X size={20} />
          </button>
        </div>
 
        <div className="flex flex-col gap-3 max-h-[300px] overflow-y-auto pr-1">
          {usersList.length > 0 ? (
            usersList.map((usr) => (
              <Link
                key={usr.id}
                to={`/profile/${usr.login}`}
                className="flex items-center justify-between p-3 rounded-2xl bg-white/5 border border-white/5 hover:border-white/10 hover:bg-white/10 transition-all group no-underline text-white"
              >
                <div className="flex items-center gap-3">
                  {usr.avatarUrl ? (
                    <img
                      src={usr.avatarUrl}
                      alt={usr.login}
                      className="w-10 h-10 rounded-full object-cover border border-white/10 group-hover:scale-105 transition-transform"
                    />
                  ) : (
                    <div
                      className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold bg-gradient-to-br from-cyan-500 to-indigo-500 border border-white/10 group-hover:scale-105 transition-transform"
                    >
                      {usr.login[0]?.toUpperCase()}
                    </div>
                  )}
                  <div className="text-left">
                    <div className="font-semibold text-sm group-hover:text-cyan-400 transition-colors">
                      {formatFullName(usr.login)}
                    </div>
                    <div className="text-xs text-slate-400">
                      @{usr.login}
                    </div>
                  </div>
                </div>
                <ExternalLink size={14} className="text-slate-500 group-hover:text-white transition-colors" />
              </Link>
            ))
          ) : (
            <div className="flex flex-col items-center justify-center py-10 text-center text-slate-400">
              <Users size={36} className="text-slate-600 mb-2" />
              <p className="text-sm font-medium">No spots booked yet</p>
              <p className="text-xs text-slate-500">Waiting for participants...</p>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

function EditRideModal({ post, onClose, onSave, isPending }: {
  post: any;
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
    direction: post.direction || "aller",
    fromLocation: post.fromLocation || "",
    toLocation: post.toLocation || "",
    departureTime: formatDateForInput(post.departureTime),
    meetingPoint: post.meetingPoint || "",
    notes: post.notes || "",
    vehicleType: post.vehicleType || "car",
    seats: post.seats || 4,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const data: any = {};
    if (form.direction !== post.direction) data.direction = form.direction;
    if (form.fromLocation !== post.fromLocation) data.fromLocation = form.fromLocation;
    if (form.toLocation !== post.toLocation) data.toLocation = form.toLocation;
    if (form.departureTime !== formatDateForInput(post.departureTime)) {
      try { data.departureTime = new Date(form.departureTime).toISOString(); } catch {}
    }
    if (form.meetingPoint !== post.meetingPoint) data.meetingPoint = form.meetingPoint;
    if (form.notes !== (post.notes || "")) data.notes = form.notes;
    if (form.vehicleType !== post.vehicleType) data.vehicleType = form.vehicleType;
    if (form.seats !== post.seats) data.seats = form.seats;
    if (Object.keys(data).length === 0) { onClose(); return; }
    onSave(data);
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xl"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        className="glass-modal w-full max-w-lg max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-semibold text-foreground">Edit Ride</h2>
          <button onClick={onClose} className="text-foreground/40 hover:text-foreground transition-colors"><X size={20} /></button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex gap-2">
            {(["aller", "retour"] as const).map((d) => (
              <button key={d} type="button" onClick={() => setForm({ ...form, direction: d })}
                className="flex-1 h-10 rounded-lg text-sm font-medium transition-all"
                style={{
                  background: form.direction === d ? "rgba(0,206,201,0.2)" : "hsl(var(--foreground) / 0.06)",
                  border: `1px solid ${form.direction === d ? "rgba(0,206,201,0.4)" : "hsl(var(--foreground) / 0.08)"}`,
                  color: form.direction === d ? "#00CEC9" : "hsl(var(--foreground) / 0.6)",
                }}>{d === "aller" ? "To Campus" : "From Campus"}</button>
            ))}
          </div>
          <input type="text" value={form.fromLocation} onChange={(e) => setForm({ ...form, fromLocation: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
            placeholder="From" />
          <input type="text" value={form.toLocation} onChange={(e) => setForm({ ...form, toLocation: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
            placeholder="To" />
          <input type="datetime-local" value={form.departureTime} onChange={(e) => setForm({ ...form, departureTime: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)", colorScheme: "dark" }} />
          <input type="text" value={form.meetingPoint} onChange={(e) => setForm({ ...form, meetingPoint: e.target.value })}
            className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
            placeholder="Meeting Point" />
          <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
            className="w-full h-20 rounded-lg px-3 py-2 text-sm text-foreground outline-none resize-none"
            style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
            placeholder="Notes" />
          <div className="flex gap-2">
            {(["car", "moto"] as const).map((v) => (
              <button key={v} type="button" onClick={() => setForm({ ...form, vehicleType: v, seats: v === "moto" ? 1 : form.seats })}
                className="flex-1 h-10 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-1"
                style={{
                  background: form.vehicleType === v ? "rgba(0,206,201,0.2)" : "hsl(var(--foreground) / 0.06)",
                  border: `1px solid ${form.vehicleType === v ? "rgba(0,206,201,0.4)" : "hsl(var(--foreground) / 0.08)"}`,
                  color: form.vehicleType === v ? "#00CEC9" : "hsl(var(--foreground) / 0.6)",
                }}>{v === "car" ? <>&#128663; Car</> : <>&#128690; Moto</>}</button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Seats:</span>
            <button type="button" disabled={form.vehicleType === "moto" || form.seats <= 1}
              onClick={() => setForm({ ...form, seats: Math.max(1, form.seats - 1) })}
              className="w-8 h-8 flex items-center justify-center rounded-md" style={{ background: "hsl(var(--foreground) / 0.06)" }}><Minus size={14} /></button>
            <span className="text-sm font-semibold w-6 text-center" style={{ color: "hsl(var(--foreground))" }}>{form.seats}</span>
            <button type="button" disabled={form.vehicleType === "moto" || form.seats >= 4}
              onClick={() => setForm({ ...form, seats: Math.min(4, form.seats + 1) })}
              className="w-8 h-8 flex items-center justify-center rounded-md" style={{ background: "hsl(var(--foreground) / 0.06)" }}><Plus size={14} /></button>
          </div>
          <button type="submit" disabled={isPending}
            className="w-full h-11 rounded-xl text-sm font-medium transition-all disabled:opacity-40"
            style={{ background: "#00CEC9", color: "#0A0A0F" }}>
            {isPending ? "Saving..." : "Save Changes"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <BaseEmptyState
      title="No rides yet"
      description="Be the first to offer a ride and help your classmates get to campus!"
      icon={Car}
      className="my-12"
    >
      <button
        onClick={onCreate}
        className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm transition-all hover:shadow-lg"
        style={{ background: "#00CEC9", color: "#0A0A0F" }}
      >
        <Plus size={18} />
        Offer a Ride
      </button>
    </BaseEmptyState>
  );
}

function CreateRideModal({ onClose, activeFilterInput }: { onClose: () => void, activeFilterInput: any }) {
  const utils = trpc.useUtils();
  const { user } = useAuth();
  const { theme } = useTheme();
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    direction: "aller" as "aller" | "retour",
    fromLocation: "",
    toLocation: "",
    departureTime: "",
    meetingPoint: "",
    notes: "",
    vehicleType: "car" as "car" | "moto",
    seats: 4,
  });

  const createMutation = trpc.transit.create.useMutation({
    onMutate: async (newRide) => {
      await utils.transit.list.cancel();
      const previousPosts = utils.transit.list.getData(activeFilterInput);
      
      if (previousPosts && user) {
        const matchesFilter =
          !activeFilterInput ||
          Object.keys(activeFilterInput).length === 0 ||
          (activeFilterInput.mine === true) ||
          (activeFilterInput.direction === newRide.direction);

        if (matchesFilter) {
          const optimisticPost = {
            id: Date.now(),
            userId: user?.id,
            direction: newRide.direction,
            fromLocation: newRide.fromLocation,
            toLocation: newRide.toLocation,
            departureTime: new Date(newRide.departureTime),
            meetingPoint: newRide.meetingPoint,
            notes: newRide.notes || null,
            vehicleType: newRide.vehicleType,
            seats: newRide.seats,
            status: "open" as const,
            createdAt: new Date(),
            updatedAt: new Date(),
            user: user ? { ...user, avatarUrl: user.avatarUrl || null } : null,
            bookings: [],
            _count: { bookings: 0 },
          };
          
          utils.transit.list.setData(activeFilterInput, [optimisticPost, ...previousPosts]);
        }
      }
      return { previousPosts };
    },
    onError: (err, _, context) => {
      if (context?.previousPosts) {
        utils.transit.list.setData(activeFilterInput, context.previousPosts);
      }
      setFormError(err.message || "Failed to create ride. Please try again.");
    },
    onSettled: () => {
      utils.transit.list.invalidate();
    },
    onSuccess: () => {
      onClose();
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.fromLocation || !form.toLocation || !form.departureTime || !form.meetingPoint) {
      setFormError("Please fill in all required fields.");
      return;
    }
    
    let isoTime: string;
    try {
      const parsedDate = new Date(form.departureTime);
      if (isNaN(parsedDate.getTime())) {
        setFormError("Please enter a valid departure time.");
        return;
      }
      isoTime = parsedDate.toISOString();
    } catch {
      setFormError("Please enter a valid departure time.");
      return;
    }
    
    createMutation.mutate({ ...form, departureTime: isoTime });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(8px)" }}
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        className="glass-modal relative w-full max-w-lg flex flex-col max-h-[85vh] sm:max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 sm:p-6 border-b border-slate-700/50 shrink-0">
          <h2 className="text-xl font-semibold text-foreground">Offer a Ride</h2>
          <button onClick={onClose} className="text-foreground/40 hover:text-foreground transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar flex flex-col gap-4">
          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Direction</label>
            <div className="flex gap-2">
              {(["aller", "retour"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setForm({ ...form, direction: d })}
                  className="flex-1 h-10 rounded-lg text-sm font-medium transition-all"
                  style={{
                    background: form.direction === d ? "rgba(0,206,201,0.2)" : "hsl(var(--foreground) / 0.06)",
                    border: `1px solid ${form.direction === d ? "rgba(0,206,201,0.4)" : "hsl(var(--foreground) / 0.08)"}`,
                    color: form.direction === d ? "#00CEC9" : "hsl(var(--foreground) / 0.6)",
                  }}
                >
                  {d === "aller" ? "To Campus" : "From Campus"}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>From Location</label>
            <input
              type="text"
              value={form.fromLocation}
              onChange={(e) => setForm({ ...form, fromLocation: e.target.value })}
              className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none focus:ring-2"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
              placeholder={form.direction === "aller" ? "Your starting point" : "Zone 01 Oujda"}
            />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>To Location</label>
            <input
              type="text"
              value={form.toLocation}
              onChange={(e) => setForm({ ...form, toLocation: e.target.value })}
              className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none focus:ring-2"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
              placeholder={form.direction === "aller" ? "Zone 01 Oujda" : "Your destination"}
            />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Departure Time</label>
            <input
              type="datetime-local"
              value={form.departureTime}
              onChange={(e) => setForm({ ...form, departureTime: e.target.value })}
              className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none focus:ring-2"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)", colorScheme: theme === "dark" ? "dark" : "light" }}
            />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Meeting Point</label>
            <input
              type="text"
              value={form.meetingPoint}
              onChange={(e) => setForm({ ...form, meetingPoint: e.target.value })}
              className="w-full h-10 rounded-lg px-3 text-sm text-foreground outline-none focus:ring-2"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
              placeholder="Where to meet"
            />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Notes (optional)</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full h-20 rounded-lg px-3 py-2 text-sm text-foreground outline-none focus:ring-2 resize-none"
              style={{ background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" }}
              placeholder="Any additional info..."
            />
          </div>

          <div className="flex gap-4">
            <div className="flex-1">
              <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Vehicle Type</label>
              <div className="flex gap-2">
                {(["car", "moto"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setForm(prev => ({
                        ...prev,
                        vehicleType: v,
                        seats: v === "moto" ? 1 : (prev.vehicleType === "moto" ? 4 : prev.seats)
                      }));
                    }}
                    className="flex-1 h-10 flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-all"
                    style={{
                      background: form.vehicleType === v ? "rgba(0,206,201,0.2)" : "hsl(var(--foreground) / 0.06)",
                      border: `1px solid ${form.vehicleType === v ? "rgba(0,206,201,0.4)" : "hsl(var(--foreground) / 0.08)"}`,
                      color: form.vehicleType === v ? "#00CEC9" : "hsl(var(--foreground) / 0.6)",
                    }}
                  >
                    {v === "car" ? <Car size={16} /> : <Bike size={16} />}
                    <span className="capitalize">{v}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="w-32">
              <label className="text-sm font-medium mb-2 flex items-center gap-1" style={{ color: "hsl(var(--foreground) / 0.7)" }}>
                <Users size={14} /> Seats
              </label>
              <div 
                className="flex items-center justify-between h-10 rounded-lg px-1 transition-all"
                style={{ 
                  background: form.vehicleType === "moto" ? "transparent" : "hsl(var(--foreground) / 0.04)", 
                  border: "1px solid hsl(var(--foreground) / 0.08)",
                  opacity: form.vehicleType === "moto" ? 0.6 : 1
                }}
              >
                <button
                  type="button"
                  disabled={form.vehicleType === "moto" || form.seats <= 1}
                  onClick={() => setForm({ ...form, seats: Math.max(1, form.seats - 1) })}
                  className="w-8 h-8 flex items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed"
                  style={{ background: form.vehicleType === "moto" || form.seats <= 1 ? "transparent" : "hsl(var(--foreground) / 0.05)" }}
                >
                  <Minus size={14} style={{ opacity: form.vehicleType === "moto" || form.seats <= 1 ? 0.3 : 0.8 }} />
                </button>
                
                <span className="text-sm font-semibold w-6 text-center" style={{ color: "hsl(var(--foreground))" }}>
                  {form.seats}
                </span>
                
                <button
                  type="button"
                  disabled={form.vehicleType === "moto" || form.seats >= 4}
                  onClick={() => setForm({ ...form, seats: Math.min(4, form.seats + 1) })}
                  className="w-8 h-8 flex items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed"
                  style={{ background: form.vehicleType === "moto" || form.seats >= 4 ? "transparent" : "hsl(var(--foreground) / 0.05)" }}
                >
                  <Plus size={14} style={{ opacity: form.vehicleType === "moto" || form.seats >= 4 ? 0.3 : 0.8 }} />
                </button>
              </div>
            </div>
          </div>
          {form.vehicleType === "moto" && (
            <span className="text-xs -mt-2 block" style={{ color: "#E17055" }}>Moto limited to 1 passenger</span>
          )}

          </div>

          <div className="p-4 sm:p-6 border-t border-slate-700/50 shrink-0 mt-auto">
            {formError && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm mb-4"
                style={{ background: "rgba(225, 112, 85, 0.12)", border: "1px solid rgba(225, 112, 85, 0.3)", color: "#E17055" }}>
                <AlertCircle size={14} />
                <span>{formError}</span>
              </div>
            )}
            <button
              type="submit"
              disabled={createMutation.isPending || !form.fromLocation || !form.toLocation || !form.departureTime || !form.meetingPoint}
              className="w-full h-11 rounded-xl text-sm font-medium transition-all hover:shadow-lg disabled:opacity-40"
              style={{ background: "#00CEC9", color: "#0A0A0F" }}
            >
              {createMutation.isPending ? "Creating..." : "Create Ride"}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
