// Rows stop 6px short of the scroll box's right edge, so their backgrounds never touch the white canvas. The scroll box
// itself (and its scrollbar) keeps the full width. Every row type uses this width, so the inset is the same everywhere.
export const ROW_BASE = "flex h-8 w-[calc(100%_-_6px)] items-center gap-2.5 rounded-lg text-[14px] leading-5 whitespace-nowrap text-[var(--sidebar-row)]";
export const ROW = `${ROW_BASE} px-2`;
/**
 * A job row. The label uses the full width and fades out at the right edge (see .row-fade in globals.css); the ⋯
 * button sits over that edge on its own layer, and the fade moves in while it shows.
 */
export const JOB_ROW = `${ROW_BASE} pl-2 pr-0`;
export const ROW_IDLE = "hover:bg-fg/[0.04]";
export const ROW_ACTIVE = "bg-fg/[0.05]";
export const JOB_MORE_RIGHT = "right-2.5";
export const ICON = "h-[17px] w-[17px] shrink-0";
