"use client";

import { PAGE_DEFAULTS } from "@/lib/doc/types";
import { useMasterPanelTab } from "@/lib/masterPanelTab";
import { DocToolbar, EditorToolbar, IconButton, MenuBar, ToolbarSep, useZoom } from "./DocToolbar";
import { FormatToolbar } from "./FormatToolbar";
import { REVIEW_SPLIT_KEY, SplitPane } from "./SplitPane";
import { EMPTY_FORMAT_STATE, NOOP_COMMANDS } from "./editorTypes";
import { DownloadIcon } from "./icons";
import { EditorCanvas } from "./ZoomFrame";
import { OrbDocument } from "./ui/liquid-orb";
import { CHIP_TAB_CLASS, StaticChip } from "./ui/tab-chips";

export type EditorKind = "job" | "master";

export const PANEL_TABS = [
  ["tutor", "Tutor"],
  ["job", "Posting"],
  ["cover", "Letter"],
  ["about", "About Me"],
] as const;
export const MASTER_PANEL_TABS = [
  ["tutor", "Tutor"],
  ["about", "About Me"],
] as const;

const noop = () => {};

const MenuLabel = ({ children }: { children: React.ReactNode }) => (
  <span className="rounded px-1.5 py-1 text-[13px] text-fg sm:px-2">{children}</span>
);

export function BlankDocument({ zoom, className }: { zoom: number; className: string }) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <EditorCanvas zoom={zoom} className={className}>
        {/* The wrapper ResumeDocument puts the page in: its top padding is what places the page on the canvas. */}
        <div className="doc-canvas">
          <div
            className="doc-page doc-page-blank"
            style={{
              padding: `${PAGE_DEFAULTS.marginTop}in ${PAGE_DEFAULTS.marginRight}in ${PAGE_DEFAULTS.marginBottom}in ${PAGE_DEFAULTS.marginLeft}in`,
            }}
          />
        </div>
      </EditorCanvas>
    </div>
  );
}

export function StatusBarFrame() {
  return <div className="h-7 shrink-0 flex items-center gap-3 px-3 border-t border-border bg-surface text-[11px] text-muted" />;
}

function SkeletonTabs({
  tabList, active, className,
}: {
  tabList: readonly (readonly [string, string])[];
  active: string;
  className: string;
}) {
  return (
    <div className={className}>
      {tabList.map(([key, label]) => (
        <span key={key} className={`${CHIP_TAB_CLASS} -mb-px text-[13px] ${key === active ? "text-fg" : "text-muted"}`}>
          {key === active ? <StaticChip /> : null}
          <span className="relative">{label}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * Shell of an editor page: the same frame as the real page (document column, panel column), with no data. The job and
 * master pages share it; only the tab lists and the document's zoom key differ, and the zoom key is shared too.
 */
function SkeletonFrame({ panelTabs, panelActive, orb, orbStartedAt }: {
  panelTabs: readonly (readonly [string, string])[];
  panelActive: string;
  orb: boolean;
  orbStartedAt?: number;
}) {
  const [zoom] = useZoom("doc");
  return (
    <div className="flex min-h-[calc(100dvh-7rem)] flex-col sm:min-h-[calc(100dvh-7.5rem)] lg:h-full lg:min-h-0">
      <SplitPane storageKey={REVIEW_SPLIT_KEY}>
        <section className="flex min-w-0 flex-col max-lg:flex-1 lg:min-h-0">
          <div className="sticky top-0 z-10 shrink-0">
            <DocToolbar>
              <div className="ml-2 whitespace-normal sm:whitespace-nowrap [&>div]:gap-0 [&_button[aria-haspopup]]:px-1.5 [&_[role=menu]]:min-w-44 sm:[&>div]:gap-0.5 sm:[&_button[aria-haspopup]]:px-2 sm:[&_[role=menu]]:min-w-56">
                <MenuBar>
                  <MenuLabel>File</MenuLabel>
                  <MenuLabel>Format</MenuLabel>
                </MenuBar>
              </div>
            </DocToolbar>
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="shrink-0">
              <EditorToolbar>
                <div className="flex shrink-0 items-center">
                  <FormatToolbar fmt={EMPTY_FORMAT_STATE} commands={NOOP_COMMANDS} />
                </div>
                <ToolbarSep />
                <div className="ml-auto flex shrink-0 items-center gap-1">
                  <IconButton label="Download PDF" onClick={noop} disabled>
                    <DownloadIcon />
                  </IconButton>
                </div>
              </EditorToolbar>
            </div>
            {orb ? (
              <OrbDocument className="pb-6 max-lg:pb-36" startedAt={orbStartedAt} />
            ) : (
              <BlankDocument zoom={zoom} className="min-w-0 flex-1 pb-6 max-lg:pb-36 lg:min-h-0 lg:overflow-auto quiet-scroll" />
            )}
            <StatusBarFrame />
          </div>
        </section>

        <section className="flex min-w-0 flex-col max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:h-16 max-lg:overflow-hidden max-lg:rounded-t-2xl max-lg:border-t max-lg:border-border max-lg:bg-surface lg:min-h-0">
          <div aria-hidden="true" className="flex shrink-0 flex-col lg:hidden">
            <div className="flex h-5 items-center justify-center">
              <span className="h-1 w-10 rounded-full bg-border" />
            </div>
            <p className="flex min-h-11 items-center pl-4 text-sm font-medium text-fg">Tutor</p>
          </div>
          <div className="app-bar flex shrink-0 items-stretch border-b border-border pl-6 pr-1.5 max-lg:hidden">
            <SkeletonTabs tabList={panelTabs} active={panelActive} className="flex h-full min-w-0 items-stretch gap-1 overflow-hidden" />
          </div>
        </section>
      </SplitPane>
    </div>
  );
}

export function EditorSkeleton({ kind, orb = false, orbStartedAt }: { kind: EditorKind; orb?: boolean; orbStartedAt?: number }) {
  const masterTab = useMasterPanelTab();
  return kind === "job" ? (
    <SkeletonFrame panelTabs={PANEL_TABS} panelActive="tutor" orb={orb} orbStartedAt={orbStartedAt} />
  ) : (
    <SkeletonFrame panelTabs={MASTER_PANEL_TABS} panelActive={masterTab} orb={false} />
  );
}
