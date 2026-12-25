import { useState, type MouseEvent } from "react";
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "framer-motion";
import type { LucideIcon } from "lucide-react";
import {
  computeNormalizedPointer,
  hubCardVariants,
  hubReducedCardVariants,
} from "./hub-motion";

export interface HubModuleItem {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  accent: string;
  path: string;
}

interface HubFeatureCardProps {
  module: HubModuleItem;
  onSelect: (path: string) => void;
}

const TILT_SPRING_CONFIG = {
  stiffness: 260,
  damping: 22,
  mass: 0.6,
};

const MAX_TILT_DEG = 10;

const MODULE_ACCENT_STYLES: Record<
  string,
  {
    cardHover: string;
    iconBg: string;
    iconText: string;
    titleHover: string;
    bar: string;
  }
> = {
  projects: {
    cardHover: "border border-orange-500/20 hover:border-orange-500 hover:shadow-[0_0_30px_rgba(249,115,22,0.25)]",
    iconBg: "bg-orange-500/10",
    iconText: "text-orange-500 group-hover:text-orange-400",
    titleHover: "text-foreground group-hover:text-orange-400",
    bar: "bg-orange-500",
  },
  squads: {
    cardHover: "border border-purple-500/20 hover:border-purple-500 hover:shadow-[0_0_30px_rgba(168,85,247,0.25)]",
    iconBg: "bg-purple-500/10",
    iconText: "text-purple-500 group-hover:text-purple-400",
    titleHover: "text-foreground group-hover:text-purple-400",
    bar: "bg-purple-500",
  },
  talents: {
    cardHover: "border border-blue-500/20 hover:border-blue-500 hover:shadow-[0_0_30px_rgba(59,130,246,0.25)]",
    iconBg: "bg-blue-500/10",
    iconText: "text-blue-500 group-hover:text-blue-400",
    titleHover: "text-foreground group-hover:text-blue-400",
    bar: "bg-blue-500",
  },
  piscine: {
    cardHover: "border border-cyan-500/20 hover:border-cyan-500 hover:shadow-[0_0_30px_rgba(6,182,212,0.25)]",
    iconBg: "bg-cyan-500/10",
    iconText: "text-cyan-500 group-hover:text-cyan-400",
    titleHover: "text-foreground group-hover:text-cyan-400",
    bar: "bg-cyan-500",
  },
  spirit: {
    cardHover: "border border-emerald-500/20 hover:border-emerald-500 hover:shadow-[0_0_30px_rgba(16,185,129,0.25)]",
    iconBg: "bg-emerald-500/10",
    iconText: "text-emerald-500 group-hover:text-emerald-400",
    titleHover: "text-foreground group-hover:text-emerald-400",
    bar: "bg-emerald-500",
  },
  habitat: {
    cardHover: "border border-yellow-500/20 hover:border-yellow-500 hover:shadow-[0_0_30px_rgba(234,179,8,0.25)]",
    iconBg: "bg-yellow-500/10",
    iconText: "text-yellow-500 group-hover:text-yellow-400",
    titleHover: "text-foreground group-hover:text-yellow-400",
    bar: "bg-yellow-500",
  },
};

export function HubFeatureCard({ module, onSelect }: HubFeatureCardProps) {
  const Icon = module.icon;
  const accentStyle = MODULE_ACCENT_STYLES[module.id];
  const prefersReducedMotion = useReducedMotion();
  const [isHovered, setIsHovered] = useState(false);

  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const glowX = useMotionValue(50);
  const glowY = useMotionValue(50);

  const smoothX = useSpring(pointerX, TILT_SPRING_CONFIG);
  const smoothY = useSpring(pointerY, TILT_SPRING_CONFIG);
  const smoothGlowX = useSpring(glowX, TILT_SPRING_CONFIG);
  const smoothGlowY = useSpring(glowY, TILT_SPRING_CONFIG);

  const rotateX = useTransform(smoothY, [-0.5, 0.5], [MAX_TILT_DEG, -MAX_TILT_DEG]);
  const rotateY = useTransform(smoothX, [-0.5, 0.5], [-MAX_TILT_DEG, MAX_TILT_DEG]);

  const spotlightGradient = useMotionTemplate`radial-gradient(220px circle at ${smoothGlowX}% ${smoothGlowY}%, ${module.accent}26, transparent 72%)`;

  const handleMouseMove = (event: MouseEvent<HTMLButtonElement>) => {
    if (prefersReducedMotion) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const next = computeNormalizedPointer(event.clientX, event.clientY, rect);
    pointerX.set(next.x);
    pointerY.set(next.y);
    glowX.set(next.glowX);
    glowY.set(next.glowY);
  };

  const handleMouseEnter = (event: MouseEvent<HTMLButtonElement>) => {
    setIsHovered(true);
    if (!prefersReducedMotion) {
      const rect = event.currentTarget.getBoundingClientRect();
      const next = computeNormalizedPointer(event.clientX, event.clientY, rect);
      pointerX.set(next.x);
      pointerY.set(next.y);
      glowX.set(next.glowX);
      glowY.set(next.glowY);
    }
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    pointerX.set(0);
    pointerY.set(0);
    glowX.set(50);
    glowY.set(50);
  };

  return (
    <div style={{ perspective: "900px" }}>
      <motion.button
        type="button"
        data-testid={`hub-card-${module.id}`}
        variants={prefersReducedMotion ? hubReducedCardVariants : hubCardVariants}
        whileHover={prefersReducedMotion ? undefined : { y: -6, scale: 1.03 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
        onClick={() => onSelect(module.path)}
        onMouseMove={handleMouseMove}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={`glass-card relative overflow-hidden flex flex-col items-center justify-start pt-11 pb-6 px-6 gap-5 cursor-pointer transition-[border-color,box-shadow] duration-200 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
          accentStyle?.cardHover ?? ""
        }`}
        style={{
          width: "200px",
          height: "260px",
          transformStyle: prefersReducedMotion ? undefined : "preserve-3d",
          rotateX: prefersReducedMotion ? 0 : rotateX,
          rotateY: prefersReducedMotion ? 0 : rotateY,
          borderColor: accentStyle
            ? undefined
            : isHovered
              ? `${module.accent}80`
              : `${module.accent}20`,
          boxShadow: accentStyle
            ? undefined
            : isHovered
              ? `0 16px 40px ${module.accent}33`
              : "0 8px 32px rgba(0, 0, 0, 0.3)",
          willChange: prefersReducedMotion ? undefined : "transform",
        }}
      >
        {!prefersReducedMotion && (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[16px] transition-opacity duration-200"
            style={{
              background: spotlightGradient,
              opacity: isHovered ? 1 : 0,
            }}
          />
        )}

        <div
          className={`relative z-10 w-16 h-16 shrink-0 rounded-2xl flex items-center justify-center transition-transform duration-200 group-hover:scale-105 ${
            accentStyle?.iconBg ?? ""
          }`}
          style={{
            ...(accentStyle ? {} : { background: `${module.accent}15` }),
            transform: prefersReducedMotion ? undefined : "translateZ(20px)",
          }}
        >
          {accentStyle ? (
            <Icon
              size={32}
              className={`${accentStyle.iconText} transition-colors`}
              strokeWidth={1.5}
            />
          ) : (
            <Icon size={32} color={module.accent} strokeWidth={1.5} />
          )}
        </div>

        <div
          className="relative z-10 text-center"
          style={{
            transform: prefersReducedMotion ? undefined : "translateZ(14px)",
          }}
        >
          <h3
            className={`text-lg font-semibold leading-snug mb-1.5 transition-colors ${
              accentStyle?.titleHover ?? ""
            }`}
            style={accentStyle ? undefined : { color: "hsl(var(--foreground))" }}
          >
            {module.name}
          </h3>
          <p
            className="text-xs leading-relaxed"
            style={{ color: "hsl(var(--foreground) / 0.5)" }}
          >
            {module.description}
          </p>
        </div>

        <div
          className={`absolute bottom-0 left-0 right-0 h-[3px] rounded-b-2xl transition-opacity duration-200 ${
            accentStyle?.bar ?? ""
          }`}
          style={accentStyle ? undefined : { background: module.accent }}
        />
      </motion.button>
    </div>
  );
}
