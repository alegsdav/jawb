"use client";

import { useEffect, useState } from "react";

export type VisualViewportBox = {
  /** The visible part of the page (shrinks when the on-screen keyboard opens). */
  height: number;
  /** How far the visible part is scrolled inside the layout viewport. */
  offsetTop: number;
  /** The layout viewport's height (window.innerHeight): what `position: fixed` bottoms are measured from. */
  layoutHeight: number;
};

/**
 * The visual viewport, re-read on its resize and scroll events. Null before mount and where the browser has none.
 * Only re-renders when a value actually changed.
 */
export function useVisualViewport(): VisualViewportBox | null {
  const [box, setBox] = useState<VisualViewportBox | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const next = { height: vv.height, offsetTop: vv.offsetTop, layoutHeight: window.innerHeight };
      setBox((prev) =>
        prev && prev.height === next.height && prev.offsetTop === next.offsetTop && prev.layoutHeight === next.layoutHeight
          ? prev
          : next,
      );
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return box;
}
