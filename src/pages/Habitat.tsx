import { useState } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { motion, AnimatePresence } from "framer-motion";
import {
  Home,
  MapPin,
  Plus,
  X,
  Pencil,
  CheckCircle2,
  AlertCircle,
  Users,
  Settings,
  Sun,
  Moon,
  Wind, // Used for Flexible
  Cigarette,
  CigaretteOff,
  VolumeX,
  Volume1,
  Volume2,
  ExternalLink,
} from "lucide-react";
import { Skeleton } from "@/components/Skeleton";
import { EmptyState } from "@/components/EmptyState";

export default function Habitat() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<"listings" | "profiles">("listings");
  const [showCreateListing, setShowCreateListing] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [editingListing, setEditingListing] = useState<any | null>(null);
  const [viewingBookingsListing, setViewingBookingsListing] = useState<any | null>(null);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  const utils = trpc.useUtils();

  // Queries
  const isDemo = localStorage.getItem("is_demo_mode") === "true";
  const { data: listings, isLoading: isLoadingListings } = trpc.habitat.getListings.useQuery({}, { enabled: !isDemo });
  const { data: profiles, isLoading: isLoadingProfiles } = trpc.habitat.getProfiles.useQuery({}, { enabled: !isDemo });

  // Mutations
  const createListingMutation = trpc.habitat.createListing.useMutation({
    onSuccess: async () => {
      await utils.habitat.getListings.invalidate();
      setShowCreateListing(false);
      setToast({ message: "Listing created successfully!", type: "success" });
      setTimeout(() => setToast(null), 3000);
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
      setTimeout(() => setToast(null), 3000);
    },
  });

  const updateListingMutation = trpc.habitat.updateListing.useMutation({
    onSuccess: async () => {
      await utils.habitat.getListings.invalidate();
      setEditingListing(null);
      setToast({ message: "Listing updated!", type: "success" });
      setTimeout(() => setToast(null), 3000);
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
      setTimeout(() => setToast(null), 3000);
    },
  });

  const bookListingMutation = trpc.habitat.bookListing.useMutation({
    onSuccess: async () => {
      await utils.habitat.getListings.invalidate();
      setToast({ message: "Spot booked successfully!", type: "success" });
      setTimeout(() => setToast(null), 3000);
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
      setTimeout(() => setToast(null), 3000);
    },
  });

  const cancelBookingMutation = trpc.habitat.cancelBooking.useMutation({
    onSuccess: async () => {
      await utils.habitat.getListings.invalidate();
      setToast({ message: "Booking cancelled successfully!", type: "success" });
      setTimeout(() => setToast(null), 3000);
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
      setTimeout(() => setToast(null), 3000);
    },
  });

  const upsertProfileMutation = trpc.habitat.upsertProfile.useMutation({
    onSuccess: async () => {
      await utils.habitat.getProfiles.invalidate();
      setShowEditProfile(false);
      setToast({ message: "Profile updated successfully!", type: "success" });
      setTimeout(() => setToast(null), 3000);
    },
    onError: (err) => {
      setToast({ message: err.message, type: "error" });
      setTimeout(() => setToast(null), 3000);
    },
  });

  return (
    <div className="min-h-screen px-6 py-8" style={{ maxWidth: 1200, margin: "0 auto" }}>
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 right-6 z-50 px-4 py-3 flex items-center gap-2 bg-white/80 dark:bg-slate-800/80 backdrop-blur-lg border border-slate-200 dark:border-slate-700/50 rounded-xl shadow-lg dark:shadow-xl"
            style={{ borderLeft: `3px solid ${toast.type === "success" ? "#55EFC4" : "#E17055"}` }}
          >
            {toast.type === "success" ? <CheckCircle2 size={16} color="#55EFC4" /> : <AlertCircle size={16} color="#E17055" />}
            <span className="text-sm text-slate-800 dark:text-slate-200">{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mb-8">
        <div className="text-sm mb-2 text-slate-500 dark:text-slate-400">
          <Link to="/hub" className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors">Hub</Link>
          <span className="mx-2">/</span>
          <span>Habitat</span>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold text-slate-900 dark:text-slate-100 module-header-border-habitat pl-4 border-l-4 border-amber-400">
              Nexus Habitat
            </h1>
            <p className="text-base mt-2 text-slate-600 dark:text-slate-400">
              Discover your perfect space and ideal roommates
            </p>
          </div>
          {activeTab === "listings" ? (
            <button
              onClick={() => setShowCreateListing(true)}
              className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm transition-all hover:shadow-lg hover:shadow-amber-500/20 bg-amber-400 text-slate-900"
            >
              <Plus size={18} />
              Create Listing
            </button>
          ) : (
            <button
              onClick={() => setShowEditProfile(true)}
              className="flex items-center gap-2 px-5 h-11 rounded-xl font-medium text-sm transition-all hover:shadow-lg hover:shadow-indigo-500/20 bg-indigo-500 text-white"
            >
              <Settings size={18} />
              Edit My Profile
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-4 mb-8 bg-slate-200/50 dark:bg-slate-800/30 p-1.5 rounded-2xl w-max backdrop-blur-sm border border-slate-300/50 dark:border-slate-700/30">
        <button
          onClick={() => setActiveTab("listings")}
          className={`flex items-center gap-2 px-6 py-2.5 rounded-xl font-medium text-sm transition-all ${
            activeTab === "listings"
              ? "bg-white dark:bg-slate-700/80 text-amber-600 dark:text-amber-400 shadow-sm"
              : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-white/50 dark:hover:bg-slate-700/40"
          }`}
        >
          <Home size={18} />
          Available Spaces
        </button>
        <button
          onClick={() => setActiveTab("profiles")}
          className={`flex items-center gap-2 px-6 py-2.5 rounded-xl font-medium text-sm transition-all ${
            activeTab === "profiles"
              ? "bg-white dark:bg-slate-700/80 text-indigo-600 dark:text-indigo-400 shadow-sm"
              : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-white/50 dark:hover:bg-slate-700/40"
          }`}
        >
          <Users size={18} />
          Roommate Finder
        </button>
      </div>

      {/* Content */}
      <AnimatePresence mode="wait">
        {activeTab === "listings" ? (
          <motion.div
            key="listings"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
          >
            {isDemo ? (
              <div className="col-span-full">
                <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Home} />
              </div>
            ) : isLoadingListings ? (
              // Loading skeletons
              [1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[300px]" />
              ))
            ) : listings?.length ? (
              listings.map((listing) => (
                  <div
                  key={listing.id}
                  className="bg-white/60 dark:bg-slate-800/40 backdrop-blur-md border border-slate-200 dark:border-slate-700/50 rounded-2xl p-5 hover:border-amber-400 dark:hover:border-amber-500/30 transition-colors group flex flex-col"
                >
                  <div className="flex justify-between items-start mb-3">
                    <div className="flex items-center gap-2 min-w-0">
                      {listing.hostId === user?.id && (
                        <button onClick={(e) => { e.stopPropagation(); setEditingListing(listing); }}
                          className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700/50 transition-colors flex-shrink-0"
                          title="Edit listing">
                          <Pencil className="h-4 w-4 text-slate-500 dark:text-slate-400 hover:text-orange-500 transition-colors cursor-pointer" />
                        </button>
                      )}
                      <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors line-clamp-1">
                        {listing.title}
                      </h3>
                    </div>
                    <div className="bg-amber-500/10 dark:bg-amber-400/10 text-amber-600 dark:text-amber-400 px-3 py-1 rounded-lg text-sm font-bold border border-amber-500/20 dark:border-amber-400/20 whitespace-nowrap ml-3">
                      {listing.price} MAD
                    </div>
                  </div>

                  <div className="flex items-center gap-2 mb-4 text-slate-500 dark:text-slate-400 text-sm">
                    <MapPin size={16} className="text-amber-500/70 dark:text-amber-400/70" />
                    <span className="truncate">{listing.location}</span>
                  </div>

                  <p className="text-slate-600 dark:text-slate-300 text-sm mb-6 line-clamp-3 flex-1">
                    {listing.description}
                  </p>

                  {listing.amenities && (
                    <div className="flex flex-wrap gap-2 mb-6">
                      {listing.amenities.split(",").map((amenity, idx) => (
                        <span
                          key={idx}
                          className="text-xs px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-700/50 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-600/50"
                        >
                          {amenity.trim()}
                        </span>
                      ))}
                    </div>
                  )}

                  {listing.rules && (
                    <div className="mb-6 p-3 rounded-xl bg-white/50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700/50 text-sm text-slate-600 dark:text-slate-300">
                      <span className="font-semibold text-amber-600 dark:text-amber-400/80 mb-1 block">House Rules:</span>
                      {listing.rules}
                    </div>
                  )}

                  <div className="mt-auto pt-4 border-t border-slate-200 dark:border-slate-700/50 flex flex-col gap-4">
                    <div className="flex items-center justify-between">
                      <Link to={`/profile/${listing.host?.login}`} className="no-underline flex items-center gap-3 group/host">
                        {listing.host?.avatarUrl ? (
                          <img src={listing.host.avatarUrl} alt={listing.host.login}
                            className="w-8 h-8 rounded-full object-cover border border-slate-300 dark:border-slate-600 group-hover/host:ring-2 group-hover/host:ring-amber-500/40 transition-all" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-xs font-bold text-slate-900 group-hover/host:ring-2 group-hover/host:ring-amber-500/40 transition-all">
                            {listing.host?.login?.[0]?.toUpperCase() || "?"}
                          </div>
                        )}
                        <span className="text-sm font-medium text-slate-700 dark:text-slate-300 group-hover/host:text-amber-500 dark:group-hover/host:text-amber-400 transition-colors">
                          {listing.host?.login}
                        </span>
                      </Link>
                      <div className="flex items-center gap-2">
                        {/* Bookers facepile */}
                        {listing.bookers?.length > 0 && (
                          <div className="flex -space-x-2 mr-1">
                            {listing.bookers.slice(0, 4).map((booker: any) => (
                              booker?.avatarUrl ? (
                                <img key={booker.id} src={booker.avatarUrl} alt={booker.login}
                                  className="w-6 h-6 rounded-full object-cover border-2 border-white dark:border-slate-800" />
                              ) : (
                                <div key={booker.id}
                                  className="w-6 h-6 rounded-full border-2 border-white dark:border-slate-800 bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-[9px] font-bold text-slate-900">
                                  {booker?.login?.[0]?.toUpperCase() || "?"}
                                </div>
                              )
                            ))}
                            {listing.bookers.length > 4 && (
                              <div className="w-6 h-6 rounded-full border-2 border-white dark:border-slate-800 bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[9px] font-bold text-slate-600 dark:text-slate-300">
                                +{listing.bookers.length - 4}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600/50 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {(listing.bookers?.length || 0)} / {listing.totalSpots}
                        </div>
                      </div>
                    </div>
                    
                    {listing.hostId === user?.id ? (
                      <button
                        onClick={() => setViewingBookingsListing(listing)}
                        className="w-full h-10 rounded-xl text-sm font-bold transition-all bg-slate-800/80 hover:bg-slate-750 text-amber-400 border border-amber-500/30 flex items-center justify-center gap-2"
                      >
                        <Users size={16} /> Manage Bookings
                      </button>
                    ) : listing.bookers?.some((b: any) => b?.id === user?.id) ? (
                      <button
                        disabled={cancelBookingMutation.isPending}
                        onClick={() => cancelBookingMutation.mutate({ listingId: listing.id })}
                        className="w-full h-10 rounded-xl text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed bg-transparent border border-red-500/50 text-red-400 hover:bg-red-500/10 transition-colors"
                      >
                        {cancelBookingMutation.isPending ? "Cancelling..." : "Cancel Booking"}
                      </button>
                    ) : (
                      <button
                        disabled={(listing.bookers?.length || 0) >= listing.totalSpots || bookListingMutation.isPending}
                        onClick={() => bookListingMutation.mutate({ listingId: listing.id })}
                        className="w-full h-10 rounded-xl text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed bg-amber-400 hover:bg-amber-300 text-slate-900"
                      >
                        {(listing.bookers?.length || 0) >= listing.totalSpots ? "Full" : "Book a Spot"}
                      </button>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="col-span-full">
                <EmptyState
                  title="No listings available"
                  description="There are currently no listings available."
                  icon={Home}
                />
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="profiles"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
          >
            {isDemo ? (
              <div className="col-span-full">
                <EmptyState title="Demo Mode" description="Real data is not loaded in this dimension." icon={Users} />
              </div>
            ) : isLoadingProfiles ? (
              [1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="min-h-[250px]" />
              ))
            ) : profiles?.length ? (
              profiles.map((profile) => (
                <Link
                  key={profile.id}
                  to={`/profile/${profile.user?.login}`}
                  className="bg-white/60 dark:bg-slate-800/40 backdrop-blur-md border border-slate-200 dark:border-slate-700/50 rounded-3xl p-5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-all duration-300 hover:scale-[1.02] hover:shadow-2xl hover:border-indigo-500/30 flex flex-col cursor-pointer no-underline text-inherit"
                >
                  <div className="flex items-center gap-4 mb-4">
                    {profile.user?.avatarUrl ? (
                      <>
                        <img
                          src={profile.user.avatarUrl}
                          alt={profile.user.login}
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = "none";
                            const sib = (e.currentTarget as HTMLImageElement).nextElementSibling;
                            if (sib) sib.classList.remove("hidden");
                          }}
                          className="w-10 h-10 rounded-full object-cover border border-white/10 shadow-lg"
                        />
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-sm font-bold text-white shadow-lg shadow-indigo-500/20 hidden">
                          {profile.user?.login?.[0]?.toUpperCase() || "?"}
                        </div>
                      </>
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-sm font-bold text-white shadow-lg shadow-indigo-500/20">
                        {profile.user?.login?.[0]?.toUpperCase() || "?"}
                      </div>
                    )}
                    <div>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                        {profile.user?.login}
                      </h3>
                      <div className="text-sm font-medium text-indigo-600 dark:text-indigo-400">
                        Max {profile.maxBudget} MAD/mo
                      </div>
                    </div>
                  </div>

                  {profile.bio && (
                    <p className="text-sm text-slate-600 dark:text-slate-300 mb-5 italic line-clamp-3">
                      "{profile.bio}"
                    </p>
                  )}

                  {/* LIFESTYLE BADGES */}
                  <div className="flex flex-col gap-2 mt-auto">
                    {/* Sleep Schedule */}
                    <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium border ${
                      profile.sleepSchedule === "EARLY_BIRD"
                        ? "bg-amber-500/10 text-amber-600 dark:text-amber-500 border-amber-500/20"
                        : profile.sleepSchedule === "NIGHT_OWL"
                        ? "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20"
                        : "bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20"
                    }`}>
                      {profile.sleepSchedule === "EARLY_BIRD" ? (
                        <><Sun size={14} /> Early Bird</>
                      ) : profile.sleepSchedule === "NIGHT_OWL" ? (
                        <><Moon size={14} /> Night Owl</>
                      ) : (
                        <><Wind size={14} /> Flexible Sleep</>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {/* Smoker Status */}
                      <div className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border ${
                        !profile.isSmoker
                          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                          : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20"
                      }`}>
                        {!profile.isSmoker ? (
                          <><CigaretteOff size={14} /> Non-Smoker</>
                        ) : (
                          <><Cigarette size={14} /> Smoker</>
                        )}
                      </div>

                      {/* Noise Level */}
                      <div className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border ${
                        profile.noiseLevel === "QUIET"
                          ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20"
                          : profile.noiseLevel === "MODERATE"
                          ? "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20"
                          : "bg-pink-500/10 text-pink-600 dark:text-pink-400 border-pink-500/20"
                      }`}>
                        {profile.noiseLevel === "QUIET" ? (
                          <><VolumeX size={14} /> Quiet</>
                        ) : profile.noiseLevel === "MODERATE" ? (
                          <><Volume1 size={14} /> Moderate</>
                        ) : (
                          <><Volume2 size={14} /> Lively</>
                        )}
                      </div>
                    </div>
                  </div>
                </Link>
              ))
            ) : (
              <div className="col-span-full">
                <EmptyState
                  title="No roommate profiles"
                  description="There are currently no roommate profiles available."
                  icon={Users}
                />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modals */}
      <AnimatePresence>
        {showCreateListing && (
          <CreateListingModal
            onClose={() => setShowCreateListing(false)}
            onSubmit={(data) => createListingMutation.mutate(data)}
            isPending={createListingMutation.isPending}
          />
        )}
        {showEditProfile && (
          <EditProfileModal
            onClose={() => setShowEditProfile(false)}
            onSubmit={(data) => upsertProfileMutation.mutate(data)}
            isPending={upsertProfileMutation.isPending}
            currentProfile={profiles?.find(p => p.userId === user?.id)}
          />
        )}
        {editingListing && (
          <EditListingModal
            listing={editingListing}
            onClose={() => setEditingListing(null)}
            onSubmit={(data) => updateListingMutation.mutate({ id: editingListing.id, ...data })}
            isPending={updateListingMutation.isPending}
          />
        )}
        {viewingBookingsListing && (
          <ManageBookingsModal
            title="Listing Attendees"
            usersList={viewingBookingsListing.bookers || []}
            onClose={() => setViewingBookingsListing(null)}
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

function CreateListingModal({
  onClose,
  onSubmit,
  isPending,
}: {
  onClose: () => void;
  onSubmit: (data: { title: string; description: string; location: string; price: number; amenities: string; rules: string; totalSpots: number }) => void;
  isPending: boolean;
}) {
  const [form, setForm] = useState({
    title: "", description: "", location: "", price: "", amenities: "", rules: "", totalSpots: "1",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title || !form.description || !form.location || !form.price || !form.totalSpots) return;
    onSubmit({
      title: form.title,
      description: form.description,
      location: form.location,
      price: Number(form.price),
      amenities: form.amenities,
      rules: form.rules,
      totalSpots: Number(form.totalSpots),
    });
  };

  const inputClass = "w-full rounded-xl px-4 py-3 text-sm text-slate-900 dark:text-slate-200 outline-none focus:ring-2 focus:ring-amber-500/50 transition-all bg-slate-100 dark:bg-slate-800/50 border border-slate-300 dark:border-slate-700";

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto bg-black/40 dark:bg-slate-950/60 backdrop-blur-sm"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
        className="w-full max-w-lg p-6 my-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/50 shadow-2xl dark:shadow-black/50"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Home className="text-amber-400" /> Post a Listing
          </h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"><X size={20} /></button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Title</label>
            <input type="text" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} placeholder="e.g., Spacious room near campus" />
          </div>
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Description</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={`${inputClass} h-24 resize-none`} placeholder="Tell us about the space..." />
          </div>
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Location</label>
            <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputClass} placeholder="Neighborhood or address" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Price (MAD/mo)</label>
              <input type="number" min={0} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className={inputClass} placeholder="1500" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Amenities</label>
              <input type="text" value={form.amenities} onChange={(e) => setForm({ ...form, amenities: e.target.value })} className={inputClass} placeholder="WiFi, Laundry (comma sep)" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Rules</label>
              <textarea value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} className={`${inputClass} h-20 resize-none`} placeholder="e.g., No smoking, quiet hours after 10 PM" />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Roommates Needed</label>
              <input type="number" min={1} value={form.totalSpots} onChange={(e) => setForm({ ...form, totalSpots: e.target.value })} className={inputClass} placeholder="1" />
            </div>
          </div>
          <button type="submit" disabled={isPending}
            className="w-full h-12 mt-4 rounded-xl text-sm font-bold transition-all hover:shadow-lg disabled:opacity-50 bg-amber-400 hover:bg-amber-300 text-slate-900">
            {isPending ? "Posting..." : "Create Listing"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}

function EditListingModal({ listing, onClose, onSubmit, isPending }: {
  listing: any;
  onClose: () => void;
  onSubmit: (data: any) => void;
  isPending: boolean;
}) {
  const [form, setForm] = useState({
    title: listing.title || "",
    description: listing.description || "",
    location: listing.location || "",
    price: listing.price?.toString() || "",
    amenities: listing.amenities || "",
    rules: listing.rules || "",
    totalSpots: listing.totalSpots?.toString() || "1",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const data: any = {};
    if (form.title !== listing.title) data.title = form.title;
    if (form.description !== listing.description) data.description = form.description;
    if (form.location !== listing.location) data.location = form.location;
    const price = Number(form.price);
    if (price !== Number(listing.price)) data.price = price;
    if (form.amenities !== (listing.amenities || "")) data.amenities = form.amenities;
    if (form.rules !== (listing.rules || "")) data.rules = form.rules;
    const spots = Number(form.totalSpots);
    if (spots !== listing.totalSpots) data.totalSpots = spots;
    if (Object.keys(data).length === 0) { onClose(); return; }
    onSubmit(data);
  };

  const inputClass = "w-full rounded-xl px-4 py-3 text-sm text-slate-900 dark:text-slate-200 outline-none focus:ring-2 focus:ring-amber-500/50 transition-all bg-slate-100 dark:bg-slate-800/50 border border-slate-300 dark:border-slate-700";

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto bg-black/40 dark:bg-slate-950/70 backdrop-blur-xl"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
        className="w-full max-w-lg p-6 my-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/50 shadow-2xl dark:shadow-black/50"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Home className="text-amber-400" /> Edit Listing
          </h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"><X size={20} /></button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Title</label>
            <input type="text" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Description</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={`${inputClass} h-24 resize-none`} />
          </div>
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Location</label>
            <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputClass} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Price (MAD/mo)</label>
              <input type="number" min={0} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Amenities</label>
              <input type="text" value={form.amenities} onChange={(e) => setForm({ ...form, amenities: e.target.value })} className={inputClass} placeholder="WiFi, Laundry" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Rules</label>
              <textarea value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} className={`${inputClass} h-20 resize-none`} />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Roommates Needed</label>
              <input type="number" min={1} value={form.totalSpots} onChange={(e) => setForm({ ...form, totalSpots: e.target.value })} className={inputClass} />
            </div>
          </div>
          <button type="submit" disabled={isPending}
            className="w-full h-12 mt-4 rounded-xl text-sm font-bold transition-all hover:shadow-lg disabled:opacity-50 bg-amber-400 hover:bg-amber-300 text-slate-900">
            {isPending ? "Saving..." : "Save Changes"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}

function EditProfileModal({
  onClose,
  onSubmit,
  isPending,
  currentProfile,
}: {
  onClose: () => void;
  onSubmit: (data: { bio: string; maxBudget: number; isSmoker: boolean; sleepSchedule: "EARLY_BIRD" | "NIGHT_OWL" | "FLEXIBLE"; noiseLevel: "QUIET" | "MODERATE" | "LOUD" }) => void;
  isPending: boolean;
  currentProfile?: any;
}) {
  const [form, setForm] = useState({
    bio: currentProfile?.bio || "",
    maxBudget: currentProfile?.maxBudget?.toString() || "",
    isSmoker: currentProfile?.isSmoker || false,
    sleepSchedule: currentProfile?.sleepSchedule || "FLEXIBLE",
    noiseLevel: currentProfile?.noiseLevel || "MODERATE",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.maxBudget) return;
    onSubmit({
      bio: form.bio,
      maxBudget: Number(form.maxBudget),
      isSmoker: form.isSmoker,
      sleepSchedule: form.sleepSchedule as any,
      noiseLevel: form.noiseLevel as any,
    });
  };

  const inputClass = "w-full rounded-xl px-4 py-3 text-sm text-slate-900 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/50 transition-all bg-slate-100 dark:bg-slate-800/50 border border-slate-300 dark:border-slate-700";

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto bg-black/40 dark:bg-slate-950/60 backdrop-blur-sm"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0, y: 20 }}
        className="w-full max-w-lg p-6 my-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/50 shadow-2xl dark:shadow-black/50"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Users className="text-indigo-400" /> Edit Profile
          </h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"><X size={20} /></button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Short Bio</label>
            <textarea value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} className={`${inputClass} h-20 resize-none`} placeholder="I'm a computer science student looking for..." />
          </div>
          <div>
            <label className="text-sm font-medium mb-1.5 block text-slate-600 dark:text-slate-400">Max Budget (MAD/mo)</label>
            <input type="number" min={0} value={form.maxBudget} onChange={(e) => setForm({ ...form, maxBudget: e.target.value })} className={inputClass} placeholder="2000" />
          </div>

          <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="text-sm font-medium mb-2 block text-slate-600 dark:text-slate-400">Sleep Schedule</label>
              <div className="flex gap-2">
                {(["EARLY_BIRD", "FLEXIBLE", "NIGHT_OWL"] as const).map((type) => (
                  <button type="button" key={type}
                    onClick={() => setForm({ ...form, sleepSchedule: type })}
                    className={`flex-1 py-2 px-3 rounded-xl text-xs font-medium border transition-all ${form.sleepSchedule === type ? "bg-indigo-500/10 dark:bg-indigo-500/20 border-indigo-500 text-indigo-600 dark:text-indigo-300" : "bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"}`}>
                    {type === "EARLY_BIRD" ? "Early Bird" : type === "NIGHT_OWL" ? "Night Owl" : "Flexible"}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-sm font-medium mb-2 block text-slate-600 dark:text-slate-400">Noise Tolerance</label>
              <div className="flex gap-2">
                {(["QUIET", "MODERATE", "LOUD"] as const).map((type) => (
                  <button type="button" key={type}
                    onClick={() => setForm({ ...form, noiseLevel: type })}
                    className={`flex-1 py-2 px-3 rounded-xl text-xs font-medium border transition-all ${form.noiseLevel === type ? "bg-indigo-500/10 dark:bg-indigo-500/20 border-indigo-500 text-indigo-600 dark:text-indigo-300" : "bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"}`}>
                    {type === "QUIET" ? "Quiet" : type === "MODERATE" ? "Moderate" : "Lively"}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between p-4 rounded-xl bg-slate-100 dark:bg-slate-800/50 border border-slate-300 dark:border-slate-700">
              <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Smoker?</span>
              <button type="button" onClick={() => setForm({ ...form, isSmoker: !form.isSmoker })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${form.isSmoker ? 'bg-rose-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${form.isSmoker ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          </div>

          <button type="submit" disabled={isPending}
            className="w-full h-12 mt-4 rounded-xl text-sm font-bold transition-all hover:shadow-lg disabled:opacity-50 bg-indigo-500 hover:bg-indigo-400 text-white shadow-indigo-500/20">
            {isPending ? "Saving..." : "Save Profile"}
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}
