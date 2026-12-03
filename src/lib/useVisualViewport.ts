"use client";

import { useEffect, useState } from "react";

export type VisualViewportBox = {
  height: number;
  offsetTop: number;
  layoutHeight: number;
};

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
