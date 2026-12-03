"use client";

import type React from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { PAGE_W, pageScale, reflowsAt } from "@/lib/pageZoom";

export function ZoomFrame({ scale, reflow = false, children }: { scale: number; reflow?: boolean; children: React.ReactNode }) {
  const scaled = !reflow && scale !== 1;
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!scaled || !el) {
      setHeight(null);
      return;
    }
    // offsetHeight is the layout height, unaffected by transform.
    const measure = () => setHeight(el.offsetHeight * scale);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scale, scaled]);

  if (reflow) return <div className="zoom-frame">{children}</div>;
  if (!scaled) return <div className="zoom-frame mx-auto" style={{ width: PAGE_W }}>{children}</div>;
  return (
    <div className="relative mx-auto" style={{ width: PAGE_W * scale, height: height ?? undefined }}>
      <div
        ref={innerRef}
        className="zoom-frame absolute left-0 top-0"
        style={{ width: PAGE_W, transform: `scale(${scale})`, transformOrigin: "top left" }}
      >
        {children}
      </div>
    </div>
  );
}

export function EditorCanvas({
  zoom, children, className = "", footer, plain = false, onBackgroundPress,
}: {
  zoom: number;
  children: React.ReactNode;
  className?: string;
  footer?: React.ReactNode;
  plain?: boolean;
  onBackgroundPress?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [viewport, setViewport] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      setViewport(window.innerWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  // Phones are decided by the window, like the phone CSS (max-width: 639px): a laptop whose side panels leave a
  // narrow column still gets the real page, scaled to fit.
  const reflow = reflowsAt(viewport);
  return (
    // On lg+ the grey starts 4px in from the canvas's left edge: the same white as the divider's sides, so the menu and
    // the canvas read as apart. The border isn't in clientWidth, so the Fit zoom still measures the grey's width.
    <div
      ref={ref}
      className={`overflow-x-auto ${plain ? "" : "bg-[#f1f3f4] lg:border-l-4 lg:border-surface"} ${className}`}
      onPointerUp={
        onBackgroundPress
          ? (e) => {
              const t = e.target as Element;
              if (t.closest?.(".doc-canvas, button, a, input, select, textarea, [role='menu'], [role='dialog']")) return;
              onBackgroundPress();
            }
          : undefined
      }
    >
      {/* Until the canvas is measured (the server's HTML, before hydration) the page would draw at 100% and then
          jump to its fitted size, or from the desktop page to the phone reflow; keep it invisible for that frame. */}
      <div style={viewport ? undefined : { visibility: "hidden" }}>
        <ZoomFrame scale={reflow ? 1 : pageScale(zoom, width)} reflow={reflow}>
          {children}
        </ZoomFrame>
      </div>
      {footer}
    </div>
  );
}
