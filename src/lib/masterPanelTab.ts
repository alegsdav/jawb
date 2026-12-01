import { useSyncExternalStore } from "react";

/** The master page's right-pane tab, as remembered on this device. "resume" (phones only) is never stored. */
export type MasterPanelTab = "tutor" | "about";

export const MASTER_PANEL_TAB_KEY = "jawb:master-panel-tab";

/** Same-tab listeners: the storage event only fires in other tabs. */
const listeners = new Set<() => void>();

/** Anything other than "about" (including no value, or storage that is blocked or throws) reads as the tutor. */
export function readMasterPanelTab(): MasterPanelTab {
  if (typeof window === "undefined") return "tutor";
  try {
    return window.localStorage.getItem(MASTER_PANEL_TAB_KEY) === "about" ? "about" : "tutor";
  } catch {
    return "tutor";
  }
}

export function writeMasterPanelTab(tab: MasterPanelTab): void {
  try {
    window.localStorage.setItem(MASTER_PANEL_TAB_KEY, tab);
  } catch {
    // Storage blocked or full: the tab just isn't remembered.
  }
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === MASTER_PANEL_TAB_KEY) notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

/** The remembered tab, live: it follows writes in this tab and changes made in other tabs. */
export function useMasterPanelTab(): MasterPanelTab {
  // The server (and hydration) always renders the default; the stored choice arrives on the client after that.
  return useSyncExternalStore(subscribe, readMasterPanelTab, () => "tutor" as const);
}
