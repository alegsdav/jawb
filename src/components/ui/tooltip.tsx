"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { tooltipPosition } from "./tooltipPosition";

type Rect = Pick<DOMRect, "bottom" | "left" | "width">;

type AnchorProps = {
  ref: RefObject<HTMLButtonElement | null>;
  "aria-describedby"?: string;
  onPointerEnter: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
  onFocus: (e: FocusEvent<HTMLButtonElement>) => void;
  onBlur: () => void;
};

const HOVER_DELAY_MS = 150;

function TooltipBubble({ label, rect }: { label: string; rect: Rect }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setPos(tooltipPosition(rect, el.offsetWidth, document.documentElement.clientWidth));
  }, [rect]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      style={pos ?? undefined}
      className={[
        "pointer-events-none fixed z-50 -translate-x-1/2 whitespace-nowrap rounded-md bg-fg px-2 py-1 text-xs font-medium text-surface shadow-lg",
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
  const [rect, setRect] = useState<Rect | null>(null);

  const cancel = () => window.clearTimeout(timer.current);
  const show = (delay: number) => {
    cancel();
    timer.current = window.setTimeout(() => {
      const el = ref.current;
      if (el) {
        const { bottom, left, width } = el.getBoundingClientRect();
        setRect({ bottom, left, width });
      }
    }, delay);
  };
  const hide = () => {
    cancel();
    setRect(null);
  };

  useEffect(() => cancel, []);
  useEffect(() => {
    if (!rect) return;
    const close = () => {
      window.clearTimeout(timer.current);
      setRect(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("scroll", close, { capture: true, passive: true });
    window.addEventListener("resize", close);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [rect]);

  const anchorProps: AnchorProps = {
    ref,
    "aria-describedby": describe ? id : undefined,
    onPointerEnter: (e) => {
      if (e.pointerType !== "touch") show(HOVER_DELAY_MS);
    },
    onPointerLeave: hide,
    onPointerDown: hide,
    onFocus: (e) => {
      if (e.currentTarget.matches(":focus-visible")) show(0);
    },
    onBlur: hide,
  };

  const description = describe ? (
    <span id={id} className="sr-only">
      {label}
    </span>
  ) : null;

  const tooltip =
    rect && typeof document !== "undefined" ? createPortal(<TooltipBubble label={label} rect={rect} />, document.body) : null;

  return { anchorProps, description, tooltip };
}
