import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { PanelLeftClose, PanelLeftOpen, RotateCcw } from "lucide-react";

export interface SplitLayoutState {
  leftPct: number;
  rightPct: number;
  leftCollapsed: boolean;
  leftHeightPx: number | null;
  centerHeightPx: number | null;
  rightHeightPx: number | null;
}

interface ResizableWorkspaceProps {
  storageKey: string;
  leftPanel?: ReactNode;
  centerPanel: ReactNode;
  rightPanel: ReactNode;
  defaultLeftPct?: number;
  defaultRightPct?: number;
  minLeftPct?: number;
  maxLeftPct?: number;
  minCenterPct?: number;
  minRightPct?: number;
  maxRightPct?: number;
  defaultRightHeightPx?: number | null;
  defaultRightHeightClass?: string;
  resizableRightHeightOnMobile?: boolean;
  minPanelHeightPx?: number;
  maxPanelHeightPx?: number;
  onRenderHeaderActions?: (controls: {
    leftCollapsed: boolean;
    toggleLeftCollapsed: () => void;
    isCustomized: boolean;
    resetLayout: () => void;
  }) => ReactNode;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function loadPersistedLayout(
  storageKey: string,
  defaults: SplitLayoutState
): SplitLayoutState {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SplitLayoutState>;
    return {
      leftPct:
        typeof parsed.leftPct === "number" && Number.isFinite(parsed.leftPct)
          ? parsed.leftPct
          : defaults.leftPct,
      rightPct:
        typeof parsed.rightPct === "number" && Number.isFinite(parsed.rightPct)
          ? parsed.rightPct
          : defaults.rightPct,
      leftCollapsed:
        typeof parsed.leftCollapsed === "boolean"
          ? parsed.leftCollapsed
          : defaults.leftCollapsed,
      leftHeightPx:
        typeof parsed.leftHeightPx === "number" && Number.isFinite(parsed.leftHeightPx)
          ? parsed.leftHeightPx
          : defaults.leftHeightPx,
      centerHeightPx:
        typeof parsed.centerHeightPx === "number" && Number.isFinite(parsed.centerHeightPx)
          ? parsed.centerHeightPx
          : defaults.centerHeightPx,
      rightHeightPx:
        typeof parsed.rightHeightPx === "number" && Number.isFinite(parsed.rightHeightPx)
          ? parsed.rightHeightPx
          : defaults.rightHeightPx,
    };
  } catch {
    return defaults;
  }
}

export function ResizableWorkspace({
  storageKey,
  leftPanel,
  centerPanel,
  rightPanel,
  defaultLeftPct = 20,
  defaultRightPct = 42,
  minLeftPct = 14,
  maxLeftPct = 34,
  minCenterPct = 24,
  minRightPct = 22,
  maxRightPct = 60,
  defaultRightHeightPx = null,
  defaultRightHeightClass = "",
  resizableRightHeightOnMobile = false,
  minPanelHeightPx = 360,
  maxPanelHeightPx = 1200,
  onRenderHeaderActions,
}: ResizableWorkspaceProps) {
  const hasLeft = Boolean(leftPanel);
  const containerRef = useRef<HTMLDivElement>(null);

  const defaults: SplitLayoutState = {
    leftPct: hasLeft ? defaultLeftPct : 0,
    rightPct: defaultRightPct,
    leftCollapsed: false,
    leftHeightPx: null,
    centerHeightPx: null,
    rightHeightPx: defaultRightHeightPx,
  };

  const [layout, setLayout] = useState<SplitLayoutState>(() =>
    loadPersistedLayout(storageKey, defaults)
  );
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [activeDrag, setActiveDrag] = useState<string | null>(null);

  // Sync defaults when switching between exercise and subject storageKeys
  useEffect(() => {
    setLayout(loadPersistedLayout(storageKey, defaults));
  }, [storageKey, hasLeft]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(layout));
    } catch {
      // Ignore storage quota errors
    }
  }, [storageKey, layout]);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const effectiveLeftPct = hasLeft && !layout.leftCollapsed
    ? clamp(layout.leftPct, minLeftPct, maxLeftPct)
    : 0;
  const effectiveRightPct = clamp(
    layout.rightPct,
    minRightPct,
    Math.min(maxRightPct, 100 - effectiveLeftPct - minCenterPct)
  );

  const isCustomized =
    layout.leftCollapsed ||
    Math.abs(layout.leftPct - defaults.leftPct) > 0.5 ||
    Math.abs(layout.rightPct - defaults.rightPct) > 0.5 ||
    layout.leftHeightPx !== null ||
    layout.centerHeightPx !== null ||
    layout.rightHeightPx !== defaultRightHeightPx;

  const resetLayout = useCallback(() => {
    setLayout(defaults);
  }, [storageKey, hasLeft, defaultLeftPct, defaultRightPct, defaultRightHeightPx]);

  const toggleLeftCollapsed = useCallback(() => {
    setLayout((prev) => ({ ...prev, leftCollapsed: !prev.leftCollapsed }));
  }, []);

  const startHorizontalDrag = useCallback(
    (which: "left" | "right", e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDesktop || !containerRef.current) return;
      e.preventDefault();
      const containerWidth = containerRef.current.getBoundingClientRect().width;
      if (containerWidth <= 0) return;

      const handle = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        handle.setPointerCapture?.(pointerId);
      } catch {
        // ignore if unsupported
      }

      const startX = e.clientX;
      const startLeft = effectiveLeftPct;
      const startRight = effectiveRightPct;
      setActiveDrag(which);

      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const handleMove = (ev: PointerEvent) => {
        const dxPct = ((ev.clientX - startX) / containerWidth) * 100;
        if (which === "left") {
          const maxAllowedLeft = Math.min(
            maxLeftPct,
            100 - startRight - minCenterPct
          );
          const nextLeft = clamp(startLeft + dxPct, minLeftPct, maxAllowedLeft);
          setLayout((prev) => ({
            ...prev,
            leftCollapsed: false,
            leftPct: Number(nextLeft.toFixed(2)),
          }));
        } else {
          const maxAllowedRight = Math.min(
            maxRightPct,
            100 - startLeft - minCenterPct
          );
          const nextRight = clamp(startRight - dxPct, minRightPct, maxAllowedRight);
          setLayout((prev) => ({
            ...prev,
            rightPct: Number(nextRight.toFixed(2)),
          }));
        }
      };

      const handleUp = () => {
        try {
          handle.releasePointerCapture?.(pointerId);
        } catch {
          // ignore
        }
        setActiveDrag(null);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
      };

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    },
    [
      isDesktop,
      effectiveLeftPct,
      effectiveRightPct,
      minLeftPct,
      maxLeftPct,
      minCenterPct,
      minRightPct,
      maxRightPct,
    ]
  );

  const startVerticalHeightDrag = useCallback(
    (
      pane: "left" | "center" | "right",
      targetEl: HTMLElement | null,
      e: ReactPointerEvent<HTMLDivElement>
    ) => {
      const canDragHeight =
        isDesktop || (pane === "right" && resizableRightHeightOnMobile);
      if (!canDragHeight || !targetEl) return;
      e.preventDefault();

      const handle = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        handle.setPointerCapture?.(pointerId);
      } catch {
        // ignore if unsupported
      }

      const startY = e.clientY;
      const startHeight = targetEl.getBoundingClientRect().height;
      setActiveDrag(`height-${pane}`);

      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "row-resize";
      document.body.style.userSelect = "none";

      const handleMove = (ev: PointerEvent) => {
        const nextHeight = clamp(
          Math.round(startHeight + (ev.clientY - startY)),
          minPanelHeightPx,
          maxPanelHeightPx
        );
        setLayout((prev) => ({
          ...prev,
          ...(pane === "left"
            ? { leftHeightPx: nextHeight }
            : pane === "center"
            ? { centerHeightPx: nextHeight }
            : { rightHeightPx: nextHeight }),
        }));
      };

      const handleUp = () => {
        try {
          handle.releasePointerCapture?.(pointerId);
        } catch {
          // ignore
        }
        setActiveDrag(null);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleUp);
      };

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleUp);
    },
    [isDesktop, resizableRightHeightOnMobile, minPanelHeightPx, maxPanelHeightPx]
  );

  const handleSplitterKeyDown = (
    which: "left" | "right",
    e: KeyboardEvent<HTMLDivElement>
  ) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 2 : -2;
    setLayout((prev) => {
      if (which === "left") {
        const maxAllowed = Math.min(maxLeftPct, 100 - effectiveRightPct - minCenterPct);
        return {
          ...prev,
          leftCollapsed: false,
          leftPct: clamp(effectiveLeftPct + step, minLeftPct, maxAllowed),
        };
      }
      const maxAllowed = Math.min(maxRightPct, 100 - effectiveLeftPct - minCenterPct);
      return {
        ...prev,
        rightPct: clamp(effectiveRightPct - step, minRightPct, maxAllowed),
      };
    });
  };

  const leftPaneRef = useRef<HTMLDivElement>(null);
  const centerPaneRef = useRef<HTMLDivElement>(null);
  const rightPaneRef = useRef<HTMLDivElement>(null);

  return (
    <div className="space-y-3">
      {onRenderHeaderActions &&
        onRenderHeaderActions({
          leftCollapsed: layout.leftCollapsed,
          toggleLeftCollapsed,
          isCustomized,
          resetLayout,
        })}

      {/* Quick Workspace Bar when left panel is collapsed or resized */}
      {((isDesktop && hasLeft && (layout.leftCollapsed || isCustomized)) ||
        (!isDesktop && resizableRightHeightOnMobile && layout.rightHeightPx !== defaultRightHeightPx)) && (
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            {isDesktop && layout.leftCollapsed && (
              <button
                type="button"
                onClick={toggleLeftCollapsed}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/65 dark:bg-slate-900/50 border border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:border-cyan-500/40 transition-colors cursor-pointer"
              >
                <PanelLeftOpen size={13} aria-hidden="true" />
                <span>Show Sidebar</span>
              </button>
            )}
          </div>
          {isCustomized && (
            <button
              type="button"
              onClick={resetLayout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/55 dark:bg-slate-900/45 border border-slate-200/70 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors cursor-pointer"
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>Reset Layout</span>
            </button>
          )}
        </div>
      )}

      <div
        ref={containerRef}
        data-testid="resizable-workspace"
        className="flex flex-col lg:flex-row lg:items-start w-full min-w-0 gap-5 lg:gap-0"
      >
        {/* Left Navigation / Specs Column */}
        {hasLeft && !layout.leftCollapsed && (
          <div
            ref={leftPaneRef}
            data-testid="workspace-pane-left"
            style={
              isDesktop
                ? {
                    width: `${effectiveLeftPct}%`,
                    ...(layout.leftHeightPx
                      ? { height: `${layout.leftHeightPx}px` }
                      : {}),
                  }
                : undefined
            }
            className={`order-2 lg:order-1 min-w-0 shrink-0 lg:sticky lg:top-20 flex flex-col ${
              isDesktop && layout.leftHeightPx ? "overflow-hidden" : ""
            }`}
          >
            <div
              className={
                isDesktop && layout.leftHeightPx
                  ? "flex-1 min-h-0 overflow-y-auto pr-1"
                  : ""
              }
            >
              {leftPanel}
            </div>
            {isDesktop && (
              <VerticalBottomHandle
                active={activeDrag === "height-left"}
                label="Resize left sidebar height (double-click to reset)"
                onPointerDown={(e) =>
                  startVerticalHeightDrag("left", leftPaneRef.current, e)
                }
                onDoubleClick={() =>
                  setLayout((prev) => ({ ...prev, leftHeightPx: null }))
                }
              />
            )}
          </div>
        )}

        {/* Splitter 1: Left <-> Center */}
        {isDesktop && hasLeft && !layout.leftCollapsed && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize left panel and center content"
            aria-valuenow={Math.round(effectiveLeftPct)}
            aria-valuemin={minLeftPct}
            aria-valuemax={maxLeftPct}
            data-testid="splitter-left-center"
            onPointerDown={(e) => startHorizontalDrag("left", e)}
            onKeyDown={(e) => handleSplitterKeyDown("left", e)}
            onDoubleClick={() =>
              setLayout((prev) => ({ ...prev, leftPct: defaults.leftPct }))
            }
            className="hidden lg:flex lg:order-2 w-3.5 shrink-0 self-stretch min-h-[260px] cursor-col-resize touch-none items-center justify-center group select-none focus:outline-none relative"
          >
            <div
              className={`w-[2px] h-full rounded-full transition-colors ${
                activeDrag === "left"
                  ? "bg-cyan-500"
                  : "bg-slate-200/70 dark:bg-white/[0.07] group-hover:bg-cyan-400/75"
              }`}
            />
            <div
              className={`absolute top-1/2 -translate-y-1/2 w-1.5 h-10 rounded-full transition-all ${
                activeDrag === "left"
                  ? "bg-cyan-400 scale-y-110 shadow-[0_0_12px_rgba(6,182,212,0.5)]"
                  : "bg-slate-300/90 dark:bg-white/20 group-hover:bg-cyan-400"
              }`}
            />
            <button
              type="button"
              title="Collapse left sidebar"
              aria-label="Collapse left sidebar"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={toggleLeftCollapsed}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 absolute top-3 p-1 rounded-md bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:text-cyan-500 shadow-sm transition-opacity cursor-pointer"
            >
              <PanelLeftClose size={11} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Center Main Documentation Reader */}
        <div
          ref={centerPaneRef}
          data-testid="workspace-pane-center"
          style={
            isDesktop
              ? {
                  flex: "1 1 0%",
                  ...(layout.centerHeightPx
                    ? { height: `${layout.centerHeightPx}px` }
                    : {}),
                }
              : undefined
          }
          className={`order-first lg:order-3 min-w-0 flex flex-col ${
            isDesktop && layout.centerHeightPx ? "overflow-hidden" : ""
          }`}
        >
          <div
            className={
              isDesktop && layout.centerHeightPx
                ? "flex-1 min-h-0 overflow-y-auto pr-1"
                : ""
            }
          >
            {centerPanel}
          </div>
          {isDesktop && (
            <VerticalBottomHandle
              active={activeDrag === "height-center"}
              label="Resize center card height (double-click to reset)"
              onPointerDown={(e) =>
                startVerticalHeightDrag("center", centerPaneRef.current, e)
              }
              onDoubleClick={() =>
                setLayout((prev) => ({ ...prev, centerHeightPx: null }))
              }
            />
          )}
        </div>

        {/* Splitter 2: Center <-> Right */}
        {isDesktop && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize center content and right panel"
            aria-valuenow={Math.round(effectiveRightPct)}
            aria-valuemin={minRightPct}
            aria-valuemax={maxRightPct}
            data-testid="splitter-center-right"
            onPointerDown={(e) => startHorizontalDrag("right", e)}
            onKeyDown={(e) => handleSplitterKeyDown("right", e)}
            onDoubleClick={() =>
              setLayout((prev) => ({ ...prev, rightPct: defaults.rightPct }))
            }
            className="hidden lg:flex lg:order-4 w-3.5 shrink-0 self-stretch min-h-[260px] cursor-col-resize touch-none items-center justify-center group select-none focus:outline-none relative"
          >
            <div
              className={`w-[2px] h-full rounded-full transition-colors ${
                activeDrag === "right"
                  ? "bg-cyan-500"
                  : "bg-slate-200/70 dark:bg-white/[0.07] group-hover:bg-cyan-400/75"
              }`}
            />
            <div
              className={`absolute top-1/2 -translate-y-1/2 w-1.5 h-10 rounded-full transition-all ${
                activeDrag === "right"
                  ? "bg-cyan-400 scale-y-110 shadow-[0_0_12px_rgba(6,182,212,0.5)]"
                  : "bg-slate-300/90 dark:bg-white/20 group-hover:bg-cyan-400"
              }`}
            />
          </div>
        )}

        {/* Right Side: Code & Automated Tests IDE OR Contextual Specs */}
        <div
          ref={rightPaneRef}
          data-testid="workspace-pane-right"
          style={
            isDesktop
              ? {
                  width: `${effectiveRightPct}%`,
                  ...(layout.rightHeightPx
                    ? { height: `${layout.rightHeightPx}px` }
                    : {}),
                }
              : resizableRightHeightOnMobile && layout.rightHeightPx
              ? { height: `${layout.rightHeightPx}px` }
              : undefined
          }
          className={`order-3 lg:order-5 min-w-0 shrink-0 lg:sticky lg:top-20 flex flex-col ${
            isDesktop
              ? layout.rightHeightPx
                ? "overflow-hidden"
                : defaultRightHeightClass
              : resizableRightHeightOnMobile
              ? layout.rightHeightPx
                ? "overflow-hidden"
                : "h-[540px] sm:h-[600px] overflow-hidden"
              : ""
          }`}
        >
          {/* Set responsive width/height constraints so child flex containers stretch cleanly */}
          <div
            className={
              (isDesktop && (layout.rightHeightPx || defaultRightHeightClass)) ||
              (!isDesktop && resizableRightHeightOnMobile)
                ? "flex-1 min-h-0 flex flex-col"
                : "flex flex-col"
            }
          >
            {rightPanel}
          </div>
          {(isDesktop || resizableRightHeightOnMobile) && (
            <VerticalBottomHandle
              active={activeDrag === "height-right"}
              testId="workspace-right-height-handle"
              label="Resize panel height (double-click to reset)"
              onPointerDown={(e) =>
                startVerticalHeightDrag("right", rightPaneRef.current, e)
              }
              onDoubleClick={() =>
                setLayout((prev) => ({
                  ...prev,
                  rightHeightPx: defaultRightHeightPx,
                }))
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}

function VerticalBottomHandle({
  active,
  label,
  testId,
  onPointerDown,
  onDoubleClick,
}: {
  active: boolean;
  label: string;
  testId?: string;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      data-testid={testId}
      title={label}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      className="h-3.5 mt-1 cursor-row-resize touch-none flex items-center justify-center group select-none shrink-0"
    >
      <div
        className={`h-1 w-12 rounded-full transition-all ${
          active
            ? "bg-cyan-400 w-16 shadow-[0_0_10px_rgba(6,182,212,0.45)]"
            : "bg-slate-300/70 dark:bg-white/15 group-hover:bg-cyan-400/80 group-hover:w-16"
        }`}
      />
    </div>
  );
}
