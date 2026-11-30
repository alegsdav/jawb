/**
 * Pure helpers for the phone tutor sheet (spec §1.8): snap heights, where a drag lands, how far the on-screen keyboard
 * lifts the composer, how far the document scrolls to keep a bullet above the sheet, and the peek line's text.
 */

export type SheetSnap = "peek" | "half" | "full";

export const SHEET_SNAPS: readonly SheetSnap[] = ["peek", "half", "full"];

/** The handle bar: the grab strip plus the summary row. */
export const PEEK_PX = 64;
/** The app's slim header on phones (h-12 / sm:h-14, rounded to the smaller). */
export const HEADER_PX = 56;
/** Header plus the bottom tab bar: the space a full sheet leaves above and below it. */
export const CHROME_PX = 124;
/** A drag faster than this (px per ms) moves one snap in its direction, whatever the position. */
export const FLICK_PX_PER_MS = 0.4;
/** Less than this difference between layout and visual viewport is browser chrome, not a keyboard. */
export const KEYBOARD_MIN_PX = 80;

/** The three snap heights in px for a layout viewport of `viewportHeight`. Full stops below the header and above the bar. */
export function sheetHeights(viewportHeight: number): Record<SheetSnap, number> {
  const half = Math.round(viewportHeight * 0.5);
  const full = Math.max(half, Math.round(Math.min(viewportHeight * 0.92, viewportHeight - CHROME_PX)));
  return { peek: PEEK_PX, half: Math.min(half, full), full };
}

/** The snap whose height is closest to `position`. */
export function nearestSnap(position: number, heights: Record<SheetSnap, number>): SheetSnap {
  let best: SheetSnap = "peek";
  for (const s of SHEET_SNAPS) {
    if (Math.abs(heights[s] - position) < Math.abs(heights[best] - position)) best = s;
  }
  return best;
}

/**
 * Where a drag that ended `position` px tall, moving at `velocity` px per ms (positive = growing, i.e. dragged up),
 * comes to rest. Slow drags settle on the nearest snap; a flick moves one snap in its direction.
 */
export function snapFromDrag(position: number, velocity: number, heights: Record<SheetSnap, number>): SheetSnap {
  const nearest = nearestSnap(position, heights);
  if (Math.abs(velocity) < FLICK_PX_PER_MS) return nearest;
  const i = SHEET_SNAPS.indexOf(nearest) + (velocity > 0 ? 1 : -1);
  return SHEET_SNAPS[Math.min(SHEET_SNAPS.length - 1, Math.max(0, i))];
}

/** A drag's height, held between the peek bar and the full sheet. */
export function clampHeight(height: number, heights: Record<SheetSnap, number>): number {
  return Math.min(heights.full, Math.max(heights.peek, height));
}

/**
 * How many px the composer must lift above the layout viewport's bottom so the on-screen keyboard does not cover it.
 * `layoutHeight` is the layout viewport (window.innerHeight), `viewportHeight` and `offsetTop` the visual viewport's.
 * Differences under KEYBOARD_MIN_PX are browser chrome and count as no keyboard.
 */
export function composerOffset(layoutHeight: number, viewportHeight: number, offsetTop: number): number {
  const inset = layoutHeight - (viewportHeight + offsetTop);
  return inset < KEYBOARD_MIN_PX ? 0 : Math.round(inset);
}

/**
 * The scroll (px, for window.scrollBy) that brings `rect` inside the band between `topLimit` and `bottomLimit` (the
 * sheet's top edge), keeping `margin` clear of each. Zero when it is already clear.
 */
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

/** The first non-empty line of a message, with bold marks and list dashes removed, for the peek bar. */
export function firstLine(text: string): string | null {
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\*\*/g, "").replace(/^\s*-\s+/, "").trim();
    if (line) return line;
  }
  return null;
}
