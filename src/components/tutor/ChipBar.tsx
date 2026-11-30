"use client";

import type { ChipId } from "@/lib/tutor/api-contract";
import type { ChipOption } from "@/lib/tutor/chips";

/** Context-picked quick chips in grey, with "Show all" / "Fewer" to reveal the rest of the catalogue. */
export function ChipBar({
  chips,
  showAll,
  onToggleAll,
  onPick,
  disabled,
}: {
  chips: ChipOption[];
  showAll: boolean;
  onToggleAll(): void;
  onPick(id: ChipId): void;
  disabled: boolean;
}) {
  return (
    // Capped at 40% of the pane (the pane is a size container): an expanded list scrolls inside itself.
    <div className="flex max-h-[40cqh] flex-wrap items-center gap-1.5 overflow-y-auto px-3 pb-2">
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          disabled={disabled}
          onClick={() => onPick(chip.id)}
          className="min-h-9 max-lg:min-h-11 rounded-full bg-surface-2 px-3 text-left text-xs text-fg hover:bg-border disabled:opacity-50"
        >
          {chip.label}
        </button>
      ))}
      <button type="button" onClick={onToggleAll} aria-expanded={showAll} className="min-h-9 max-lg:min-h-11 px-2 text-xs font-medium text-accent hover:underline">
        {showAll ? "Fewer" : "Show all"}
      </button>
    </div>
  );
}
