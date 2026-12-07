"use client";

import { useEffect, useId, useRef, useState } from "react";
import { TagIcon } from "@/components/icons";
import { KeywordChips } from "@/components/job/KeywordChips";
import type { KeywordItem } from "@/lib/keywordStatus";

export function KeywordButton({ items }: { items: KeywordItem[] }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    dialog.current?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  if (items.length === 0) return null;

  const missing = items.filter((i) => !i.found).length;
  const label = missing > 0 ? `Keywords from the posting, ${missing} missing` : "Keywords from the posting, all on your resume";

  return (
    <div
      ref={wrap}
      className="relative shrink-0"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
          button.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (open && e.relatedTarget && !wrap.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-muted hover:bg-border hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <TagIcon className="h-5 w-5" />
        {missing > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 min-w-4 h-4 rounded-full bg-bad px-1 text-center text-[10px] font-semibold leading-4 text-white"
          >
            {missing}
          </span>
        )}
      </button>
      {open && (
        <div
          ref={dialog}
          role="dialog"
          tabIndex={-1}
          aria-label="Keywords from the posting"
          id={id}
          className="float-dark absolute bottom-full right-0 z-40 mb-2 max-h-[50dvh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto p-3"
        >
          <p className="mb-2 text-xs font-medium">Keywords from the posting</p>
          <p className="float-muted mb-2 text-[11px]">Green is on this copy. Red is missing: ask the tutor to work it in.</p>
          <KeywordChips items={items} tone="dark" />
        </div>
      )}
    </div>
  );
}
