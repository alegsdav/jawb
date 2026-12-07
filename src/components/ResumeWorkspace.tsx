"use client";

import type { ReactNode } from "react";
import { DocToolbar, EditorToolbar } from "@/components/DocToolbar";
import { REVIEW_SPLIT_KEY, ReviewPanelToggle, SplitPane } from "@/components/SplitPane";
import { TutorSheet, type SheetSnap } from "@/components/tutor/TutorSheet";
import type { TutorTab } from "@/components/tutor/contracts";

type Props = {
  editorActive: boolean;
  title?: ReactNode;
  menus: ReactNode;
  toolbarSlotRef: (el: HTMLDivElement | null) => void;
  toolbarEnd: ReactNode;
  editor: ReactNode;
  panelTabs: ReactNode;
  sheet: {
    snap: SheetSnap;
    onSnap: (snap: SheetSnap) => void;
    tab: TutorTab;
    onTab: (tab: TutorTab) => void;
    latestLine: string | null;
  };
  notices: ReactNode;
  commentSlotRef: (el: HTMLDivElement | null) => void;
  panel: ReactNode;
};

export function ResumeWorkspace({
  editorActive, title, menus, toolbarSlotRef, toolbarEnd, editor, panelTabs, sheet, notices, commentSlotRef, panel,
}: Props) {
  return (
    <SplitPane storageKey={REVIEW_SPLIT_KEY}>
      <section className={`flex min-w-0 flex-col lg:min-h-0 ${editorActive ? "flex-1" : "max-lg:flex-none"}`}>
        <div className="sticky top-0 z-10 shrink-0">
          <DocToolbar>
            {title}
            <div className="ml-2 whitespace-normal sm:whitespace-nowrap [&>div]:gap-0 [&_button[aria-haspopup]]:px-1.5 [&_[role=menu]]:min-w-44 sm:[&>div]:gap-0.5 sm:[&_button[aria-haspopup]]:px-2 sm:[&_[role=menu]]:min-w-56">{menus}</div>
            <ReviewPanelToggle placement="editor" />
          </DocToolbar>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="shrink-0">
            <EditorToolbar>
              <div ref={toolbarSlotRef} className="flex shrink-0 items-center" />
              <div className="ml-auto flex shrink-0 items-center gap-1">{toolbarEnd}</div>
            </EditorToolbar>
          </div>
          {editor}
        </div>
      </section>

      <TutorSheet {...sheet}>
        <div className="hidden app-bar shrink-0 items-stretch border-b border-border pl-6 pr-1.5 lg:flex">
          {panelTabs}
          <ReviewPanelToggle placement="panel" />
        </div>
        {notices}
        <div
          ref={commentSlotRef}
          className="empty:hidden shrink-0 px-4 pt-4 sm:px-6 max-lg:fixed max-lg:inset-x-2 max-lg:bottom-[calc(var(--sheet-h)+4.25rem+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:max-h-[45dvh] max-lg:overflow-y-auto max-lg:rounded-lg max-lg:shadow-lg"
        />
        <div className="flex min-h-0 flex-1 flex-col">{panel}</div>
      </TutorSheet>
    </SplitPane>
  );
}
