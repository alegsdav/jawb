"use client";

import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

const CloseCtx = createContext<() => void>(() => {});

/**
 * Small dropdown menu: a button (aria-haspopup/aria-expanded) and a popup of `MenuItem`s.
 * Closes on outside tap/click, Escape, or picking an item. Works with touch (no reliance on
 * focus/blur, which iOS Safari doesn't give buttons) and flips to stay on screen at phone widths.
 */
export function Menu({
  label, children, buttonClassName = "btn btn-sm", title, portal = false, disabled = false,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  buttonClassName?: string;
  disabled?: boolean;
  title?: string;
  portal?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [alignLeft, setAlignLeft] = useState(false);
  const [at, setAt] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const items = () => Array.from(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !list.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    // A portalled popup is placed once; if the page or a list under it scrolls, close it rather than leave it behind.
    const onMove = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    if (portal) {
      window.addEventListener("scroll", onMove, true);
      window.addEventListener("resize", onMove);
    }
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open, portal]);

  function toggle(e: React.MouseEvent) {
    if (open) return setOpen(false);
    const r = button.current?.getBoundingClientRect();
    const popupWidth = 272;
    setAlignLeft(!r || r.left + popupWidth <= window.innerWidth);
    if (portal && r) {
      const left = Math.max(8, Math.min(r.left, window.innerWidth - popupWidth - 8));
      const roomBelow = window.innerHeight - r.bottom;
      setAt(roomBelow < 200 ? { bottom: window.innerHeight - r.top + 4, left } : { top: r.bottom + 4, left });
    }
    setOpen(true);
    if (e.detail === 0) requestAnimationFrame(() => items()[0]?.focus());
  }

  function onListKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
      return;
    }
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = all.length;
      all[(i + (e.key === "ArrowDown" ? 1 : n - 1) + n) % n]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      all[e.key === "Home" ? 0 : all.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  const popup = open ? (
    <div
      ref={list}
      id={id}
      data-doc-keep-selection
      role="menu"
      onKeyDown={onListKey}
      style={portal && at ? { position: "fixed", top: at.top, bottom: at.bottom, left: at.left } : undefined}
      className={`float-dark z-40 min-w-56 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-1 ${
        portal
          ? "max-h-[calc(100dvh-2rem)]"
          : `absolute top-full mt-1 max-h-[calc(100dvh-8rem-56px)] lg:max-h-[calc(100dvh-8rem)] ${alignLeft ? "left-0" : "right-0"}`
      }`}
    >
      <CloseCtx.Provider value={() => setOpen(false)}>{children}</CloseCtx.Provider>
    </div>
  ) : null;

  return (
    <div ref={wrap} className="relative">
      <button
        ref={button}
        type="button"
        data-doc-keep-selection
        className={buttonClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={title}
        title={title}
        disabled={disabled}
        onClick={toggle}
      >
        {label}
      </button>
      {portal && popup ? createPortal(popup, document.body) : popup}
    </div>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="float-sep my-1" />;
}

export function MenuItem({
  onSelect, children, hint, shortcut, danger, disabled, className = "",
}: {
  onSelect: () => void;
  children: React.ReactNode;
  className?: string;
  hint?: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  const close = useContext(CloseCtx);
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      // Keep focus where it is (the document field) while the mouse is pressed; keyboard activation is unaffected.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        close();
        onSelect();
      }}
      className={`float-item w-full flex-col items-start focus:outline-none disabled:opacity-50 ${className}`}
      style={danger ? { color: "#ff8a8a" } : undefined}
    >
      {shortcut ? (
        <span className="flex w-full items-center justify-between gap-6">
          <span>{children}</span>
          <span className="float-muted shrink-0 text-[11px]">{shortcut}</span>
        </span>
      ) : (
        children
      )}
      {hint && <span className="float-muted block max-w-[18rem] whitespace-normal text-[11px] leading-snug">{hint}</span>}
    </button>
  );
}
