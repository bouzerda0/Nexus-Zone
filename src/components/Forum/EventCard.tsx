import { useState } from "react";
import { motion } from "framer-motion";
import { MapPin, Calendar, Check, ExternalLink, Users } from "lucide-react";
import { format } from "date-fns";

export function EventCard({ event }: { event: any }) {
  const [rsvped, setRsvped] = useState(false);

  const eventDate = event.eventDate ? new Date(event.eventDate) : new Date();
  let month = "JUN";
  let day = "03";
  try {
    month = format(eventDate, "MMM").toUpperCase();
    day = format(eventDate, "dd");
  } catch (e) {
    // Fallback if parsing fails
  }

  const attendanceCount = (event.rsvpCount ?? 12) + (rsvped ? 1 : 0);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="relative overflow-hidden rounded-2xl bg-white/60 dark:bg-slate-900/80 border border-slate-200 dark:border-indigo-500/20 backdrop-blur-xl shadow-lg dark:shadow-2xl transition-all hover:border-slate-300 dark:hover:border-indigo-500/40 flex flex-col"
    >
      {/* Top Banner (Cover Image or Gradient) */}
      <div className="relative w-full h-44 overflow-hidden bg-gradient-to-br from-indigo-900/60 to-slate-900/80">
        {event.imageUrl ? (
          <img
            src={event.imageUrl}
            alt="Event Cover"
            className="w-full h-full object-cover opacity-80"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-indigo-500/10 to-purple-500/10 dark:from-indigo-800/30 dark:to-purple-900/40 relative">
            <Calendar className="w-12 h-12 text-indigo-500/30 dark:text-indigo-400/30" />
            <div className="absolute inset-0 bg-black/5 dark:bg-slate-950/20" />
          </div>
        )}
        
        {/* Floating Date Badge (Top Left over image) */}
        <div className="absolute top-4 left-4 flex flex-col items-center justify-center w-14 h-16 rounded-xl bg-white/80 dark:bg-slate-950/70 border border-slate-200 dark:border-white/10 backdrop-blur-md overflow-hidden shadow-lg">
          <div className="w-full bg-indigo-500/10 dark:bg-indigo-500/30 text-center py-0.5 text-[10px] font-bold tracking-wider text-indigo-600 dark:text-indigo-300 uppercase">
            {month}
          </div>
          <div className="text-xl font-black text-slate-900 dark:text-white py-1">
            {day}
          </div>
        </div>

        {/* Gradient shadow for text overlay readability */}
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-white dark:from-slate-900 to-transparent pointer-events-none" />
      </div>

      {/* Event Details Content */}
      <div className="p-5 flex-grow flex flex-col">
        <div className="flex items-center gap-2 mb-2 text-indigo-600 dark:text-indigo-400 font-bold text-xs uppercase tracking-wider">
          <Calendar size={12} />
          <span>Community Event</span>
        </div>

        <h3 className="text-xl font-bold text-slate-900 dark:text-white leading-snug mb-2 tracking-tight">
          {event.title}
        </h3>

        <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed mb-4 flex-grow">
          {event.content}
        </p>

        <div className="flex flex-col gap-2.5 text-slate-500 dark:text-slate-400 text-sm border-t border-slate-200 dark:border-white/5 pt-3 mt-auto">
          {event.eventLocation && (
            <div className="flex items-center gap-2">
              <MapPin size={15} className="text-indigo-500 dark:text-indigo-400" />
              <span>{event.eventLocation}</span>
            </div>
          )}
        </div>

        {/* Action Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 dark:border-white/5 pt-4 mt-4">
          {/* Attend Status / Going count */}
          <div className="flex items-center gap-4">
            <button
              onClick={() => setRsvped(!rsvped)}
              className={`font-bold rounded-xl px-5 py-2 text-xs transition-all flex items-center gap-1.5 shadow-md ${
                rsvped
                  ? "bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/20"
                  : "bg-indigo-500 hover:bg-indigo-600 text-white shadow-indigo-500/20"
              }`}
            >
              {rsvped ? (
                <>
                  <Check size={14} />
                  <span>Going</span>
                </>
              ) : (
                "Attend"
              )}
            </button>
            <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              <Users size={14} className="text-indigo-500/70 dark:text-indigo-400/70" />
              <span className="font-semibold text-slate-700 dark:text-slate-300">+{attendanceCount} going</span>
            </div>
          </div>

          {/* Original Post Link */}
          {event.originalLink && (
            <a
              href={event.originalLink}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 dark:hover:text-indigo-300 transition-colors cursor-pointer"
            >
              <ExternalLink size={14} />
              <span>Original Post</span>
            </a>
          )}
        </div>
      </div>
    </motion.div>
  );
}
