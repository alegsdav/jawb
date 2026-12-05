"use client";

import { useEffect, useId, useRef, useState } from "react";
import { motion, useAnimationFrame, useMotionValue, useReducedMotion, type MotionValue } from "motion/react";
import { BACK_RISEN_Y, BACK_X_MS, FRONT_RISEN_Y, FRONT_X_MS, fillLevel, levelToY, topUp, xPhase } from "@/lib/orbFill";

const sizeConfig = {
  sm: { svgWidth: 80, svgHeight: 80 },
  md: { svgWidth: 120, svgHeight: 120 },
  lg: { svgWidth: 180, svgHeight: 180 },
} as const;

const WAVE_PATH = "M 0 36.5 C 67.43 36.5, 99.09 15.5, 160.53 15.5 C 221.98 15.5, 250.54 36.5, 300 36.5 C 348.56 36.5, 397.30 7, 457.63 7 C 517.96 7, 539.66 36.5, 600 36.5 C 667.43 36.5, 699.09 15.5, 760.53 15.5 C 821.98 15.5, 850.54 36.5, 900 36.5 C 948.56 36.5, 997.30 7, 1057.63 7 C 1117.96 7, 1139.66 36.5, 1200 36.5 L 1200 800 L 0 800 Z";
const WAVE_SHIFT = 600;

function Wave({ risenY, opacity, x, y, className, still }: {
  risenY: number;
  opacity?: number;
  x: MotionValue<number>;
  y: MotionValue<number>;
  className: string;
  still: boolean;
}) {
  const path = <path d={WAVE_PATH} className={className} style={opacity === undefined ? undefined : { opacity }} />;
  if (still) return <g transform={`translate(0 ${risenY})`}>{path}</g>;
  return (
    <motion.g style={{ y }}>
      <motion.g style={{ x }}>{path}</motion.g>
    </motion.g>
  );
}

export function LiquidOrb({ size = "md", className, startedAt, done = false, onFilled }: {
  size?: "sm" | "md" | "lg";
  className?: string;
  startedAt?: number;
  done?: boolean;
  onFilled?: () => void;
}) {
  const config = sizeConfig[size];
  const clipId = useId();
  const reduceMotion = useReducedMotion() === true;
  const [first] = useState(() => {
    const now = Date.now();
    const elapsed = now - (startedAt ?? now);
    return { now, level: fillLevel(elapsed), elapsed };
  });
  const mountedAt = useRef(first.now);
  const xBase = useRef(startedAt ?? first.now);
  const peak = useRef(first.level);
  const doneAt = useRef<number | null>(null);
  const fromLevel = useRef(0);
  const filled = useRef(false);
  const backY = useMotionValue(levelToY(first.level, BACK_RISEN_Y));
  const frontY = useMotionValue(levelToY(first.level, FRONT_RISEN_Y));
  const backX = useMotionValue(-WAVE_SHIFT + WAVE_SHIFT * xPhase(first.elapsed, BACK_X_MS));
  const frontX = useMotionValue(-WAVE_SHIFT * xPhase(first.elapsed, FRONT_X_MS));

  useAnimationFrame(() => {
    if (reduceMotion) return;
    const now = Date.now();
    const start = startedAt ?? mountedAt.current;
    const target = fillLevel(now - start);
    let level = target > peak.current + 0.02
      ? peak.current + (target - peak.current) * 0.12
      : Math.max(peak.current, target);
    if (done) {
      if (doneAt.current === null) {
        doneAt.current = now;
        fromLevel.current = level;
      }
      level = topUp(fromLevel.current, now - doneAt.current);
      if (level >= 1 && !filled.current) {
        filled.current = true;
        onFilled?.();
      }
    }
    peak.current = level;
    backY.set(levelToY(level, BACK_RISEN_Y));
    frontY.set(levelToY(level, FRONT_RISEN_Y));
    backX.set(-WAVE_SHIFT + WAVE_SHIFT * xPhase(now - xBase.current, BACK_X_MS));
    frontX.set(-WAVE_SHIFT * xPhase(now - xBase.current, FRONT_X_MS));
  });

  useEffect(() => {
    if (!reduceMotion || !done || filled.current) return;
    filled.current = true;
    onFilled?.();
  }, [reduceMotion, done, onFilled]);

  return (
    <div role="status" aria-label="Tailoring your resume" className={className}>
      <svg viewBox="142 142 215 215" width={config.svgWidth} height={config.svgHeight} aria-hidden="true">
        <defs>
          <clipPath id={clipId}>
            <circle cx="249.5" cy="249.5" r="107.5" />
          </clipPath>
        </defs>
        <circle cx="249.5" cy="249.5" r="107.5" className="fill-surface-2" />
        <g clipPath={`url(#${clipId})`}>
          <Wave risenY={BACK_RISEN_Y} opacity={0.4} x={backX} y={backY} className="fill-accent" still={reduceMotion} />
          <Wave risenY={FRONT_RISEN_Y} x={frontX} y={frontY} className="fill-accent" still={reduceMotion} />
        </g>
      </svg>
    </div>
  );
}

export function OrbDocument({ className, startedAt, done, onFilled }: {
  className?: string;
  startedAt?: number;
  done?: boolean;
  onFilled?: () => void;
}) {
  return (
    <div className={["relative flex min-h-0 min-w-0 flex-1 items-center justify-center", className].filter(Boolean).join(" ")}>
      <LiquidOrb className="-mt-[10vh]" startedAt={startedAt} done={done} onFilled={onFilled} />
    </div>
  );
}
