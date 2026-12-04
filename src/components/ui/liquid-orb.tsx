"use client";

import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

const sizeConfig = {
  sm: { svgWidth: 80, svgHeight: 80 },
  md: { svgWidth: 120, svgHeight: 120 },
  lg: { svgWidth: 180, svgHeight: 180 },
} as const;

const WAVE_PATH = "M 0 36.5 C 67.43 36.5, 99.09 15.5, 160.53 15.5 C 221.98 15.5, 250.54 36.5, 300 36.5 C 348.56 36.5, 397.30 7, 457.63 7 C 517.96 7, 539.66 36.5, 600 36.5 C 667.43 36.5, 699.09 15.5, 760.53 15.5 C 821.98 15.5, 850.54 36.5, 900 36.5 C 948.56 36.5, 997.30 7, 1057.63 7 C 1117.96 7, 1139.66 36.5, 1200 36.5 L 1200 800 L 0 800 Z";
const START_Y = 330.6;
const BACK_RISEN_Y = 170.1;
const FRONT_RISEN_Y = 180.1;

type Timing = { yDuration: number; backXDuration: number; frontXDuration: number; delay: number };

function Wave({ risenY, opacity, xFrom, xTo, xDuration, className, timing, still }: {
  risenY: number;
  opacity?: number;
  xFrom: number;
  xTo: number;
  xDuration: number;
  className: string;
  timing: Timing;
  still: boolean;
}) {
  const path = <path d={WAVE_PATH} className={className} style={opacity === undefined ? undefined : { opacity }} />;
  if (still) return <g transform={`translate(0 ${risenY})`}>{path}</g>;
  return (
    <motion.g
      initial={{ y: START_Y }}
      animate={{ y: risenY }}
      transition={{ duration: timing.yDuration, delay: timing.delay, ease: "easeOut" }}
    >
      <motion.g
        initial={{ x: xFrom }}
        animate={{ x: xTo }}
        transition={{ duration: xDuration, repeat: Infinity, ease: "linear" }}
      >
        {path}
      </motion.g>
    </motion.g>
  );
}

export function LiquidOrb({ size = "md", className }: { size?: "sm" | "md" | "lg"; className?: string }) {
  const config = sizeConfig[size];
  const clipId = useId();
  const reduceMotion = useReducedMotion() === true;
  const [timing] = useState<Timing>(() => ({
    yDuration: 5.5 + Math.random() * 1.5,
    backXDuration: 3.5 + Math.random() * 1.0,
    frontXDuration: 2.5 + Math.random() * 1.0,
    delay: Math.random() * 0.5,
  }));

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
          <Wave
            risenY={BACK_RISEN_Y}
            opacity={0.4}
            xFrom={-600}
            xTo={0}
            xDuration={timing.backXDuration}
            className="fill-accent"
            timing={timing}
            still={reduceMotion}
          />
          <Wave
            risenY={FRONT_RISEN_Y}
            xFrom={0}
            xTo={-600}
            xDuration={timing.frontXDuration}
            className="fill-accent"
            timing={timing}
            still={reduceMotion}
          />
        </g>
      </svg>
    </div>
  );
}

export function OrbDocument({ className }: { className?: string }) {
  return (
    <div className={["relative flex min-h-0 min-w-0 flex-1 items-center justify-center", className].filter(Boolean).join(" ")}>
      <LiquidOrb className="-mt-[10vh]" />
    </div>
  );
}
