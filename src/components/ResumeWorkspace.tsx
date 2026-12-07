"use client";

import type { ReactNode } from "react";
import { DocToolbar, EditorToolbar } from "@/components/DocToolbar";
import { REVIEW_SPLIT_KEY, ReviewPanelToggle, SplitPane } from "@/components/SplitPane";
import { TutorSheet, type SheetSnap } from "@/components/tutor/TutorSheet";

type Props<T extends string> = {
  editorActive: boolean;
  title?: ReactNode;
  menus: ReactNode;
  toolbarSlotRef: (el: HTMLDivElement | null) => void;
  toolbarSlotContent?: ReactNode;
  toolbarMiddle?: ReactNode;
  toolbarEnd: ReactNode;
  showToolbar?: boolean;
  editor: ReactNode;
  panelTabs: ReactNode;
  sheet: {
    snap: SheetSnap;
    onSnap: (snap: SheetSnap) => void;
    tabs: readonly { id: T; label: string }[];
    tab: T;
    onTab: (tab: T) => void;
    latestLine: string | null;
    hint?: string;
  };
  notices: ReactNode;
  commentSlotRef: (el: HTMLDivElement | null) => void;
  panel: ReactNode;
};

export function ResumeWorkspace<T extends string>({
  editorActive, title, menus, toolbarSlotRef, toolbarSlotContent, toolbarMiddle, toolbarEnd, showToolbar = true, editor,
  panelTabs, sheet, notices, commentSlotRef, panel,
}: Props<T>) {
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
          {showToolbar && (
            <div className="shrink-0">
              <EditorToolbar>
                <div ref={toolbarSlotRef} className="flex shrink-0 items-center">{toolbarSlotContent}</div>
                {toolbarMiddle}
                <div className="ml-auto flex shrink-0 items-center gap-1">{toolbarEnd}</div>
              </EditorToolbar>
            </div>
          )}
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
