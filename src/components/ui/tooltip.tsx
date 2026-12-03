"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type FocusEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { tooltipPosition } from "./tooltipPosition";

type Position = ReturnType<typeof tooltipPosition>;

type AnchorProps = {
  ref: RefObject<HTMLButtonElement | null>;
  "aria-describedby"?: string;
  onPointerEnter: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave: () => void;
  onFocus: (e: FocusEvent<HTMLButtonElement>) => void;
  onBlur: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
};

const HOVER_DELAY_MS = 150;

function TooltipBubble({ id, label, at, describe }: { id: string; label: string; at: Position; describe: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div
      role={describe ? "tooltip" : undefined}
      aria-hidden={describe ? undefined : "true"}
      id={describe ? id : undefined}
      style={{ top: at.top, left: at.left }}
      className={[
        "pointer-events-none fixed z-[60] -translate-x-1/2 whitespace-nowrap rounded-md bg-fg px-2 py-1 text-xs font-medium text-surface shadow-lg",
        "transition duration-150 ease-out motion-reduce:transition-none motion-reduce:translate-y-0",
        shown ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0",
      ].join(" ")}
    >
      {label}
    </div>
  );
}

export function useTooltip(label: string, { describe = false }: { describe?: boolean } = {}) {
  const id = useId();
  const ref = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [at, setAt] = useState<Position | null>(null);

  const cancel = () => window.clearTimeout(timer.current);
  const show = (delay: number) => {
    cancel();
    timer.current = window.setTimeout(() => {
      if (ref.current) setAt(tooltipPosition(ref.current.getBoundingClientRect()));
    }, delay);
  };
  const hide = () => {
    cancel();
    setAt(null);
  };

  useEffect(() => cancel, []);
  useEffect(() => {
    if (!at) return;
    const close = () => {
      window.clearTimeout(timer.current);
      setAt(null);
    };
    window.addEventListener("scroll", close, { capture: true, passive: true });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [at]);

  const anchorProps: AnchorProps = {
    ref,
    "aria-describedby": describe && at ? id : undefined,
    onPointerEnter: (e) => {
      if (e.pointerType === "mouse") show(HOVER_DELAY_MS);
    },
    onPointerLeave: hide,
    onFocus: (e) => {
      if (e.currentTarget.matches(":focus-visible")) show(0);
    },
    onBlur: hide,
    onKeyDown: (e) => {
      if (e.key === "Escape") hide();
    },
  };

  const tooltip =
    at && typeof document !== "undefined"
      ? createPortal(<TooltipBubble id={id} label={label} at={at} describe={describe} />, document.body)
      : null;

  return { anchorProps, tooltip };
}
