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

export function HubFeatureCard({ module, onSelect }: HubFeatureCardProps) {
  const Icon = module.icon;
  const isSquads = module.id === "squads";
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
          isSquads
            ? "border border-red-500/20 hover:border-red-500 hover:shadow-[0_0_30px_rgba(239,68,68,0.3)]"
            : ""
        }`}
        style={{
          width: "200px",
          height: "260px",
          transformStyle: prefersReducedMotion ? undefined : "preserve-3d",
          rotateX: prefersReducedMotion ? 0 : rotateX,
          rotateY: prefersReducedMotion ? 0 : rotateY,
          borderColor: isSquads
            ? undefined
            : isHovered
              ? `${module.accent}80`
              : `${module.accent}20`,
          boxShadow: isSquads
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
            isSquads ? "bg-red-500/10" : ""
          }`}
          style={{
            ...(isSquads ? {} : { background: `${module.accent}15` }),
            transform: prefersReducedMotion ? undefined : "translateZ(20px)",
          }}
        >
          {isSquads ? (
            <Icon
              size={32}
              className="text-red-500 group-hover:text-red-400 transition-colors"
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
              isSquads ? "text-foreground group-hover:text-red-400" : ""
            }`}
            style={isSquads ? undefined : { color: "hsl(var(--foreground))" }}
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
            isSquads ? "bg-red-500" : ""
          }`}
          style={isSquads ? undefined : { background: module.accent }}
        />
      </motion.button>
    </div>
  );
}
