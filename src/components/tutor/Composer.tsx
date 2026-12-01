"use client";

import { useState } from "react";

export const MAX_MESSAGE = 2000;

/**
 * The message box with a square accent send button. Enter sends; Shift+Enter adds a line. Escape (this box has no other
 * use for it) calls `onEscape`, which drops the attached bullet.
 */
export function Composer({ onSend, disabled, onEscape }: { onSend(text: string): void; disabled: boolean; onEscape?(): void }) {
  const [value, setValue] = useState("");
  const text = value.trim();
  const canSend = !disabled && text.length > 0;

  const submit = () => {
    if (!canSend) return;
    onSend(text);
    setValue("");
  };

  return (
    <form
      className="flex items-end gap-2 px-3 pb-3 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="sr-only" htmlFor="tutor-composer">
        Message the tutor
      </label>
      <textarea
        id="tutor-composer"
        rows={1}
        maxLength={MAX_MESSAGE}
        value={value}
        disabled={disabled}
        // 16px on phones: iOS zooms the page when a smaller field is focused. The keyboard's Return key reads "send".
        enterKeyHint="send"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape" && onEscape) {
            e.preventDefault();
            onEscape();
          }
        }}
        placeholder="Ask the tutor, or tell it what changed"
        className="field-sizing-content max-h-32 min-h-11 flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2.5 text-sm max-lg:text-base text-fg placeholder:text-muted focus:border-accent focus:outline-none disabled:opacity-60"
      />
      {/* aria-disabled (not disabled) keeps the button focusable, so its focus ring shows; submit() ignores the click. */}
      <button
        type="submit"
        aria-disabled={!canSend}
        aria-label="Send message"
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-accent text-white hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          canSend ? "" : "cursor-default opacity-40"
        }`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 19V5" />
          <path d="M5.5 11.5L12 5l6.5 6.5" />
        </svg>
      </button>
    </form>
  );
}
