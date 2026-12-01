import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASTER_PANEL_TAB_KEY, readMasterPanelTab, writeMasterPanelTab } from "@/lib/masterPanelTab";

/** A minimal localStorage: the tests run in node, which has no window. */
function stubStorage(store: Map<string, string>) {
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
  };
  vi.stubGlobal("window", { localStorage: storage });
}

describe("master panel tab", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to the tutor when nothing is stored", () => {
    stubStorage(new Map());
    expect(readMasterPanelTab()).toBe("tutor");
  });

  it("round-trips About Me, and back to the tutor", () => {
    const store = new Map<string, string>();
    stubStorage(store);
    writeMasterPanelTab("about");
    expect(store.get(MASTER_PANEL_TAB_KEY)).toBe("about");
    expect(readMasterPanelTab()).toBe("about");
    writeMasterPanelTab("tutor");
    expect(readMasterPanelTab()).toBe("tutor");
  });

  it("a stored value other than about reads as the tutor", () => {
    stubStorage(new Map([[MASTER_PANEL_TAB_KEY, "resume"]]));
    expect(readMasterPanelTab()).toBe("tutor");
    stubStorage(new Map([[MASTER_PANEL_TAB_KEY, "ABOUT"]]));
    expect(readMasterPanelTab()).toBe("tutor");
    stubStorage(new Map([[MASTER_PANEL_TAB_KEY, ""]]));
    expect(readMasterPanelTab()).toBe("tutor");
  });

  it("storage that throws reads as the tutor, and writing does not throw", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    vi.stubGlobal("window", { localStorage: throwing });
    expect(readMasterPanelTab()).toBe("tutor");
    expect(() => writeMasterPanelTab("about")).not.toThrow();
  });

  it("with no window (server render), reads as the tutor", () => {
    vi.stubGlobal("window", undefined);
    expect(readMasterPanelTab()).toBe("tutor");
  });
});
