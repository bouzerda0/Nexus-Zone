import { useEffect } from "react";
import { motion, useMotionValue, useSpring } from "framer-motion";

export default function InteractiveBackground() {
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);

  // Orb 1: Faster, tight follow
  const springX1 = useSpring(mouseX, { stiffness: 50, damping: 20 });
  const springY1 = useSpring(mouseY, { stiffness: 50, damping: 20 });

  // Orb 2: Slower, floaty trailing effect
  const springX2 = useSpring(mouseX, { stiffness: 30, damping: 30 });
  const springY2 = useSpring(mouseY, { stiffness: 30, damping: 30 });

  useEffect(() => {
    const centerOrbs = () => {
      mouseX.set(window.innerWidth / 2);
      mouseY.set(window.innerHeight / 2);
    };

    centerOrbs();

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return;

    let rafId: number | null = null;
    let latestX = window.innerWidth / 2;
    let latestY = window.innerHeight / 2;

    const flush = () => {
      rafId = null;
      if (document.hidden) return;
      mouseX.set(latestX);
      mouseY.set(latestY);
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (document.hidden) return;
      latestX = e.clientX;
      latestY = e.clientY;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden && rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [mouseX, mouseY]);

  return (
    <div className="fixed inset-0 z-0 overflow-hidden bg-background pointer-events-none transition-colors duration-500">
      {/* Orb 1 */}
      <motion.div
        style={{
          x: springX1,
          y: springY1,
          translateX: "-50%",
          translateY: "-50%",
          willChange: "transform",
          background:
            "radial-gradient(circle, rgba(99, 102, 241, 0.24) 0%, rgba(99, 102, 241, 0.08) 42%, rgba(99, 102, 241, 0) 70%)",
        }}
        className="absolute top-0 left-0 w-[68vw] h-[68vw] min-w-[520px] min-h-[520px] rounded-full opacity-90 dark:opacity-100"
      />

      {/* Orb 2: Slightly offset so the colors blend naturally around the cursor */}
      <motion.div
        style={{
          x: springX2,
          y: springY2,
          translateX: "-25%",
          translateY: "-75%",
          willChange: "transform",
          background:
            "radial-gradient(circle, rgba(34, 211, 238, 0.2) 0%, rgba(6, 182, 212, 0.07) 44%, rgba(6, 182, 212, 0) 72%)",
        }}
        className="absolute top-0 left-0 w-[74vw] h-[74vw] min-w-[580px] min-h-[580px] rounded-full opacity-90 dark:opacity-100"
      />

      {/* Technical Grid / Mesh Overlay */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,#8080800a_1px,transparent_1px),linear-gradient(to_bottom,#8080800a_1px,transparent_1px)] bg-[size:32px_32px] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_80%,transparent_100%)] opacity-60 dark:opacity-30" />
    </div>
  );
}
