import type { Variants } from "framer-motion";

export interface CardRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface NormalizedPointer {
  x: number;
  y: number;
  glowX: number;
  glowY: number;
}

export const HUB_EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const hubContainerVariants: Variants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.065,
      delayChildren: 0.08,
    },
  },
};

export const hubCardVariants: Variants = {
  hidden: {
    opacity: 0,
    y: 26,
    scale: 0.96,
  },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.48,
      ease: HUB_EASE_OUT,
    },
  },
};

export const hubReducedCardVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.2 },
  },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeNormalizedPointer(
  clientX: number,
  clientY: number,
  rect: CardRect,
): NormalizedPointer {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0, glowX: 50, glowY: 50 };
  }

  const ratioX = clamp((clientX - rect.left) / rect.width, 0, 1);
  const ratioY = clamp((clientY - rect.top) / rect.height, 0, 1);

  return {
    x: ratioX - 0.5,
    y: ratioY - 0.5,
    glowX: ratioX * 100,
    glowY: ratioY * 100,
  };
}

export function computeTiltDegrees(
  normalizedX: number,
  normalizedY: number,
  maxTiltDeg = 10,
): { rotateX: number; rotateY: number } {
  const clampedX = clamp(normalizedX, -0.5, 0.5);
  const clampedY = clamp(normalizedY, -0.5, 0.5);

  // Moving pointer up (negative y) tilts top edge away -> positive rotateX
  // Moving pointer right (positive x) tilts right edge away -> positive rotateY
  const rotateX = Number((-clampedY * 2 * maxTiltDeg).toFixed(2));
  const rotateY = Number((clampedX * 2 * maxTiltDeg).toFixed(2));

  return {
    rotateX: Object.is(rotateX, -0) ? 0 : rotateX,
    rotateY: Object.is(rotateY, -0) ? 0 : rotateY,
  };
}
