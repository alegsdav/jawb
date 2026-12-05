"use client";

import type { ReactElement } from "react";
import { RATING, type BulletInfo } from "./docDecorations";

export function BulletCommentCard(props: {
  bulletId: string;
  info: BulletInfo;
  showChanges: boolean;
  quiet: boolean;
  onAccept: (text: string) => void;
  onReject?: (bulletId: string) => void;
  onClose: () => void;
  onSelectPlaceholder: (start: number, length: number) => void;
  context?: "job" | "master";
}): ReactElement | null {
  const { bulletId, info, showChanges, quiet, onAccept, onReject, onClose, onSelectPlaceholder, context = "job" } = props;
  const { view, fb, isNew, changed, suggestion, why, placeholders } = info;
  const placeholder = !quiet && placeholders.length > 0;

  if (!(view || changed || isNew || placeholder)) return null;

  const muted = "text-muted";
  const linkBtn = "text-xs text-muted underline underline-offset-2 hover:text-fg";

  return (
    <div
      data-comment-for={bulletId}
      className="doc-ui space-y-2 text-[13px] text-fg max-lg:rounded-lg max-lg:border max-lg:border-border max-lg:bg-surface max-lg:p-3 max-lg:shadow-sm"
      // The card isn't part of the text: clicks and focus inside it must not re-select the entry.
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
    >
      <div className="flex justify-end lg:hidden">
        <button
          type="button"
          aria-label="Close comment"
          title="Close comment"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClose}
          className="icon-btn -mr-1 -mt-1 shrink-0"
        >
          <span aria-hidden className="text-base leading-none">×</span>
        </button>
      </div>

      {fb && (
        <p>
          <span className={`font-semibold ${RATING[fb.rating].light}`}>{RATING[fb.rating].label}</span>
          <span className={muted}> · </span>
          {fb.note}
        </p>
      )}

      {view?.state === "updated" && <p className={muted}>Updated. The fit check rates the new wording next time you open this job.</p>}
      {view?.state === "stale" && <p className={muted}>Edited since the fit check. It&apos;s rated again next time you open this job.</p>}

      {suggestion && (
        <div className="space-y-2 pt-0.5">
          <p className="text-[14px] leading-relaxed text-fg">{suggestion}</p>
          {why && (
            <p>
              <span className="font-semibold">Why the edit is stronger:</span> {why}
            </p>
          )}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              className="rounded-md bg-fg px-3 py-1 text-xs font-medium text-surface"
              onClick={() => onAccept(suggestion)}
            >
              Accept
            </button>
            {onReject && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                className={linkBtn}
                onClick={() => onReject(bulletId)}
              >
                Reject
              </button>
            )}
          </div>
        </div>
      )}

      {placeholder && (
        <p>
          Fill{" "}
          {placeholders.map((p, i) => (
            <span key={p.start}>
              {i > 0 && (i === placeholders.length - 1 ? " and " : ", ")}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelectPlaceholder(p.start, p.text.length)}
                className="font-medium underline decoration-[#d9a800] decoration-2 underline-offset-2 hover:text-[#8a6d00]"
                title="Select it so you can type over it"
              >
                {p.text}
              </button>
            </span>
          ))}{" "}
          {context === "master" ? "before you download." : "before you apply."}
        </p>
      )}

      {showChanges && isNew && !view && <p className={muted}>Added in this tailored copy (not in your master resume).</p>}
    </div>
  );
}
