import { Routes, Route, Navigate, useLocation } from "react-router";
import { lazy, Suspense } from "react";
import { useAuth } from "@/hooks/useAuth";
import { LOGIN_PATH } from "@/const";
import { DEFAULT_AUTH_REDIRECT } from "@/lib/navigation";
import InteractiveBackground from "@/components/InteractiveBackground";
import Header from "@/components/Header";
import NotificationPermissionPrompt from "@/components/notifications/NotificationPermissionPrompt";
import AppStatusGate from "@/components/AppStatusGate";
import { Toaster } from "@/components/ui/sonner";
import { usePageTracking } from "@/hooks/usePageTracking";
import Login from "@/pages/Login";
import NotFound from "@/pages/NotFound";

const Hub = lazy(() => import("@/pages/Hub"));
const Habitat = lazy(() => import("@/pages/Habitat"));
const SpiritArena = lazy(() => import("@/pages/SpiritArena"));
const Zone01Profile = lazy(() => import("@/pages/Zone01Profile"));
const Admin = lazy(() => import("@/pages/Admin"));
const Talents = lazy(() => import("@/pages/Talents"));
const Squads = lazy(() => import("@/pages/Squads"));
const Piscine = lazy(() => import("@/pages/Piscine"));
const PiscineDetail = lazy(() => import("@/pages/PiscineDetail"));
const PiscineObjectDetail = lazy(() => import("@/pages/PiscineObjectDetail"));
const AuditDetail = lazy(() => import("@/pages/AuditDetail"));
const SquadAuditHubPage = lazy(() => import("@/pages/SquadAuditHub"));
const Projects = lazy(() => import("@/pages/Projects"));
const ProjectDetail = lazy(() => import("@/pages/ProjectDetail"));
const AuthCallback = lazy(() => import("@/pages/AuthCallback"));

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin"
          style={{ borderTopColor: "#6C5CE7", borderRightColor: "#A29BFE" }} />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to={LOGIN_PATH} replace />;
  }

  return (  
    <>
      <InteractiveBackground />

      {/* Main Content Layer (z-10) */}
      <div className="relative z-10 min-h-screen transition-colors duration-500 bg-transparent">
        <Header />
        <div className="pt-16">
          <AppStatusGate>{children}</AppStatusGate>
        </div>
      </div>
    </>
  );
}

export default function App() {
  const { pathname } = useLocation();
  usePageTracking();

  return (
    <>
      <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/auth/callback"
        element={
          <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#6C5CE7" }} /></div>}>
            <AuthCallback />
          </Suspense>
        }
      />
      <Route
        path="/admin"
        element={
          <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#A29BFE" }} /></div>}>
            <Admin />
          </Suspense>
        }
      />
      <Route
        path="/hub"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#6C5CE7" }} /></div>}>
              <Hub />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/habitat"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#eab308" }} /></div>}>
              <Habitat />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/spirit-arena"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#10b981" }} /></div>}>
              <SpiritArena />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/spirit"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#10b981" }} /></div>}>
              <SpiritArena />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/profile"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <Zone01Profile />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/profile/:login"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <Zone01Profile />
            </Suspense>
          </ProtectedRoute>
        }
      />

      <Route
        path="/Talents"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#3b82f6" }} /></div>}>
              <Talents />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/talents"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#3b82f6" }} /></div>}>
              <Talents />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/cohorts"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#3b82f6" }} /></div>}>
              <Talents />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/squads"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#a855f7" }} /></div>}>
              <Squads />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/squad-audit-hub"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#a855f7" }} /></div>}>
              <SquadAuditHubPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/piscine"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <Piscine />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/piscines"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <Piscine />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/piscine/:slug"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <PiscineDetail />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/piscines/:slug"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <PiscineDetail />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/piscine/:slug/subject/:objectId"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <PiscineObjectDetail mode="subject" />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/piscine/:slug/exercise/:objectId"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#06b6d4" }} /></div>}>
              <PiscineObjectDetail mode="exercise" />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#f97316" }} /></div>}>
              <Projects />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/project"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#f97316" }} /></div>}>
              <Projects />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects/:slug"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#f97316" }} /></div>}>
              <ProjectDetail />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/project/:slug"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#f97316" }} /></div>}>
              <ProjectDetail />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/audits/:auditId"
        element={
          <ProtectedRoute>
            <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-10 h-10 rounded-full border-2 border-transparent animate-spin" style={{ borderTopColor: "#00B4D8" }} /></div>}>
              <AuditDetail />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route path="/" element={<Navigate to={DEFAULT_AUTH_REDIRECT} replace />} />
      <Route path="*" element={<NotFound />} />
      </Routes>
      {pathname !== "/admin" && <NotificationPermissionPrompt />}
      <Toaster position="bottom-right" />
    </>
  );
}
