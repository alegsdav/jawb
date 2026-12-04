"use client";

import { useId, type ReactNode } from "react";
import { LayoutGroup, MotionConfig, motion } from "motion/react";

export type TabChip<K extends string> = {
  key: K;
  label: ReactNode;
  id?: string;
  controls?: string;
  extra?: ReactNode;
};

type Props<K extends string> = {
  tabs: readonly TabChip<K>[];
  active: K;
  onSelect: (key: K) => void;
  ariaLabel: string;
  className?: string;
  tabClassName?: string;
  activeClassName?: string;
};

const SPRING = { type: "spring", stiffness: 380, damping: 32 } as const;

export const CHIP_CLASS = "absolute inset-x-0 inset-y-1 rounded-md bg-accent-soft";
export const CHIP_TAB_CLASS = "relative flex shrink-0 items-center whitespace-nowrap px-2.5 transition-colors";

function ChipBar() {
  return (
    <>
      <span className="absolute inset-x-2 -bottom-1 h-0.5 rounded-full bg-accent" />
      <span className="absolute bottom-0 left-1/2 h-3 w-10 -translate-x-1/2 rounded-full bg-accent/20 blur-sm" />
      <span className="absolute -bottom-0.5 left-1/2 h-2 w-6 -translate-x-1/2 rounded-full bg-accent/30 blur-[3px]" />
    </>
  );
}

export function StaticChip() {
  return (
    <span aria-hidden="true" className={CHIP_CLASS}>
      <ChipBar />
    </span>
  );
}

export function TabChips<K extends string>({ tabs, active, onSelect, ariaLabel, className, tabClassName, activeClassName }: Props<K>) {
  const group = useId();
  return (
    <MotionConfig reducedMotion="user" transition={SPRING}>
      <LayoutGroup id={group}>
        <motion.div layoutScroll role="tablist" aria-label={ariaLabel} className={className}>
          {tabs.map((t) => {
            const on = t.key === active;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={t.id}
                aria-selected={on}
                aria-controls={t.controls}
                onClick={() => onSelect(t.key)}
                className={[
                  CHIP_TAB_CLASS,
                  tabClassName,
                  on ? ["text-fg", activeClassName].filter(Boolean).join(" ") : "text-muted hover:text-fg",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {on ? (
                  <motion.span layoutId="chip" layoutDependency={active} aria-hidden="true" className={CHIP_CLASS}>
                    <ChipBar />
                  </motion.span>
                ) : null}
                <span className="relative flex items-center gap-1.5">
                  {t.label}
                  {t.extra}
                </span>
              </button>
            );
          })}
        </motion.div>
      </LayoutGroup>
    </MotionConfig>
  );
}
