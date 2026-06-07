import { useParams, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { ArrowLeft, Loader2, AlertCircle, MapPin, Calendar, Car, Users } from "lucide-react";
import InteractiveBackground from "@/components/InteractiveBackground";
import { format } from "date-fns";

export default function TransitRideDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const rideId = parseInt(id || "", 10);

  const { data: ride, isLoading, error } = trpc.transit.getById.useQuery(
    { id: rideId },
    { enabled: !isNaN(rideId), retry: false }
  );

  return (
    <div className="min-h-screen relative">
      <InteractiveBackground />
      <div className="relative z-10 px-6 py-8 max-w-[800px] mx-auto min-h-screen">
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors mb-6 cursor-pointer"
        >
          <ArrowLeft size={16} />
          Back
        </button>

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-32">
            <Loader2 className="animate-spin text-teal-500 mb-4" size={32} />
            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium">Loading ride details...</p>
          </div>
        ) : error || !ride ? (
          <div className="flex flex-col items-center justify-center py-20 text-center rounded-3xl bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-xl">
            <AlertCircle size={48} className="text-red-500/80 mb-4" />
            <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 mb-2">
              Ride Not Found
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm">
              The transit ride you are looking for has been cancelled or does not exist.
            </p>
          </div>
        ) : (
          <div className="bg-white/60 dark:bg-slate-900/40 backdrop-blur-xl border border-slate-200 dark:border-white/5 shadow-lg dark:shadow-2xl rounded-3xl p-8 overflow-hidden relative">
            {/* Header / Route */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold tracking-widest uppercase border ${
                      ride.direction === "aller"
                        ? "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20"
                        : "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20"
                    }`}
                  >
                    {ride.direction === "aller" ? "Going to Campus" : "Return Trip"}
                  </span>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold tracking-widest uppercase border ${
                      ride.status === "open"
                        ? "bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20"
                        : ride.status === "full"
                        ? "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20"
                        : "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20"
                    }`}
                  >
                    {ride.status}
                  </span>
                </div>
                <h1 className="text-3xl font-black text-slate-800 dark:text-slate-100 mt-2 flex items-center gap-3">
                  <span>{ride.fromLocation}</span>
                  <ArrowLeft size={24} className="text-slate-400 rotate-180" />
                  <span>{ride.toLocation}</span>
                </h1>
              </div>

              {/* Driver profile summary */}
              <div className="flex items-center gap-3 bg-white/50 dark:bg-slate-800/50 p-3 rounded-2xl border border-slate-200 dark:border-white/5">
                {ride.user?.avatarUrl ? (
                  <img src={ride.user.avatarUrl} alt={ride.user.login} className="w-12 h-12 rounded-full object-cover" />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-teal-500/20 flex items-center justify-center text-teal-600 dark:text-teal-400 font-bold text-lg">
                    {ride.user?.login?.[0]?.toUpperCase()}
                  </div>
                )}
                <div className="pr-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Driver</p>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{ride.user?.login}</p>
                </div>
              </div>
            </div>

            {/* Ride Details Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
              <div className="flex items-start gap-4 p-4 rounded-2xl bg-white/30 dark:bg-slate-800/30 border border-slate-200/50 dark:border-white/5">
                <div className="p-3 bg-teal-500/10 text-teal-600 dark:text-teal-400 rounded-xl">
                  <Calendar size={20} />
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">Date & Time</p>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-1">
                    {format(new Date(ride.departureTime), "EEEE, MMMM d, yyyy")}
                  </p>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {format(new Date(ride.departureTime), "h:mm a")}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-4 p-4 rounded-2xl bg-white/30 dark:bg-slate-800/30 border border-slate-200/50 dark:border-white/5">
                <div className="p-3 bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-xl">
                  <MapPin size={20} />
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">Meeting Point</p>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-1">
                    {ride.meetingPoint}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-4 p-4 rounded-2xl bg-white/30 dark:bg-slate-800/30 border border-slate-200/50 dark:border-white/5">
                <div className="p-3 bg-purple-500/10 text-purple-600 dark:text-purple-400 rounded-xl">
                  <Car size={20} />
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">Vehicle</p>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-1 capitalize">
                    {ride.vehicleType}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-4 p-4 rounded-2xl bg-white/30 dark:bg-slate-800/30 border border-slate-200/50 dark:border-white/5">
                <div className="p-3 bg-orange-500/10 text-orange-600 dark:text-orange-400 rounded-xl">
                  <Users size={20} />
                </div>
                <div className="w-full">
                  <div className="flex justify-between items-center mb-1">
                    <p className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold">Availability</p>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {ride._count?.bookings || 0} / {ride.seats} seats
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mt-2">
                    <div 
                      className="h-full bg-teal-500 transition-all duration-1000"
                      style={{ width: `${Math.min(100, ((ride._count?.bookings || 0) / ride.seats) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Notes Section */}
            {ride.notes && (
              <div className="mb-8 p-5 rounded-2xl bg-amber-500/5 border border-amber-500/20">
                <h4 className="text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-widest mb-2 flex items-center gap-2">
                  <AlertCircle size={14} /> Driver Notes
                </h4>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {ride.notes}
                </p>
              </div>
            )}

            {/* Passengers Section */}
            <div>
              <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100 mb-4 flex items-center gap-2">
                <Users size={20} className="text-teal-500" /> Passengers
              </h3>
              {ride.bookings && ride.bookings.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {ride.bookings.map((booking: any) => (
                    <div key={booking.id} className="flex items-center gap-3 p-3 rounded-xl bg-white/40 dark:bg-slate-800/40 border border-slate-200/50 dark:border-white/5">
                      {booking.user?.avatarUrl ? (
                        <img src={booking.user.avatarUrl} alt={booking.user.login} className="w-10 h-10 rounded-full object-cover" />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 font-bold text-sm">
                          {booking.user?.login?.[0]?.toUpperCase()}
                        </div>
                      )}
                      <div>
                        <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{booking.user?.login}</p>
                        <p className="text-[10px] text-slate-500 uppercase tracking-widest">Passenger</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400 italic">No passengers have booked this ride yet.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
