import { useState, useEffect, useRef } from "react";
import { motion, useSpring, useTransform, AnimatePresence } from "framer-motion";

import {
  TrendingUp,
  EyeOff,
  ArrowLeft,
  Loader2,
  Star,
  Trophy,
  Github,
  Linkedin,
  Globe,
  ChevronsUp,
  LogOut,
  BarChart3,
  Waves,
  Lock,
  Pencil,
  Link2,
  ExternalLink,
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";
import { lazy, Suspense } from "react";
import { useAuth } from "@/hooks/useAuth";
import { detectPiscineTech } from "@/lib/piscine-graphql";
import ModifyCardModal from "@/components/profile/ModifyCardModal";
import {
  createEmptyCardProfile,
  sanitizeDisplayHttpUrl,
  type CardProfileData,
} from "@/lib/card-profile";

const SkillRadar = lazy(() => import("@/components/SkillRadar"));

const PROFILE_QUERY = `
{
  user {
    id
    login
    auditRatio
    totalUp
    totalDown
    attrs
    cohort: events(where: {cohorts: {labelName: {_is_null: false}}}) {
      cohorts {
        labelName
      }
    }
    success: audits_aggregate(where: {closureType: {_eq: succeeded}}) {
      aggregate { count }
    }
    failed: audits_aggregate(where: {closureType: {_eq: failed}}) {
      aggregate { count }
    }
  }
  totalXP: transaction_aggregate(
    where: {
      type: { _eq: "xp" }
      event: { object: { name: { _eq: "Module" } } }
    }
  ) {
    aggregate { sum { amount } }
  }
  level: transaction_aggregate(
    where: {
      type: { _eq: "level" }
      event: { object: { name: { _eq: "Module" } } }
    }
  ) {
    aggregate { max { amount } }
  }
  skills: transaction(
    where: { type: { _ilike: "%skill%" } }
    order_by: { amount: desc }
  ) {
    type
    amount
  }
  projects: transaction(
    where: {
      type: { _eq: "xp" }
      event: { object: { name: { _eq: "Module" } } }
      object: { type: { _eq: "project" } }
    }
    order_by: { createdAt: desc }
  ) {
    amount
    createdAt
    path
    object { id name type }
  }
  xpTimeline: transaction(
    where: {
      type: { _eq: "xp" }
      event: { object: { name: { _eq: "Module" } } }
    }
    order_by: { createdAt: asc }
  ) {
    amount
    createdAt
    path
    object { name type }
  }
  projectProgress: progress(
    where: {
      isDone: { _eq: true }
      object: { type: { _eq: "project" } }
    }
    order_by: { updatedAt: desc }
  ) {
    grade
    path
    object { name }
  }
}
`;

const PEER_PROFILE_QUERY = `
query GetPeerProfile($login: String!) {
  event_user(
    where: { userLogin: { _eq: $login } }
    order_by: { createdAt: desc }
    limit: 50
  ) {
    eventId
    userLogin
    userName
    level
    userAuditRatio
    createdAt
    publicUser {
      avatarUrl
      firstName
      lastName
    }
    event {
      id
      path
      createdAt
      object {
        id
        name
        type
      }
    }
  }
}
`;

// ── XP level calculation ─────────────────────────────────────────────
// ── GraphQL Skills Mapping Helper ────────────────────────────────────
function mapIntraSkills(transactions: Array<{ type: string; amount: number }>) {
  if (!transactions || !Array.isArray(transactions)) return [];
  const skillsMap: Record<string, number> = {};
  transactions.forEach((tx) => {
    if (!tx.type) return;
    const name = tx.type.replace("skill_", "").toUpperCase();
    skillsMap[name] = Math.max(skillsMap[name] || 0, tx.amount);
  });
  return Object.entries(skillsMap).map(([subject, value]) => ({
    subject,
    value,
  }));
}

const getSkillBadge = (skillName: string) => {
  const lower = skillName.toLowerCase();
  if (lower.includes('go')) return { label: 'GO', color: 'text-cyan-400 border-cyan-400/30 bg-cyan-400/10' };
  if (lower.includes('js') || lower.includes('javascript')) return { label: 'JS', color: 'text-yellow-400 border-yellow-400/30 bg-yellow-400/10' };
  if (lower.includes('docker')) return { label: 'DOCKER', color: 'text-blue-400 border-blue-400/30 bg-blue-400/10' };
  if (lower.includes('git')) return { label: 'GIT', color: 'text-orange-400 border-orange-400/30 bg-orange-400/10' };
  if (lower.includes('html') || lower.includes('front-end')) return { label: skillName.replace('skill_', '').toUpperCase(), color: 'text-pink-400 border-pink-400/30 bg-pink-400/10' };
  if (lower.includes('back-end') || lower.includes('sql')) return { label: skillName.replace('skill_', '').toUpperCase(), color: 'text-emerald-400 border-emerald-400/30 bg-emerald-400/10' };
  return { label: skillName.replace('skill_', '').toUpperCase(), color: 'text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/50' }; // Fallback
};



function formatXp(xp: number): string {
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(2)} MB`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(1)} kB`;
  return `${xp} B`;
}





// ── Animated XP Counter ──────────────────────────────────────────────
function AnimatedXpCounter({ value }: { value: number }) {
  const spring = useSpring(0, { stiffness: 40, damping: 20 });
  const display = useTransform(spring, (v) => formatXp(Math.round(v)));
  const [text, setText] = useState(formatXp(0));
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    spring.set(value);
  }, [value, spring]);

  useEffect(() => {
    const unsub = display.on("change", (v) => setText(v));
    return unsub;
  }, [display]);

  return <span ref={ref}>{text}</span>;
}





function buildSmoothLinePath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  if (coords.length === 2) {
    return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)} L ${coords[1].x.toFixed(1)} ${coords[1].y.toFixed(1)}`;
  }

  let path = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.min(Math.max(p1.y + (p2.y - p0.y) / 6, Math.min(p1.y, p2.y)), Math.max(p1.y, p2.y));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.min(Math.max(p2.y - (p3.y - p1.y) / 6, Math.min(p1.y, p2.y)), Math.max(p1.y, p2.y));

    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return path;
}

// ── SVG Statistic Graphs ─────────────────────────────────────────────
function XpTimelineSvgGraph({
  transactions,
}: {
  transactions: Array<{ amount: number; createdAt: string; path: string; object?: { name?: string } }>;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const sorted = [...transactions]
    .filter((t) => t.amount > 0 && t.createdAt)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const pointsData = sorted.reduce<
    Array<{ label: string; amount: number; cumulative: number; date: Date }>
  >((acc, t) => {
    const prevTotal = acc.length > 0 ? acc[acc.length - 1].cumulative : 0;
    const label = t.object?.name || t.path.split("/").filter(Boolean).pop() || "Project";
    acc.push({
      label,
      amount: t.amount,
      cumulative: prevTotal + t.amount,
      date: new Date(t.createdAt),
    });
    return acc;
  }, []);

  if (pointsData.length === 0) {
    return (
      <div className="h-[248px] flex items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
        No XP timeline data recorded yet
      </div>
    );
  }

  const width = 600;
  const height = 270;
  const padL = 56;
  const padR = 16;
  const padT = 20;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxY = Math.max(...pointsData.map((p) => p.cumulative), 1);

  const coords = pointsData.map((p, i) => {
    const x =
      pointsData.length === 1
        ? padL + plotW / 2
        : padL + (i / (pointsData.length - 1)) * plotW;
    const y = padT + plotH - (p.cumulative / maxY) * plotH;
    return { ...p, x, y };
  });

  const linePath = buildSmoothLinePath(coords);
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  const activeIdx = hoveredIdx !== null ? hoveredIdx : coords.length - 1;
  const activePoint = coords[activeIdx];
  const hitWidth = coords.length > 1 ? plotW / coords.length : plotW;

  return (
    <div className="flex-1 flex flex-col justify-between gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800/80">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-200 capitalize truncate">
            {activePoint.label.replace(/-/g, " ")}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
            {activePoint.date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
            <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
            {pointsData.length} milestones
          </p>
        </div>
        <div className="text-right font-mono tabular-nums shrink-0">
          <p className="text-sm font-bold text-cyan-600 dark:text-cyan-400">
            {formatXp(activePoint.cumulative)}
          </p>
          <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
            +{formatXp(activePoint.amount)} earned
          </p>
        </div>
      </div>

      <div className="flex-1 flex items-center">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto overflow-visible select-none text-slate-700 dark:text-slate-200"
          role="img"
          aria-label="XP progress over time chart"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            <linearGradient id="xpAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.32" />
              <stop offset="65%" stopColor="#6366F1" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="xpLineGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#2DD4BF" />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padT + plotH - ratio * plotH;
            return (
              <g key={ratio}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity={ratio === 0 ? 0.16 : 0.08}
                  strokeDasharray={ratio === 0 ? undefined : "3 4"}
                />
                <text
                  x={padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10"
                  className="font-mono"
                  fill="currentColor"
                  fillOpacity={0.5}
                >
                  {formatXp(Math.round(maxY * ratio))}
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill="url(#xpAreaGrad)" />
          <path
            d={linePath}
            fill="none"
            stroke="url(#xpLineGrad)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          <line
            x1={activePoint.x}
            y1={padT}
            x2={activePoint.x}
            y2={padT + plotH}
            stroke="#22D3EE"
            strokeOpacity={0.45}
            strokeDasharray="3 3"
          />

          <circle
            cx={activePoint.x}
            cy={activePoint.y}
            r={10}
            fill="#22D3EE"
            fillOpacity={0.18}
          />

          {coords.map((c, idx) => {
            const isActive = idx === activeIdx;
            return (
              <g key={idx}>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isActive ? 5 : 2.75}
                  fill={isActive ? "#2DD4BF" : "#06B6D4"}
                  stroke="currentColor"
                  strokeOpacity={isActive ? 0.85 : 0.25}
                  strokeWidth={isActive ? 2 : 1}
                />
                <rect
                  x={Math.max(padL, c.x - hitWidth / 2)}
                  y={padT}
                  width={hitWidth}
                  height={plotH}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setHoveredIdx(idx)}
                />
              </g>
            );
          })}

          <text x={padL} y={height - 6} fontSize="10" className="font-mono" fill="currentColor" fillOpacity={0.55}>
            {coords[0].date.toLocaleDateString(undefined, { month: "short", year: "2-digit" })}
          </text>
          <text x={width - padR} y={height - 6} textAnchor="end" fontSize="10" className="font-mono" fill="currentColor" fillOpacity={0.55}>
            {coords[coords.length - 1].date.toLocaleDateString(undefined, { month: "short", year: "2-digit" })}
          </text>
        </svg>
      </div>
    </div>
  );
}

function XpByProjectSvgGraph({
  projects,
}: {
  projects: Array<{ name: string; amount: number }>;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const topProjects = [...projects]
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 7);

  if (topProjects.length === 0) {
    return (
      <div className="h-[248px] flex items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
        No project XP data recorded yet
      </div>
    );
  }

  const maxVal = Math.max(...topProjects.map((p) => p.amount), 1);
  const totalTopXp = topProjects.reduce((sum, p) => sum + p.amount, 0);
  const activeIdx = hoveredIdx !== null ? hoveredIdx : 0;
  const active = topProjects[activeIdx];
  const activeShare = totalTopXp > 0 ? Math.round((active.amount / totalTopXp) * 100) : 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800/80">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-200 capitalize truncate">
            {active.name.replace(/-/g, " ")}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
            Rank #{activeIdx + 1} of {topProjects.length}
            <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
            {activeShare}% share
          </p>
        </div>
        <div className="text-right font-mono tabular-nums shrink-0">
          <p className="text-sm font-bold text-indigo-600 dark:text-indigo-400">
            +{formatXp(active.amount)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {active.amount.toLocaleString()} B
          </p>
        </div>
      </div>

      <div className="space-y-2.5" onMouseLeave={() => setHoveredIdx(null)}>
        {topProjects.map((proj, idx) => {
          const pct = Math.max(4, Math.round((proj.amount / maxVal) * 100));
          const isActive = idx === activeIdx;

          return (
            <div
              key={`${proj.name}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              className={`group rounded-lg px-2.5 py-1.5 transition-colors cursor-default ${
                isActive
                  ? "bg-slate-100/90 dark:bg-slate-800/70"
                  : "hover:bg-slate-100/50 dark:hover:bg-slate-800/40"
              }`}
            >
              <div className="flex items-center justify-between gap-3 text-xs mb-1.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-slate-500 w-4 shrink-0">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <span
                    className={`capitalize truncate font-medium transition-colors ${
                      isActive
                        ? "text-slate-900 dark:text-white"
                        : "text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    {proj.name.replace(/-/g, " ")}
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                  +{formatXp(proj.amount)}
                </span>
              </div>

              <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isActive
                      ? "bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-400"
                      : "bg-gradient-to-r from-indigo-500/80 to-violet-400/80"
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Main Page Component ──────────────────────────────────────────────
export default function Zone01Profile() {
  const navigate = useNavigate();
  const { login: routeLogin } = useParams<{ login?: string }>();
  const { user: authUser, logout } = useAuth();
  const [imgError, setImgError] = useState(false);

  const [showAllSkills, setShowAllSkills] = useState(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [showModifyCardModal, setShowModifyCardModal] = useState(false);
  const [cardProfile, setCardProfile] = useState<CardProfileData | null>(null);

  const [profileData, setProfileData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isViewingPeer = Boolean(
    routeLogin &&
      authUser?.login &&
      routeLogin.toLowerCase() !== String(authUser.login).toLowerCase()
  );

  const loadCardProfile = async (login: string) => {
    const clean = login.trim();
    if (!clean) return;
    try {
      const res = await fetch(`/api/card-profile/${encodeURIComponent(clean)}`);
      if (!res.ok) {
        setCardProfile(createEmptyCardProfile(clean));
        return;
      }
      const json = (await res.json()) as { ok?: boolean; profile?: CardProfileData };
      setCardProfile(json.ok && json.profile ? json.profile : createEmptyCardProfile(clean));
    } catch {
      setCardProfile(createEmptyCardProfile(clean));
    }
  };

  const fetchProfile = async () => {
    const token = localStorage.getItem('jwt');
    if (!token) { navigate('/login'); return; }
    setIsLoading(true);
    setError(null);
    setImgError(false);
    try {
      if (isViewingPeer && routeLogin) {
        const res = await fetch('https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          body: JSON.stringify({
            query: PEER_PROFILE_QUERY,
            variables: { login: routeLogin },
          }),
        });
        const json = await res.json();
        if (json.errors) {
          if (JSON.stringify(json.errors).includes('JWT')) {
            localStorage.removeItem('jwt');
            navigate('/login');
            return;
          }
          throw new Error(json.errors[0]?.message || 'GraphQL error');
        }
        const rows: any[] = json.data?.event_user || [];
        if (rows.length === 0) {
          throw new Error(`No Zone 01 records found for @${routeLogin}`);
        }
        const moduleRow =
          rows.find((r) => (r.event?.path || '').toLowerCase() === '/oujda/module') ||
          rows.find((r) => !(r.event?.path || '').toLowerCase().includes('piscine')) ||
          rows[0];
        const firstRow = moduleRow || rows[0];
        const firstName = firstRow.publicUser?.firstName || '';
        const lastName = firstRow.publicUser?.lastName || '';
        const rawAvatar = firstRow.publicUser?.avatarUrl || null;
        let avatarUrl: string;
        if (!rawAvatar) {
          avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(firstName || routeLogin)}`;
        } else if (typeof rawAvatar === 'string' && (rawAvatar.startsWith('http://') || rawAvatar.startsWith('https://'))) {
          avatarUrl = rawAvatar;
        } else if (typeof rawAvatar === 'string' && rawAvatar.startsWith('/')) {
          avatarUrl = `https://learn.zone01oujda.ma${rawAvatar}`;
        } else {
          avatarUrl = `https://learn.zone01oujda.ma/git/avatars/${rawAvatar}`;
        }

        const cohortLabel =
          rows.find((r) => r.event?.cohorts?.[0]?.labelName)?.event?.cohorts?.[0]?.labelName ||
          null;

        const eventParticipations = rows.map((r) => {
          const evPath = r.event?.path || '';
          const evName = r.event?.object?.name || evPath.split('/').filter(Boolean).pop() || `Event #${r.eventId}`;
          const evType = (r.event?.object?.type || '').toLowerCase();
          const isPiscine =
            evType.includes('piscine') ||
            evName.toLowerCase().includes('piscine') ||
            evPath.toLowerCase().includes('piscine');
          const tech = isPiscine ? detectPiscineTech(evName, evPath) : null;
          return {
            eventId: Number(r.eventId || r.event?.id),
            name: evName,
            path: evPath,
            level: Number(r.level) || 0,
            auditRatio: Math.round((Number(r.userAuditRatio) || 0) * 10) / 10,
            createdAt: r.event?.createdAt || r.createdAt || null,
            isPiscine,
            piscineSlug: tech?.slug || null,
          };
        });

        const resolvedPeerLogin = firstRow.userLogin || routeLogin;
        setProfileData({
          isPeer: true,
          id: routeLogin,
          login: resolvedPeerLogin,
          firstName,
          lastName,
          avatarUrl,
          auditRatio: Math.round((Number(firstRow.userAuditRatio) || 0) * 10) / 10,
          totalUp: 0,
          totalDown: 0,
          totalXp: null,
          level: Number(firstRow.level) || 0,
          skillsData: [],
          projects: [],
          xpTimeline: [],
          projectsPassCount: 0,
          projectsFailCount: 0,
          cohortLabel,
          successAudits: 0,
          failedAudits: 0,
          eventParticipations,
        });
        void loadCardProfile(resolvedPeerLogin);
        return;
      }

      const res = await fetch('https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify({ query: PROFILE_QUERY }),
      });
      const json = await res.json();
      if (json.errors) {
        if (JSON.stringify(json.errors).includes('JWT')) {
          localStorage.removeItem('jwt');
          navigate('/login');
          return;
        }
        throw new Error(json.errors[0]?.message || 'GraphQL error');
      }
      const d = json.data;
      const u = d.user[0];
      const firstName = u.attrs?.firstName || '';
      const lastName = u.attrs?.lastName || '';
      const rawAvatar = u.avatarUrl || u.attrs?.avatarUrl || u.attrs?.image;
      let avatarUrl: string;
      if (!rawAvatar) {
        avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(firstName || u.login || 'User')}`;
      } else if (typeof rawAvatar === 'string' && (rawAvatar.startsWith('http://') || rawAvatar.startsWith('https://'))) {
        avatarUrl = rawAvatar;
      } else if (typeof rawAvatar === 'string' && rawAvatar.startsWith('/')) {
        avatarUrl = `https://learn.zone01oujda.ma${rawAvatar}`;
      } else {
        avatarUrl = `https://learn.zone01oujda.ma/git/avatars/${rawAvatar}`;
      }

      const projectProgress = d.projectProgress || [];
      const projectsPassCount = projectProgress.filter((p: any) => Number(p.grade) >= 1).length;
      const projectsFailCount = projectProgress.filter((p: any) => Number(p.grade) < 1).length;

      setProfileData({
        isPeer: false,
        id: u.id, login: u.login, firstName, lastName,
        avatarUrl,
        auditRatio: Math.round((u.auditRatio || 0) * 10) / 10,
        totalUp: u.totalUp || 0, totalDown: u.totalDown || 0,
        totalXp: d.totalXP?.aggregate?.sum?.amount || 0,
        level: d.level?.aggregate?.max?.amount || 0,
        skillsData: d.skills || [],
        projects: (d.projects || []).map((p: any) => ({ ...p, name: p.object?.name || p.path?.split('/').pop() || '', path: p.path })),
        xpTimeline: d.xpTimeline || d.projects || [],
        projectsPassCount,
        projectsFailCount,
        cohortLabel: u.cohort?.[0]?.cohorts?.[0]?.labelName || null,
        successAudits: u.success?.aggregate?.count || 0,
        failedAudits: u.failed?.aggregate?.count || 0,
        eventParticipations: [],
      });
      void loadCardProfile(u.login);
    } catch (err: any) {
      setError(err.message || 'Failed to load profile');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { fetchProfile(); }, [routeLogin, isViewingPeer]);

  const displayLevel = profileData?.level ?? 0;
  const displayProgress = 0;
  const rawSkills = profileData?.skillsData
    ? Array.from(
        new Map(
          [...profileData.skillsData].map((item: any) => [item.type || item.name || item, item])
        ).values()
      )
    : [];
  const visibleSkills = rawSkills.slice(0, 6);
  const extraSkillsCount = rawSkills.length > 6 ? rawSkills.length - 6 : 0;

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
        <Loader2 size={48} className="animate-spin mb-4" style={{ color: "#00B4D8" }} />
        <p className="text-sm" style={{ color: "hsl(var(--foreground) / 0.5)" }}>
          Loading profile...
        </p>
      </div>
    );
  }

  if (error || !profileData) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12">
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-10"
        >
          <div
            className="w-16 h-16 mx-auto mb-4 rounded-2xl flex items-center justify-center"
            style={{ background: "rgba(255,107,107,0.1)" }}
          >
            <EyeOff size={32} color="#FF6B6B" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Profile Not Found
          </h1>
          <p style={{ color: "hsl(var(--foreground) / 0.45)" }} className="text-sm max-w-sm mx-auto mb-6">
            {error || "Could not locate this user in the Nexus database."}
          </p>
          <Link
            to="/hub"
            className="flex items-center justify-center gap-2 text-sm transition-colors hover:text-foreground mx-auto"
            style={{ color: "hsl(var(--foreground) / 0.4)" }}
          >
            <ArrowLeft size={14} />
            Back to Hub
          </Link>
        </motion.div>
      </div>
    );
  }

  // ── Data loaded → Bento Grid Dashboard ─────────────────────
  const initials =
    (profileData.firstName?.[0] || "") + (profileData.lastName?.[0] || profileData.login?.[0] || "");
  
  const cohortLabel = profileData?.cohortLabel || "Unknown Cohort";
  const isOwnCard =
    !profileData.isPeer &&
    Boolean(authUser?.login) &&
    String(profileData.login || "").toLowerCase() === String(authUser?.login || "").toLowerCase();

  const resolvedCard = cardProfile ?? createEmptyCardProfile(profileData.login || "");
  const cardHeadline = resolvedCard.headline?.trim() || null;
  const cardBio = resolvedCard.bio?.trim() || null;
  const cardGithubUrl = sanitizeDisplayHttpUrl(resolvedCard.githubUrl);
  const cardLinkedinUrl = sanitizeDisplayHttpUrl(resolvedCard.linkedinUrl);
  const cardPortfolioUrl = sanitizeDisplayHttpUrl(resolvedCard.portfolioUrl);
  const cardCustomLinks = (resolvedCard.customLinks || [])
    .map((item) => {
      const label = item.label?.trim();
      const url = sanitizeDisplayHttpUrl(item.url);
      return label && url ? { label, url } : null;
    })
    .filter((item): item is { label: string; url: string } => item !== null)
    .slice(0, 4);

  const hasSocialLinks = Boolean(cardGithubUrl || cardLinkedinUrl || cardPortfolioUrl);
  const hasCardExtras = Boolean(cardBio || hasSocialLinks || cardCustomLinks.length > 0);

  return (
    <div className="min-h-screen px-6 py-8 max-w-[1200px] mx-auto">
      {/* Page header */}
      <motion.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center justify-between mb-8"
      >
        <div className="flex items-center gap-3">
          <Link
            to="/hub"
            className="flex items-center gap-1.5 text-sm transition-colors hover:text-foreground"
            style={{ color: "hsl(var(--foreground) / 0.4)" }}
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-foreground">Talent Dashboard</h1>
            <p className="text-xs" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
              Zone 01 Oujda — Intra Profile
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => fetchProfile()}
            className="text-xs px-4 py-2 rounded-xl transition-all duration-200"
            style={{
              background: "hsl(var(--foreground) / 0.06)",
              border: "1px solid hsl(var(--foreground) / 0.08)",
              color: "hsl(var(--foreground) / 0.5)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "rgba(0,180,216,0.4)";
              e.currentTarget.style.color = "#00B4D8";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "";
              e.currentTarget.style.color = "";
            }}
          >
            Refresh Data
          </button>
          <button
            onClick={() => logout()}
            className="text-xs px-3 py-2 rounded-xl transition-all duration-200 flex items-center gap-1.5 text-red-400 hover:bg-red-500/10 border border-red-500/20"
            title="Log out"
          >
            <LogOut size={14} />
            Log Out
          </button>
        </div>
      </motion.div>

      {/* ── Bento Grid ───────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 max-w-7xl mx-auto w-full">
        {/* ── Profile Card ──────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-12 lg:col-span-5 lg:row-span-2 flex flex-col relative overflow-hidden rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          {isOwnCard && (
            <div className="relative z-20 flex justify-end mb-2">
              <button
                type="button"
                onClick={() => setShowModifyCardModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border border-slate-200/90 dark:border-slate-700/80 hover:border-cyan-500/50 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors shadow-sm cursor-pointer"
              >
                <Pencil size={12} />
                Modify Card
              </button>
            </div>
          )}

          {/* Decorative gradient orb */}
          <div
            className="absolute -bottom-24 -left-24 w-56 h-56 rounded-full pointer-events-none opacity-40"
            style={{
              background: "radial-gradient(circle, rgba(0,180,216,0.2), transparent 70%)",
            }}
          />

          <div className="relative z-10 flex flex-col items-center text-center gap-4 h-full justify-center">
            {/* Avatar */}
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.2, type: "spring", stiffness: 120 }}
              className="relative"
            >
              {profileData.avatarUrl && !imgError ? (
                <img
                  src={profileData.avatarUrl}
                  alt={profileData.login}
                  onError={() => setImgError(true)}
                  className="w-28 h-28 rounded-3xl object-cover"
                  style={{
                    border: "3px solid rgba(0,180,216,0.3)",
                    boxShadow: "0 8px 40px rgba(0,180,216,0.2)",
                  }}
                />
              ) : (
                <div
                  className="w-28 h-28 rounded-3xl flex items-center justify-center text-3xl font-bold text-white"
                  style={{
                    background: "linear-gradient(135deg, #00B4D8, #0077B6)",
                    boxShadow: "0 8px 40px rgba(0,180,216,0.25)",
                  }}
                >
                  {initials.toUpperCase()}
                </div>
              )}
              {/* Online indicator dot */}
              <div
                className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2"
                style={{
                  background: "#00E676",
                  borderColor: "#0A0A0F",
                  boxShadow: "0 0 12px rgba(0,230,118,0.4)",
                }}
              />
            </motion.div>

            {/* Name, Headline & Login */}
            <div className="flex flex-col items-center">
              <h2 className="text-2xl font-bold text-foreground">
                {profileData.firstName} {profileData.lastName}
              </h2>
              {cardHeadline && (
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300 mt-1 max-w-xs truncate">
                  {cardHeadline}
                </p>
              )}
              <div className="flex flex-col items-center mt-1">
                <span className="text-sm font-medium text-cyan-400">@{profileData.login}</span>
                <div className="flex items-center justify-center">
                  <div className="mt-2 inline-flex items-center px-4 py-1.5 bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 text-sm font-bold rounded-full border border-purple-200 dark:border-purple-500/30 shadow-sm">
                    {cohortLabel}
                  </div>
                </div>
              </div>
            </div>

            {/* Quick stats badges */}
            <div className="flex gap-3 flex-wrap justify-center">
              <span
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full"
                style={{
                  background: "rgba(0,180,216,0.1)",
                  border: "1px solid rgba(0,180,216,0.2)",
                  color: "#00B4D8",
                }}
              >
                <Star size={12} />
                Level {displayLevel}
              </span>
              <button
                onClick={() => setShowProjectsModal(true)}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full hover:scale-105 active:scale-95 transition-all duration-300 cursor-pointer"
                style={{
                  background: "rgba(0,230,118,0.1)",
                  border: "1px solid rgba(0,230,118,0.2)",
                  color: "#00E676",
                }}
              >
                <Trophy size={12} />
                {(profileData as any).projects?.length || 0} Projects
              </button>
            </div>

            {hasCardExtras && (
              <>
                <div className="w-full h-px bg-slate-200 dark:bg-slate-800/60 my-1" />

                {cardBio && (
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed text-center px-3 max-w-sm break-words">
                    {cardBio}
                  </p>
                )}

                {hasSocialLinks && (
                  <div className="flex items-center justify-center gap-3">
                    {cardGithubUrl && (
                      <a
                        href={cardGithubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="GitHub"
                        title="GitHub"
                        className="p-2.5 rounded-full bg-slate-100 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:bg-cyan-500/10 hover:text-cyan-600 dark:hover:text-cyan-400 border border-slate-200/70 dark:border-slate-700/60 hover:border-cyan-500/40 transition-colors"
                      >
                        <Github size={17} />
                      </a>
                    )}
                    {cardLinkedinUrl && (
                      <a
                        href={cardLinkedinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="LinkedIn"
                        title="LinkedIn"
                        className="p-2.5 rounded-full bg-slate-100 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:bg-cyan-500/10 hover:text-cyan-600 dark:hover:text-cyan-400 border border-slate-200/70 dark:border-slate-700/60 hover:border-cyan-500/40 transition-colors"
                      >
                        <Linkedin size={17} />
                      </a>
                    )}
                    {cardPortfolioUrl && (
                      <a
                        href={cardPortfolioUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Portfolio"
                        title="Portfolio"
                        className="p-2.5 rounded-full bg-slate-100 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:bg-cyan-500/10 hover:text-cyan-600 dark:hover:text-cyan-400 border border-slate-200/70 dark:border-slate-700/60 hover:border-cyan-500/40 transition-colors"
                      >
                        <Globe size={17} />
                      </a>
                    )}
                  </div>
                )}

                {cardCustomLinks.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-2 max-w-sm">
                    {cardCustomLinks.map((link, idx) => (
                      <a
                        key={`${link.label}-${idx}`}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-slate-100/90 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700/70 hover:border-cyan-500/40 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors"
                      >
                        <Link2 size={12} className="text-cyan-500 shrink-0" />
                        <span>{link.label}</span>
                        <ExternalLink size={11} className="opacity-60 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* Tech Stack / Skills */}
            {rawSkills.length > 0 && (
              <div className="mt-2 w-full">
                <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-500 text-center mb-2">
                  Skills
                </h4>
                <div className="flex flex-wrap items-center justify-center gap-2 max-w-[280px] mx-auto">
                  {visibleSkills.map((skillObj: any, idx: number) => {
                    const badge = getSkillBadge(skillObj.type || skillObj.name || skillObj);
                    return (
                      <span key={idx} className={`px-2.5 py-1 text-[10px] font-black tracking-widest border rounded-md shadow-sm uppercase flex items-center gap-1 transition-all hover:scale-105 ${badge.color}`}>
                        {badge.label}
                      </span>
                    );
                  })}
                  {extraSkillsCount > 0 && (
                    <button 
                      onClick={() => setShowAllSkills(true)} 
                      className="px-2 py-1 text-[10px] font-black bg-slate-200 dark:bg-slate-800/40 text-slate-600 dark:text-slate-500 border border-slate-300 dark:border-slate-700/30 rounded-md hover:bg-slate-300 dark:hover:bg-slate-700/60 transition-all cursor-pointer"
                    >
                      +{extraSkillsCount}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </motion.div>

        {/* ── XP Total Card ──────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-6 lg:col-span-4 flex flex-col relative overflow-hidden rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          <div className="flex flex-col h-full justify-between gap-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium" style={{ color: "hsl(var(--foreground) / 0.4)" }}>
                Total XP
              </span>
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center"
                style={{ background: "rgba(0,230,118,0.1)" }}
              >
                <TrendingUp size={16} color="#00E676" />
              </div>
            </div>
            <div>
              {profileData.isPeer ? (
                <>
                  <p className="text-xl font-bold text-slate-500 dark:text-slate-400 tracking-tight flex items-center gap-2">
                    <Lock size={16} />
                    Private under RLS
                  </p>
                  <p className="text-xs mt-1" style={{ color: "hsl(var(--foreground) / 0.35)" }}>
                    Detailed XP transactions are private to @{profileData.login}.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-3xl font-bold text-foreground tracking-tight">
                    <AnimatedXpCounter value={profileData.totalXp ?? 0} />
                  </p>
                  <p className="text-xs mt-1" style={{ color: "hsl(var(--foreground) / 0.35)" }}>
                    {(profileData.totalXp ?? 0).toLocaleString()} bytes earned
                  </p>
                </>
              )}
            </div>
          </div>
        </motion.div>

        {/* ── Current Level Card ─────────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-6 lg:col-span-3 flex items-center justify-center p-4 relative overflow-hidden rounded-3xl bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          <div className="relative flex items-center justify-center w-48 h-48 group">
            {/* Dotted Outer Circle */}
            <svg
              className="absolute inset-0 w-full h-full text-slate-200 dark:text-slate-700/50 group-hover:text-purple-400 dark:group-hover:text-purple-500/50 transition-colors duration-500 transform group-hover:rotate-12"
              viewBox="0 0 100 100"
            >
              <circle
                cx="50"
                cy="50"
                r="47"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="2 6"
                fill="transparent"
              />
            </svg>

            {/* Circular Progress SVG */}
            <svg className="w-40 h-40 transform -rotate-90" viewBox="0 0 100 100">
              <defs>
                <linearGradient id="level-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#A29BFE" />
                  <stop offset="100%" stopColor="#6C5CE7" />
                </linearGradient>
                <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Background track circle */}
              <circle
                cx="50"
                cy="50"
                r="42"
                className="text-slate-200 dark:text-slate-800/50"
                stroke="currentColor"
                strokeWidth="6"
                fill="transparent"
              />

              {/* Glowing progress circle */}
              <motion.circle
                cx="50"
                cy="50"
                r="42"
                stroke="url(#level-gradient)"
                strokeWidth="6"
                strokeLinecap="round"
                fill="transparent"
                strokeDasharray="263.89"
                initial={{ strokeDashoffset: 263.89 }}
                animate={{ strokeDashoffset: 263.89 - (263.89 * displayProgress) / 100 }}
                transition={{ duration: 1.2, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
                filter="url(#glow)"
              />
            </svg>

            {/* Centered Level Text */}
            <div className="absolute flex flex-col items-center justify-center text-center">
              <ChevronsUp size={24} className="text-purple-400 animate-bounce mb-1" />
              <span 
                className="text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight"
                style={{ textShadow: "0 0 10px rgba(162,155,254,0.5)" }}
              >
                {displayLevel}
              </span>
              <span className="text-[10px] text-slate-500 uppercase tracking-widest mt-1">
                Level
              </span>
              <span className="text-[10px] font-mono text-purple-400 mt-0.5">
                {displayProgress}%
              </span>
            </div>
          </div>
        </motion.div>

        {/* ── Skill Radar Card ───────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-1 md:col-span-12 lg:col-span-7 flex flex-col relative overflow-hidden p-6 justify-center items-center rounded-3xl bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50 shadow-[0_8px_32px_rgba(0,0,0,0.05)] dark:shadow-xl"
        >
          <Suspense fallback={<div className="h-[350px] flex items-center justify-center"><Loader2 className="animate-spin text-purple-500" size={24} /></div>}>
            <SkillRadar skillsData={mapIntraSkills(profileData.skillsData || [])} />
          </Suspense>
        </motion.div>
      </div>

      {profileData.isPeer ? (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.25 }}
          className="mt-10 w-full space-y-6"
        >
          <div className="rounded-3xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Waves size={18} className="text-cyan-400" />
                  Event &amp; Piscine Participations
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Public cohort records from Zone 01 <code className="font-mono">event_user</code>
                </p>
              </div>
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                Audit Ratio: {profileData.auditRatio}
              </span>
            </div>

            {profileData.eventParticipations && profileData.eventParticipations.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {profileData.eventParticipations.map((ep: any) => (
                  <div
                    key={`${ep.eventId}-${ep.path}`}
                    className="rounded-2xl p-4 bg-white/50 dark:bg-slate-800/45 border border-slate-200/60 dark:border-slate-700/50 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-foreground truncate">{ep.name}</span>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-500">
                          Lvl {ep.level}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-1">
                        {ep.path}
                      </p>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200/50 dark:border-slate-700/40">
                      <span>Audit: {ep.auditRatio.toFixed(2)}</span>
                      {ep.isPiscine && ep.piscineSlug && (
                        <Link
                          to={`/piscine/${ep.piscineSlug}?eventId=${ep.eventId}`}
                          className="text-cyan-500 hover:text-cyan-400 font-semibold no-underline"
                        >
                          View Piscine →
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">No public event records found.</p>
            )}
          </div>
        </motion.div>
      ) : (
        <>
          {/* ── Audit Stats Section ────────────────── */}
          <motion.div
            initial={{ opacity: 0, y: 28 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="mt-12 w-full"
          >
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
                  Audit Performance
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Audit ratio and success metrics.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="rounded-2xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50">
                <p className="text-xs font-medium mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Audit Ratio</p>
                <p className="text-3xl font-bold text-foreground">{profileData.auditRatio}</p>
                <p className="text-xs text-slate-500 mt-1">
                  Done: {formatXp(profileData.totalUp)} • Received: {formatXp(profileData.totalDown)}
                </p>
              </div>
              <div className="rounded-2xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50">
                <p className="text-xs font-medium mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Successful Audits</p>
                <p className="text-3xl font-bold text-emerald-500">{profileData.successAudits}</p>
              </div>
              <div className="rounded-2xl p-6 bg-white/40 dark:bg-slate-900/40 backdrop-blur-xl border border-white/60 dark:border-slate-700/50">
                <p className="text-xs font-medium mb-2" style={{ color: "hsl(var(--foreground) / 0.4)" }}>Failed Audits</p>
                <p className="text-3xl font-bold text-red-400">{profileData.failedAudits}</p>
              </div>
            </div>
          </motion.div>

          {/* ── Statistics & Progress Section ────────────────── */}
          <motion.div
            initial={{ opacity: 0, y: 28 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="mt-12 w-full"
          >
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-5">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-cyan-500/10 border border-cyan-500/20 text-cyan-600 dark:text-cyan-400">
                  <BarChart3 size={18} />
                </div>
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    Statistics &amp; Progress
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Cumulative XP trajectory and top project contributions
                  </p>
                </div>
              </div>

              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {(profileData.projects || []).length} projects tracked
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
              <div className="rounded-2xl p-6 bg-white/75 dark:bg-slate-900/60 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800 flex flex-col">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
                    XP Earned Over Time
                  </h3>
                  <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                    Timeline
                  </span>
                </div>
                <XpTimelineSvgGraph transactions={profileData.xpTimeline || []} />
              </div>

              <div className="rounded-2xl p-6 bg-white/75 dark:bg-slate-900/60 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800 flex flex-col">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
                    XP Earned by Project
                  </h3>
                  <span className="text-[11px] font-mono uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    Top Contributors
                  </span>
                </div>
                <XpByProjectSvgGraph projects={profileData.projects || []} />
              </div>
            </div>
          </motion.div>
        </>
      )}

      <AnimatePresence>
        {showAllSkills && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/20 dark:bg-slate-950/60 backdrop-blur-md animate-in fade-in duration-200" onClick={() => setShowAllSkills(false)}>
            <div 
              className="relative w-full max-w-lg p-6 shadow-2xl glass-modal rounded-3xl flex flex-col max-h-[80vh]" 
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6 shrink-0">
                <h3 className="text-sm font-black tracking-widest uppercase text-purple-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" />
                  Complete Skill Arsenal
                </h3>
                <button onClick={() => setShowAllSkills(false)} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-200 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-300 dark:hover:bg-slate-700 transition-all">✕</button>
              </div>
              
              <div className="flex flex-wrap gap-2.5 overflow-y-auto pr-2 custom-scrollbar">
                {rawSkills.map((skillObj: any, idx: number) => {
                  const badge = getSkillBadge(skillObj.type || skillObj.name || skillObj);
                  return (
                    <span key={idx} className={`px-4 py-2 text-xs font-black tracking-widest border rounded-xl flex items-center gap-2 ${badge.color}`}>
                      {badge.label}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showProjectsModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/20 dark:bg-slate-950/60 backdrop-blur-md"
            onClick={() => setShowProjectsModal(false)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="relative w-full max-w-lg p-6 bg-[#0f172a]/90 backdrop-blur-xl border border-white/10 shadow-2xl rounded-2xl text-white flex flex-col max-h-[80vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6 shrink-0">
                <h3 className="text-sm font-black tracking-widest uppercase text-teal-400 flex items-center gap-2">
                  <Trophy size={16} className="text-teal-400" />
                  Completed Projects
                </h3>
                <button
                  onClick={() => setShowProjectsModal(false)}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-2.5 overflow-y-auto pr-2 custom-scrollbar">
                {(profileData as any).projects && (profileData as any).projects.length > 0 ? (
                  (profileData as any).projects.map((proj: any, idx: number) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 transition-all duration-200 group"
                    >
                      <div className="flex flex-col min-w-0 pr-4">
                        <span className="text-sm font-semibold text-white tracking-wide truncate capitalize group-hover:text-teal-300 transition-colors">
                          {proj.name.replace(/-/g, " ")}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-1 truncate max-w-xs">
                          {proj.path}
                        </span>
                      </div>
                      <div className="flex flex-col items-end shrink-0">
                        <span className="text-xs font-bold text-teal-400">
                          +{formatXp(proj.amount)}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-1">
                          {new Date(proj.createdAt).toLocaleDateString(undefined, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-center text-slate-400 py-8 text-sm">
                    No completed projects found.
                  </p>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <ModifyCardModal
        open={showModifyCardModal}
        onClose={() => setShowModifyCardModal(false)}
        onSaved={(updated) => setCardProfile(updated)}
        initialProfile={resolvedCard}
        ownerDisplay={{
          firstName: profileData.firstName || "",
          lastName: profileData.lastName || "",
          login: profileData.login || "",
          avatarUrl: profileData.avatarUrl && !imgError ? profileData.avatarUrl : null,
          initials,
          cohortLabel,
        }}
      />
    </div>
  );
}
