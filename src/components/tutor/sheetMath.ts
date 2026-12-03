export type SheetSnap = "peek" | "half" | "full";

export const SHEET_SNAPS: readonly SheetSnap[] = ["peek", "half", "full"];

export const PEEK_PX = 64;
export const HEADER_PX = 56;
export const CHROME_PX = 124;
export const FLICK_PX_PER_MS = 0.4;
export const KEYBOARD_MIN_PX = 80;

export function sheetHeights(viewportHeight: number): Record<SheetSnap, number> {
  const half = Math.round(viewportHeight * 0.5);
  const full = Math.max(half, Math.round(Math.min(viewportHeight * 0.92, viewportHeight - CHROME_PX)));
  return { peek: PEEK_PX, half: Math.min(half, full), full };
}

export function nearestSnap(position: number, heights: Record<SheetSnap, number>): SheetSnap {
  let best: SheetSnap = "peek";
  for (const s of SHEET_SNAPS) {
    if (Math.abs(heights[s] - position) < Math.abs(heights[best] - position)) best = s;
  }
  return best;
}

export function snapFromDrag(position: number, velocity: number, heights: Record<SheetSnap, number>): SheetSnap {
  const nearest = nearestSnap(position, heights);
  if (Math.abs(velocity) < FLICK_PX_PER_MS) return nearest;
  const i = SHEET_SNAPS.indexOf(nearest) + (velocity > 0 ? 1 : -1);
  return SHEET_SNAPS[Math.min(SHEET_SNAPS.length - 1, Math.max(0, i))];
}

export function clampHeight(height: number, heights: Record<SheetSnap, number>): number {
  return Math.min(heights.full, Math.max(heights.peek, height));
}

export function composerOffset(layoutHeight: number, viewportHeight: number, offsetTop: number): number {
  const inset = layoutHeight - (viewportHeight + offsetTop);
  return inset < KEYBOARD_MIN_PX ? 0 : Math.round(inset);
}

export function scrollDeltaToClear(
  rect: { top: number; bottom: number },
  topLimit: number,
  bottomLimit: number,
  margin: number,
): number {
  if (rect.bottom > bottomLimit - margin) return Math.round(rect.bottom - (bottomLimit - margin));
  if (rect.top < topLimit + margin) return Math.round(rect.top - (topLimit + margin));
  return 0;
}

export function firstLine(text: string): string | null {
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\*\*/g, "").replace(/^\s*-\s+/, "").trim();
    if (line) return line;
  }
  return null;
}
