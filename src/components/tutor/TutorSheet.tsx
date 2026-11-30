"use client";

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useVisualViewport } from "@/lib/useVisualViewport";
import type { TutorTab } from "./contracts";
import {
  HEADER_PX, PEEK_PX, clampHeight, composerOffset, scrollDeltaToClear, sheetHeights, snapFromDrag, type SheetSnap,
} from "./sheetMath";

export type { SheetSnap } from "./sheetMath";

const TABS: { id: TutorTab; label: string }[] = [
  { id: "tutor", label: "Tutor" },
  { id: "about", label: "About Me" },
];

/** A pointer that moves less than this is a tap, not a drag. */
const TAP_SLOP_PX = 6;
/** Keeps a bullet this far from the sheet's top edge when the document scrolls it into view. */
const BULLET_MARGIN_PX = 16;
/** Above the app's bottom tab bar (4.25rem plus the home-indicator inset), as the page's bullet card sits. */
const TAB_BAR_BOTTOM = "calc(4.25rem + env(safe-area-inset-bottom))";
const PHONE_QUERY = "(max-width: 1023.98px)";

function onPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
}

type Props = {
  snap: SheetSnap;
  onSnap(snap: SheetSnap): void;
  /** The tutor's Tutor | About Me tab, shown in the sheet header on phones. */
  tab: TutorTab;
  onTab(tab: TutorTab): void;
  /** The first line of the thread's latest message, for the peek bar. */
  latestLine: string | null;
  /** The TutorPane and the desktop column's own bits. Rendered once, on both layouts. */
  children: ReactNode;
};

/**
 * The right column. On desktop (lg+) it is the plain column it always was. On phones it is a bottom sheet over the
 * document, with three snaps: peek (a handle bar), half, and full (below the app header, above the tab bar). The sheet
 * is the same element on both layouts, so the pane inside it is never mounted twice; only CSS changes.
 *
 * Phone behaviour: drag the handle (velocity-aware snap), tap it to toggle peek and half, or use the expand button.
 * Focusing the composer opens the sheet to full, and while the keyboard is up the sheet and its composer sit above it
 * (visualViewport). With the sheet at half, the bullet the student selects is scrolled above the sheet's top edge.
 */
export function TutorSheet({ snap, onSnap, tab, onTab, latestLine, children }: Props) {
  const rootRef = useRef<HTMLElement>(null);

  const [viewportH, setViewportH] = useState(0);
  useEffect(() => {
    const read = () => setViewportH(window.innerHeight);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  const heights = sheetHeights(viewportH || 844);

  const vv = useVisualViewport();
  const keyboard = vv ? composerOffset(vv.layoutHeight, vv.height, vv.offsetTop) : 0;
  const shownHeight = vv && keyboard > 0 ? Math.max(PEEK_PX, Math.round(vv.height - HEADER_PX)) : heights[snap];

  // The peek bar shows a dot when the thread gets a new message while the sheet is closed. Opening it clears the dot.
  const [unread, setUnread] = useState(false);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const prevLine = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevLine.current;
    prevLine.current = latestLine;
    if (prev !== null && latestLine !== prev && snapRef.current === "peek") setUnread(true);
  }, [latestLine]);
  useEffect(() => {
    if (snap !== "peek") setUnread(false);
  }, [snap]);

  // With the sheet at half, keep the document's selected bullet above the sheet. Selections inside the sheet are
  // ignored (typing in the composer must not scroll the page). Runs once after the snap settles, then on each selection.
  useEffect(() => {
    if (snap !== "half") return;
    const keepInView = () => {
      const root = rootRef.current;
      const node = window.getSelection()?.focusNode;
      if (!root || !node || root.contains(node) || !onPhone()) return;
      const el = node instanceof Element ? node : node.parentElement;
      if (!el) return;
      const delta = scrollDeltaToClear(el.getBoundingClientRect(), HEADER_PX, root.getBoundingClientRect().top, BULLET_MARGIN_PX);
      if (delta !== 0) window.scrollBy({ top: delta });
    };
    const settle = window.setTimeout(keepInView, 220); // after the height transition
    document.addEventListener("selectionchange", keepInView);
    return () => {
      window.clearTimeout(settle);
      document.removeEventListener("selectionchange", keepInView);
    };
  }, [snap]);

  // Drag state lives in refs: the sheet's height moves on the element directly, so no re-render per pointer move.
  const drag = useRef<{ id: number; startY: number; startH: number; lastY: number; lastT: number; v: number; h: number } | null>(null);
  const justDragged = useRef(false);

  const setHeightVar = (px: number, animate: boolean) => {
    const el = rootRef.current;
    if (!el) return;
    el.style.transition = animate ? "" : "none";
    el.style.setProperty("--sheet-h", `${px}px`);
  };

  const onHandleDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!onPhone() || (e.target as HTMLElement).closest("button")) return;
    justDragged.current = false;
    const startH = rootRef.current?.getBoundingClientRect().height ?? heights[snap];
    drag.current = { id: e.pointerId, startY: e.clientY, startH, lastY: e.clientY, lastT: e.timeStamp, v: 0, h: startH };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onHandleMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dy = d.startY - e.clientY; // positive = dragged up = taller
    if (Math.abs(dy) < TAP_SLOP_PX && !justDragged.current) return;
    justDragged.current = true;
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.v = (d.lastY - e.clientY) / dt;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    d.h = clampHeight(d.startH + dy, heights);
    setHeightVar(d.h, false);
  };

  const onHandleUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    if (!justDragged.current) return; // a tap: the click handler toggles
    const next = snapFromDrag(d.h, d.v, heights);
    setHeightVar(heights[next], true);
    onSnap(next);
  };

  // A tap on the bar (not on one of its buttons) toggles peek and half.
  const onHandleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (justDragged.current) {
      justDragged.current = false;
      return;
    }
    if (!onPhone() || (e.target as HTMLElement).closest("button")) return;
    onSnap(snap === "peek" ? "half" : "peek");
  };

  const expanded = snap === "full";

  const style = {
    "--sheet-h": `${shownHeight}px`,
    "--sheet-bottom": vv && keyboard > 0 ? `${keyboard}px` : TAB_BAR_BOTTOM,
  } as CSSProperties;

  return (
    <section
      ref={rootRef}
      style={style}
      // Focusing the composer (a textarea in the pane) opens the sheet to full, so the keyboard has room above it.
      onFocus={(e) => {
        if (e.target instanceof HTMLTextAreaElement && onPhone()) onSnap("full");
      }}
      className="flex min-w-0 flex-col lg:min-h-0 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[var(--sheet-bottom)] max-lg:z-30 max-lg:h-[var(--sheet-h)] max-lg:overflow-hidden max-lg:rounded-t-2xl max-lg:border-t max-lg:border-border max-lg:bg-surface max-lg:shadow-[0_-4px_16px_rgb(0_0_0/0.08)] max-lg:transition-[height,bottom] max-lg:duration-200 max-lg:ease-out"
    >
      {/* Phone header: the handle, then the peek summary or the Tutor | About Me tabs, then the expand button. */}
      <div
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={onHandleUp}
        onPointerCancel={onHandleUp}
        onClick={onHandleClick}
        className="flex shrink-0 cursor-grab select-none touch-none flex-col lg:hidden"
      >
        <div aria-hidden="true" className="flex h-5 items-center justify-center">
          <span className="h-1 w-10 rounded-full bg-border" />
        </div>
        <div className="flex min-h-11 items-center gap-2 pl-4 pr-2">
          {snap === "peek" ? (
            <p className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm">
              <span className="shrink-0 font-medium text-fg">Tutor</span>
              {unread ? <span aria-label="New message" role="status" className="h-2 w-2 shrink-0 rounded-full bg-accent" /> : null}
              <span className="min-w-0 truncate text-muted">{latestLine ?? "Ask about your resume"}</span>
            </p>
          ) : (
            <div role="tablist" aria-label="Right pane" className="flex min-w-0 flex-1 items-stretch gap-4">
              {TABS.map((t) => {
                const active = t.id === tab;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    id={`sheet-tab-${t.id}`}
                    aria-selected={active}
                    aria-controls={`tutor-panel-${t.id}`}
                    onClick={() => onTab(t.id)}
                    className={`relative flex min-h-11 shrink-0 items-center px-1 text-sm transition-colors ${
                      active ? "font-medium text-fg" : "text-muted hover:text-fg"
                    }`}
                  >
                    {t.label}
                    {active ? <span aria-hidden="true" className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            aria-label={expanded ? "Shrink tutor" : "Expand tutor"}
            onClick={() => onSnap(expanded ? "half" : "full")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:text-fg"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              {expanded ? <path d="M6 9l6 6 6-6" /> : <path d="M6 15l6-6 6 6" />}
            </svg>
          </button>
        </div>
      </div>
      {children}
    </section>
  );
}
