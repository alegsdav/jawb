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

/**
 * The job page's tabs. The page and its loading state both read them from here, so they can't drift apart.
 * PANEL_TABS is the right-hand panel's row (desktop); JOB_TABS is the phone row, which starts with Resume.
 */
export const PANEL_TABS = [
  ["overview", "Overview"],
  ["job", "Posting"],
  ["cover", "Letter"],
  ["facts", "Facts"],
] as const;
export const JOB_TABS = [["resume", "Resume"], ...PANEL_TABS] as const;
export const MASTER_PANEL_TABS = [
  ["tutor", "Tutor"],
  ["about", "About Me"],
] as const;
export const MASTER_TABS = [["resume", "Resume"], ...MASTER_PANEL_TABS] as const;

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
function SkeletonFrame({ tabs, panelTabs, active, panelActive, orb, orbStartedAt }: {
  tabs: readonly (readonly [string, string])[];
  panelTabs: readonly (readonly [string, string])[];
  active: string;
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
            <div className="flex h-9 items-center border-b border-border bg-surface px-3 lg:hidden">
              <SkeletonTabs
                tabList={tabs}
                active={active}
                className="flex h-full min-w-0 flex-1 items-stretch gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              />
            </div>
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col max-lg:hidden lg:flex">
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
              <OrbDocument className="pb-6" startedAt={orbStartedAt} />
            ) : (
              <BlankDocument zoom={zoom} className="min-w-0 flex-1 pb-6 lg:min-h-0 lg:overflow-auto quiet-scroll" />
            )}
            <StatusBarFrame />
          </div>
        </section>

        <section className="hidden min-w-0 flex-col lg:flex lg:min-h-0">
          <div className="app-bar flex shrink-0 items-stretch border-b border-border pl-6 pr-1.5">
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
    <SkeletonFrame tabs={JOB_TABS} panelTabs={PANEL_TABS} active="resume" panelActive="overview" orb={orb} orbStartedAt={orbStartedAt} />
  ) : (
    <SkeletonFrame tabs={MASTER_TABS} panelTabs={MASTER_PANEL_TABS} active="resume" panelActive={masterTab} orb={false} />
  );
}
