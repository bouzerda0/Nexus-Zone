 
import {
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Tooltip,
} from "recharts";

interface SkillData {
  subject: string;
  value: number;
}

interface SkillRadarProps {
  skillsData: SkillData[];
}

const CustomTooltip = ({ active, payload }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-white/90 dark:bg-slate-950/80 backdrop-blur-md border border-purple-500/30 rounded-xl px-3 py-2 shadow-xl pointer-events-none">
        <p className="text-xs font-bold text-slate-800 dark:text-slate-100 uppercase tracking-widest mb-1">
          {payload[0].payload.subject}
        </p>
        <p className="text-sm font-black text-purple-400 drop-shadow-[0_0_8px_rgba(168,85,247,0.8)]">
          {payload[0].value}%
        </p>
      </div>
    );
  }
  return null;
};

export default function SkillRadar({ skillsData }: SkillRadarProps) {
  // compute the top trait
  const topTrait =
    skillsData.length > 0
      ? [...skillsData].sort((a, b) => b.value - a.value)[0].subject
      : "TBA";

  const getTraitLabel = (trait: string) => {
    switch (trait.toUpperCase()) {
      case "GO":
      case "BACK-END":
      case "SQL":
        return "Systems Specialist";
      case "FRONT-END":
      case "CSS":
      case "JS":
      case "HTML":
        return "UI Architect";
      case "ALGO":
      case "PROG":
        return "Logic Mastermind";
      case "DOCKER":
      case "SYS-ADMIN":
      case "UNIX":
      case "TCP":
      case "GIT":
        return "DevOps Engineer";
      default:
        return "Full-Stack Operative";
    }
  };

  const traitLabel = getTraitLabel(topTrait);

  return (
    <div className="bg-transparent border-0 shadow-none p-0 relative overflow-hidden group w-full max-w-lg mx-auto">
      {/* Subtle decorative radial glow */}
      <div className="absolute -top-24 -right-24 w-64 h-64 bg-purple-600/10 rounded-full blur-3xl opacity-50 group-hover:opacity-75 transition-opacity duration-700 pointer-events-none" />

      {/* Header / Gamified Title */}
      <div className="flex items-center justify-between mb-6 relative z-10">
        <h3 className="text-lg font-bold text-slate-800 dark:text-slate-200 tracking-wide">
          Skill Radar
        </h3>
        {skillsData.length > 0 && (
          <span className="px-3 py-1 text-[10px] font-black uppercase tracking-widest bg-purple-500/10 text-purple-400 border border-purple-500/30 rounded-full shadow-[0_0_15px_rgba(168,85,247,0.15)]">
            {traitLabel}
          </span>
        )}
      </div>

      <div className="w-full flex items-center justify-center relative z-10">
        {skillsData.length === 0 ? (
          <div className="h-[350px] flex items-center justify-center text-slate-400 dark:text-slate-500 font-mono text-sm uppercase tracking-widest">
            No data available
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={350}>
            <RadarChart cx="50%" cy="50%" outerRadius="75%" data={skillsData}>
              <defs>
                <linearGradient id="radarAreaGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#a855f7" stopOpacity={0.8} />
                  <stop offset="100%" stopColor="#4338ca" stopOpacity={0.1} />
                </linearGradient>
                <filter id="neonGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              <PolarGrid stroke="#334155" strokeDasharray="4 4" />
              
              <PolarAngleAxis
                dataKey="subject"
                tick={{ fill: "#cbd5e1", fontSize: 10, fontWeight: 800, letterSpacing: "0.1em" }}
              />
              
              <PolarRadiusAxis
                angle={30}
                domain={[0, 100]}
                tick={false}
                axisLine={false}
              />

              <Tooltip content={<CustomTooltip />} cursor={false} />

              {/* Layer 1 (The Glow) */}
              <Radar
                name="Skills Glow"
                dataKey="value"
                stroke="#a855f7"
                strokeWidth={4}
                fill="url(#radarAreaGradient)"
                fillOpacity={0.25}
                filter="url(#neonGlow)"
                isAnimationActive={true}
              />
              
              {/* Layer 2 (The Crisp Edge) */}
              <Radar
                name="Skills Edge"
                dataKey="value"
                stroke="#c084fc"
                strokeWidth={1.5}
                fill="none"
                dot={{ r: 3, fill: "#c084fc", stroke: "#1e293b", strokeWidth: 1.5 }}
                isAnimationActive={true}
              />
            </RadarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
