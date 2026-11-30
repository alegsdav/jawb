"use client";

import type { ReactNode } from "react";
import type { TutorPaneProps, TutorTab } from "./contracts";

/**
 * Temporary stand-in for Workstream C's TutorPane, so the master page can be wired before the tutor UI lands.
 * Same props as the real one, plus `aboutMe` (the body of the About Me tab) and `outline` (counts of the master's
 * entries and bullets, from outlineFromDoc). Renders the Tutor | About Me tabs and the active body only.
 * Integration swaps the import in resume/page.tsx for ./TutorPane.
 */
export function TutorPane(props: TutorPaneProps & { aboutMe?: ReactNode; outline?: { experienceCount: number; bulletCount: number } }) {
  const { tab, onTab, aboutMe, bridge, outline } = props;
  const tabs: [TutorTab, string][] = [["tutor", "Tutor"], ["about", "About Me"]];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Tutor" className="flex h-9 shrink-0 items-stretch gap-4 border-b border-border px-4">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => onTab(key)}
            className={`-mb-px border-b-[1.5px] text-[13px] ${tab === key ? "border-fg text-fg" : "border-transparent text-muted hover:text-fg"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-[13px] text-muted">
        {tab === "about" ? (
          (aboutMe ?? <p>About Me</p>)
        ) : (
          <p>
            Tutor placeholder. Page count: {bridge.pageCount}. Entries: {outline?.experienceCount ?? 0}. Bullets:{" "}
            {outline?.bulletCount ?? 0}. Selected: {bridge.selection?.bullet_id ?? bridge.selection?.entry_id ?? "nothing"}.
          </p>
        )}
      </div>
    </div>
  );
}
