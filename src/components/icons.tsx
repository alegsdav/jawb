/** Small stroke icons (24px grid), used by the shell and dashboard. They take their colour from the text. */
type P = { className?: string };

const base = {
  width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true,
};

export const HomeIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M4 11.2 12 4l8 7.2" /><path d="M6 10v9h12v-9" /><path d="M10 19v-5h4v5" /></svg>
);
export const DocIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4" /><path d="M10 12h5M10 16h5" /></svg>
);
export const UserIcon = ({ className }: P) => (
  <svg {...base} className={className}><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c.6-3.6 3.3-5.5 7-5.5s6.4 1.9 7 5.5" /></svg>
);
export const PlusIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M12 5v14M5 12h14" /></svg>
);
export const SearchIcon = ({ className }: P) => (
  <svg {...base} className={className}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
);
export const LogoutIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /><path d="M10 8l-4 4 4 4M6 12h10" /></svg>
);
export const SendIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M21 3 10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></svg>
);
export const PencilIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z" /><path d="M14.5 6.5l3 3" /></svg>
);
export const ChatIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M4 5h16v11H9l-5 4z" /></svg>
);
export const ClockIcon = ({ className }: P) => (
  <svg {...base} className={className}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
);
export const CalendarIcon = ({ className }: P) => (
  <svg {...base} className={className}><rect x="4" y="5.5" width="16" height="14" rx="3" /><path d="M8 3.5v4M16 3.5v4M4 10h16" /></svg>
);
export const SparkIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7L4.5 10.9 10.1 9z" /></svg>
);

export const LinkIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1" /><path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" /></svg>
);

export const UndoIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M9 7 5 11l4 4" /><path d="M5 11h9a5 5 0 0 1 0 10h-2" /></svg>
);
export const RedoIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="m15 7 4 4-4 4" /><path d="M19 11h-9a5 5 0 0 0 0 10h2" /></svg>
);
export const DownloadIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" /><path d="M5 19h14" /></svg>
);
export const MoreIcon = ({ className }: P) => (
  <svg {...base} className={className}><circle cx="6" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18" cy="12" r="1.2" fill="currentColor" /></svg>
);
export const CopyIcon = ({ className }: P) => (
  <svg {...base} className={className}><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>
);
export const HelpIcon = ({ className }: P) => (
  <svg {...base} className={className}><circle cx="12" cy="12" r="8.5" /><path d="M9.8 9.5a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.5v.4" /><circle cx="12" cy="16.8" r=".6" fill="currentColor" /></svg>
);
export const ImportIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" /><path d="M5 14v5h14v-5" /></svg>
);
export const ChevronDownIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="m7 10 5 5 5-5" /></svg>
);
export const ChevronRightIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="m10 7 5 5-5 5" /></svg>
);
export const TrashIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></svg>
);
export const ArrowUpIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" /></svg>
);
export const ArrowDownIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M12 5v14M6.5 13.5 12 19l5.5-5.5" /></svg>
);
export const SettingsIcon = ({ className }: P) => (
  <svg {...base} className={className}><circle cx="12" cy="12" r="3" /><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6" /></svg>
);
export const ListIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10" /><circle cx="5" cy="6.5" r=".9" fill="currentColor" /><circle cx="5" cy="12" r=".9" fill="currentColor" /><circle cx="5" cy="17.5" r=".9" fill="currentColor" /></svg>
);
/** Like ListIcon, with a small "1 2 3" mark on each line instead of a dot. */
export const NumberedListIcon = ({ className }: P) => (
  <svg {...base} className={className}>
    <path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10" />
    <path d="M3.9 5.2 4.6 4.5V8.5" />
    <path d="M3.8 10.4a1.1 1.1 0 0 1 2.2 0c0 1-2.2 1.6-2.2 3.6H6" />
    <path d="M3.8 15.8a1 1 0 0 1 2 0 1 1 0 0 1-1 1 1 1 0 0 1 1 1 1 1 0 0 1-2 0" />
  </svg>
);
export const AlignLeftIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M4 6h16M4 10h10M4 14h16M4 18h10" /></svg>
);
export const AlignCenterIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M4 6h16M7 10h10M4 14h16M7 18h10" /></svg>
);
export const AlignRightIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M4 6h16M10 10h10M4 14h16M10 18h10" /></svg>
);
export const AlignJustifyIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>
);
export const BriefcaseIcon = ({ className }: P) => (
  <svg {...base} className={className}><rect x="3.5" y="7" width="17" height="12" rx="2.5" /><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" /></svg>
);

/** A close X, 18px with a slightly lighter 1.6 stroke (the search dialog's close button). */
export const CloseIcon = ({ className }: P) => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

/** A panel with a column line on the left: toggles the desktop sidebar. */
export const SidebarIcon = ({ className }: P) => (
  <svg {...base} className={className}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M9.5 4.5v15" /></svg>
);

/** A panel with a column line on the right: toggles the review panel (the mirror of SidebarIcon). */
export const PanelRightIcon = ({ className }: P) => (
  <svg {...base} className={className}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M14.5 4.5v15" /></svg>
);

/** A circular arrow: re-run something (the master resume's Re-analyze). */
export const RefreshIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></svg>
);

/** A filled curved back arrow (a rounded head pointing left, the tail sweeping down to the right): revert to the master's wording. */
export const RevertIcon = ({ className }: P) => (
  <svg width={14} height={14} viewBox="0 0 512 512" fill="currentColor" className={className} aria-hidden>
    <path d="M248 48v82c152 10 252 130 252 330 0 15-15 18-22 6-38-106-118-176-230-176v82c0 13-13 20-23 13L12 220c-10-8-10-22 0-30L225 35c10-7 23 0 23 13z" />
  </svg>
);

/** The app's wordmark: "Jawb" set in Young Serif (no glyph). `className` sets its size. */
export function Wordmark({ className = "text-[24px]" }: { className?: string }) {
  return <span className={`font-brand leading-none tracking-[-0.01em] text-fg ${className}`}>Jawb</span>;
}
