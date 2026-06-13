import { useState } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { motion, AnimatePresence } from "framer-motion";
import {
  MessageSquare,
  Plus,
  X,
  CheckCircle2,
  AlertCircle,
  Image,
  BarChart3,
  UploadCloud,
  Calendar,
  Link2,
} from "lucide-react";
import { PostCard } from "@/components/Forum/PostCard";
import { EventCard } from "@/components/Forum/EventCard";
import { EmptyState } from "@/components/EmptyState";

type FilterType = "all" | "Post" | "poll" | "discussion" | "EVENT";
type CreateType = "Post" | "poll" | "discussion" | "EVENT";

export default function Forum() {
  const [filter, setFilter] = useState<FilterType>("all");
  const [showCreate, setShowCreate] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  const queryInput = filter !== "all"
    ? (filter === "EVENT"
      ? { postType: "EVENT" as const }
      : { type: filter as "Post" | "poll" | "discussion", postType: "DEFAULT" as const })
    : undefined;

  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: posts, isLoading } = trpc.forum.list.useQuery(queryInput, { enabled: !isDemo });

  return (
    <div className="min-h-screen px-6 py-8" style={{ maxWidth: 800, margin: "0 auto" }}>
      <AnimatePresence>
        {toast && (
          <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 right-6 z-50 glass-card px-4 py-3 flex items-center gap-2"
            style={{ borderLeft: `3px solid ${toast.type === "success" ? "#55EFC4" : "#E17055"}` }}>
            {toast.type === "success" ? <CheckCircle2 size={16} color="#55EFC4" /> : <AlertCircle size={16} color="#E17055" />}
            <span className="text-sm text-foreground">{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mb-8">
        <div className="text-sm mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
          <Link to="/hub" className="hover:text-foreground transition-colors" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Hub</Link>
          <span className="mx-2">/</span>
          <span>Forum</span>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold text-foreground module-header-border-forum pl-4">Nexus Forum</h1>
            <p className="text-base mt-2" style={{ color: "hsl(var(--foreground) / 0.5)" }}>Post, polls & campus culture</p>
          </div>
          <button onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm transition-all hover:shadow-lg"
            style={{ background: "#A29BFE", color: "#0A0A0F" }}>
            <Plus size={18} />New Post
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-6">
        {(["all", "Post", "poll", "discussion", "EVENT"] as FilterType[]).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`filter-pill ${filter === f ? "active-forum" : ""}`}>
            {f === "all" ? "All" : f === "Post" ? "Post" : f === "poll" ? "Polls" : f === "discussion" ? "Discussions" : "Events"}
          </button>
        ))}
      </div>

      {isDemo ? (
        <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={MessageSquare} className="mt-8" />
      ) : isLoading ? (
        <div className="flex flex-col gap-4">
          {[1, 2, 3].map((i) => <SkeletonPost key={i} />)}
        </div>
      ) : posts && posts.length > 0 ? (
        <div className="flex flex-col gap-4">
          {posts.map((post) => (
            post.postType === "EVENT" ? (
              <EventCard key={post.id} event={post} />
            ) : (
              <PostCard
                key={post.id}
                post={post}
                onError={(msg) => {
                  setToast({ message: msg, type: "error" });
                  setTimeout(() => setToast(null), 3000);
                }}
              />
            )
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-20">
          <div className="w-20 h-20 rounded-full flex items-center justify-center mb-4" style={{ background: "rgba(162,155,254,0.1)" }}>
            <MessageSquare size={40} color="rgba(162,155,254,0.4)" />
          </div>
          <h3 className="text-lg font-medium text-foreground mb-2">No posts yet</h3>
          <p className="text-sm mb-6 text-center" style={{ color: "hsl(var(--foreground) / 0.5)" }}>Be the first to share something with the Talent!</p>
          <button onClick={() => setShowCreate(true)} className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm"
            style={{ background: "#A29BFE", color: "#0A0A0F" }}><Plus size={18} />New Post</button>
        </div>
      )}

      <AnimatePresence>
        {showCreate && <CreateForumModal onClose={() => setShowCreate(false)} setToast={setToast} />}
      </AnimatePresence>
    </div>
  );
}

function SkeletonPost() {
  return (
    <div className="glass-card p-6 animate-pulse" style={{ background: "hsl(var(--foreground) / 0.03)" }}>
      <div className="h-4 rounded w-1/4 mb-3" style={{ background: "hsl(var(--foreground) / 0.05)" }} />
      <div className="h-3 rounded w-3/4 mb-2" style={{ background: "hsl(var(--foreground) / 0.05)" }} />
      <div className="h-3 rounded w-1/2" style={{ background: "hsl(var(--foreground) / 0.05)" }} />
    </div>
  );
}

function CreateForumModal({ onClose, setToast }: { onClose: () => void; setToast: (t: { message: string; type: "success" | "error" }) => void }) {
  const utils = trpc.useUtils();
  const [type, setType] = useState<CreateType>("discussion");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [eventDate, setEventDate] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [originalLink, setOriginalLink] = useState("");

  const createMutation = trpc.forum.create.useMutation({
    onSuccess: () => {
      utils.forum.list.invalidate();
      onClose();
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
    },
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title || !content) return;
    const poll = type === "poll" ? { question: pollQuestion, options: pollOptions.filter(Boolean) } : undefined;
    if (type === "poll" && (!pollQuestion || pollOptions.filter(Boolean).length < 2)) {
      setToast({ message: "Poll needs a question and at least 2 options", type: "error" });
      return;
    }
    if (type === "EVENT" && (!eventDate || !eventLocation)) {
      setToast({ message: "Events need a date and a location", type: "error" });
      return;
    }

    let finalImageUrl = imageUrl || undefined;
    if ((type === "Post" || type === "EVENT") && imageFile) {
      const getBase64 = (file: File) => new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.readAsDataURL(file);
      });
      finalImageUrl = await getBase64(imageFile);
    }

    createMutation.mutate({
      title,
      content,
      type: type === "EVENT" ? "discussion" : type,
      postType: type === "EVENT" ? "EVENT" : "DEFAULT",
      imageUrl: finalImageUrl,
      poll,
      eventDate: type === "EVENT" && eventDate ? new Date(eventDate).toISOString() : undefined,
      eventLocation: type === "EVENT" && eventLocation ? eventLocation : undefined,
      originalLink: type === "EVENT" && originalLink ? originalLink : undefined,
    });
  };

  const inputClass = "w-full box-border h-10 rounded-lg px-3 text-sm text-foreground outline-none";
  const inputStyle = { background: "hsl(var(--foreground) / 0.06)", border: "1px solid hsl(var(--foreground) / 0.08)" };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-0 bg-black/60"
      style={{ backdropFilter: "blur(8px)" }} onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
        className="glass-modal w-full max-w-lg max-h-[90vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6 box-border" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-semibold text-foreground">New Post</h2>
          <button onClick={onClose} className="text-foreground/40 hover:text-foreground"><X size={20} /></button>
        </div>

        {/* Type selector */}
        <div className="flex flex-wrap sm:flex-nowrap gap-2 mb-6">
          {(["Post", "poll", "discussion", "EVENT"] as CreateType[]).map((t) => (
            <button key={t} onClick={() => setType(t)}
              className="flex-1 min-w-[100px] flex flex-col items-center gap-1.5 p-3 rounded-xl text-xs font-medium transition-all"
              style={{
                background: type === t ? "rgba(162,155,254,0.15)" : "hsl(var(--foreground) / 0.06)",
                border: `1px solid ${type === t ? "rgba(162,155,254,0.4)" : "hsl(var(--foreground) / 0.08)"}`,
                color: type === t ? "#A29BFE" : "hsl(var(--foreground) / 0.5)",
              }}>
              {t === "Post" ? <Image size={18} /> : t === "poll" ? <BarChart3 size={18} /> : t === "discussion" ? <MessageSquare size={18} /> : <Calendar size={18} />}
              {t === "Post" ? "Post" : t === "poll" ? "Poll" : t === "discussion" ? "Discussion" : "Event"}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Title</label>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} style={inputStyle} placeholder={type === "EVENT" ? "Event Title" : "Give your post a title"} />
          </div>

          <div>
            <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>
              {type === "Post" ? "Caption" : type === "poll" ? "Description" : type === "EVENT" ? "Event Description" : "Body"}
            </label>
            <textarea value={content} onChange={(e) => setContent(e.target.value)} className={`${inputClass} h-24 py-2 resize-none`} style={inputStyle}
              placeholder={type === "Post" ? "What's funny about this?" : type === "poll" ? "Tell us more about your poll..." : type === "EVENT" ? "What is the event about?" : "What's on your mind?"} />
          </div>

          {type === "Post" && (
            <div>
              <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Upload Image</label>
              {!previewUrl ? (
                <label className="border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/30 hover:bg-slate-200 dark:hover:bg-slate-800/50 rounded-xl p-4 sm:p-6 flex flex-col items-center justify-center cursor-pointer transition-colors w-full box-border h-40">
                  <UploadCloud size={32} className="mb-3 text-slate-500 dark:text-slate-400" />
                  <span className="text-sm text-slate-700 dark:text-slate-300 font-medium">Click to upload or drag and drop</span>
                  <span className="text-xs text-slate-500 mt-1">SVG, PNG, JPG or GIF (max. 800x400px)</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        setImageFile(file);
                        setPreviewUrl(URL.createObjectURL(file));
                      }
                    }}
                  />
                </label>
              ) : (
                <div className="relative rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800/30 border border-slate-300 dark:border-slate-700 h-40 flex items-center justify-center">
                  <img src={previewUrl} alt="Preview" className="max-h-full max-w-full object-contain" />
                  <button
                    type="button"
                    onClick={() => {
                      setImageFile(null);
                      setPreviewUrl(null);
                    }}
                    className="absolute top-2 right-2 w-7 h-7 bg-black/50 hover:bg-black/70 rounded-full flex items-center justify-center text-white backdrop-blur-md transition-colors"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </div>
          )}

          {type === "poll" && (
            <>
              <div>
                <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Poll Question</label>
                <input type="text" value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} className={inputClass} style={inputStyle} placeholder="Ask a question..." />
              </div>
              <div>
                <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Options</label>
                <div className="flex flex-col gap-2">
                  {pollOptions.map((opt, i) => (
                    <input key={i} type="text" value={opt} onChange={(e) => {
                      const newOpts = [...pollOptions];
                      newOpts[i] = e.target.value;
                      setPollOptions(newOpts);
                    }} className={inputClass} style={inputStyle} placeholder={`Option ${i + 1}`} />
                  ))}
                  <button type="button" onClick={() => setPollOptions([...pollOptions, ""])}
                    className="text-sm py-1 transition-colors hover:text-foreground" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
                    + Add Option
                  </button>
                </div>
              </div>
            </>
          )}

          {type === "EVENT" && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Event Date</label>
                  <input type="datetime-local" value={eventDate} onChange={(e) => setEventDate(e.target.value)} className={inputClass} style={inputStyle} />
                </div>
                <div>
                  <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Location</label>
                  <input type="text" value={eventLocation} onChange={(e) => setEventLocation(e.target.value)} className={inputClass} style={inputStyle} placeholder="e.g. Auditorium" />
                </div>
              </div>

              <div>
                <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Cover Image (URL or Upload)</label>
                <div className="flex gap-2 mb-2">
                  <div className="relative flex-1">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <Image size={16} />
                    </span>
                    <input
                      type="text"
                      value={imageUrl}
                      onChange={(e) => {
                        setImageUrl(e.target.value);
                        if (previewUrl && !imageFile) setPreviewUrl(e.target.value);
                      }}
                      className={`${inputClass} pl-10`}
                      style={inputStyle}
                      placeholder="Paste cover image URL..."
                    />
                  </div>
                </div>
                {!previewUrl ? (
                  <label className="border border-dashed border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/10 hover:bg-slate-200 dark:hover:bg-slate-800/20 rounded-xl p-3 flex flex-col items-center justify-center cursor-pointer transition-colors w-full box-border h-24">
                    <UploadCloud size={24} className="mb-1 text-slate-500 dark:text-slate-400" />
                    <span className="text-xs text-slate-700 dark:text-slate-300 font-medium">Or click to upload cover image file</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setImageFile(file);
                          setPreviewUrl(URL.createObjectURL(file));
                        }
                      }}
                    />
                  </label>
                ) : (
                  <div className="relative rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800/30 border border-slate-300 dark:border-slate-700 h-28 flex items-center justify-center">
                    <img src={previewUrl} alt="Preview" className="max-h-full max-w-full object-contain" />
                    <button
                      type="button"
                      onClick={() => {
                        setImageFile(null);
                        setPreviewUrl(null);
                        setImageUrl("");
                      }}
                      className="absolute top-2 right-2 w-6 h-6 bg-black/50 hover:bg-black/70 rounded-full flex items-center justify-center text-white backdrop-blur-md transition-colors"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="text-sm font-medium mb-2 block" style={{ color: "hsl(var(--foreground) / 0.7)" }}>Original Link</label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Link2 size={16} />
                  </span>
                  <input
                    type="text"
                    value={originalLink}
                    onChange={(e) => setOriginalLink(e.target.value)}
                    className={`${inputClass} pl-10`}
                    style={inputStyle}
                    placeholder="Paste the original Facebook/Meetup event link"
                  />
                </div>
              </div>
            </>
          )}

          <button type="submit" disabled={createMutation.isPending || !title || !content}
            className="w-full h-11 rounded-xl text-sm font-medium transition-all disabled:opacity-40"
            style={{ background: "#A29BFE", color: "#0A0A0F" }}>
            {createMutation.isPending ? "Posting..." : "Post"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}
