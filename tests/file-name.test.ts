import { describe, expect, it, vi } from "vitest";
import { downloadBaseName, resumeFileBase } from "@/lib/fileName";

const dec3 = new Date(2026, 11, 3, 9, 30);
const bytes = (s: string) => new TextEncoder().encode(s).length;

describe("resumeFileBase", () => {
  it("names a job copy by name, company and day", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "Shopify", date: dec3 })).toBe("Alex Kim - Shopify - 2026-12-03");
  });

  it("names the master resume with the Resume label", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "Resume", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
  });

  it("zero-pads the day in local time", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "Shopify", date: new Date(2026, 0, 5, 12) })).toBe(
      "Alex Kim - Shopify - 2026-01-05",
    );
  });

  it("drops an empty name", () => {
    expect(resumeFileBase({ name: "", label: "Shopify", date: dec3 })).toBe("Shopify - 2026-12-03");
    expect(resumeFileBase({ name: null, label: "Shopify", date: dec3 })).toBe("Shopify - 2026-12-03");
  });

  it("keeps the date when the company name is 200 CJK characters", () => {
    const out = resumeFileBase({ name: "Alex Kim", label: "株".repeat(200), date: dec3 });
    expect(out.endsWith(" - 2026-12-03")).toBe(true);
    expect(bytes(out)).toBeLessThanOrEqual(200);
  });

  it("omits the day when the date is invalid", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "Shopify", date: new Date("nope") })).toBe("Alex Kim - Shopify");
  });

  it("falls back to Resume for an empty company", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
    expect(resumeFileBase({ name: "Alex Kim", label: "   ", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
    expect(resumeFileBase({ name: "Alex Kim", label: undefined, date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
  });

  it("falls back to Resume when the label sanitizes to nothing", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "???", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
    expect(resumeFileBase({ name: "Alex Kim", label: "...", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
  });

  it("is unchanged when passed through downloadBaseName again", () => {
    const examples = [
      { name: "Alex Kim", label: "Shopify", date: dec3 },
      { name: "Alex Kim", label: "Resume", date: dec3 },
      { name: "", label: "Shopify", date: dec3 },
      { name: "Alex Kim", label: "", date: dec3 },
    ];
    for (const e of examples) {
      const base = resumeFileBase(e);
      expect(downloadBaseName([base])).toBe(base);
    }
  });
});

describe("downloadBaseName", () => {
  it("replaces illegal characters with spaces and collapses runs", () => {
    expect(downloadBaseName(['AT&T / R&D: "Ops"?'])).toBe("AT&T R&D Ops");
    expect(downloadBaseName(["a<b>c|d*e\\f"])).toBe("a b c d e f");
  });

  it("replaces control characters", () => {
    expect(downloadBaseName(["Alex\u0000Kim\tX\u001f\u007fY"])).toBe("Alex Kim X Y");
  });

  it("deletes invisible format characters such as bidi overrides, zero-width spaces and soft hyphens", () => {
    const bidi = downloadBaseName(["Acme\u202Efdp.exe"]);
    expect(bidi).not.toContain("\u202E");
    expect(bidi).toBe("Acmefdp.exe");
    const zw = downloadBaseName(["Sho\u200Bpify"]);
    expect(zw).not.toContain("\u200B");
    expect(zw).toBe("Shopify");
    expect(downloadBaseName(["Sho\u00ADpify"])).toBe("Shopify");
    expect(downloadBaseName(["Acme\uD800"])).toBe("Acme");
    expect(downloadBaseName(["\uFEFFAcme"])).toBe("Acme");
  });

  it("keeps accented letters, apostrophes, parentheses and punctuation", () => {
    expect(downloadBaseName(["José Núñez"])).toBe("José Núñez");
    expect(downloadBaseName(["Société Générale"])).toBe("Société Générale");
    expect(downloadBaseName(["O'Brien & Co. (UK), Ltd."])).toBe("O'Brien & Co. (UK), Ltd");
  });

  it("strips trailing dots and spaces from each part", () => {
    expect(downloadBaseName(["Acme Inc.", "Resume"])).toBe("Acme Inc - Resume");
    expect(downloadBaseName(["Acme Inc. . "])).toBe("Acme Inc");
  });

  it("strips leading dots so files are not hidden", () => {
    expect(downloadBaseName([".Net Corp"])).toBe("Net Corp");
    expect(downloadBaseName([".hidden", "Resume"])).toBe("hidden - Resume");
  });

  it("returns Resume when every part is empty", () => {
    expect(downloadBaseName([])).toBe("Resume");
    expect(downloadBaseName(["", "  "])).toBe("Resume");
    expect(downloadBaseName([null, undefined, "..."])).toBe("Resume");
  });

  it("drops empty parts and trims the joined result", () => {
    expect(downloadBaseName(["  ", "Shopify", null, "2026-12-03"])).toBe("Shopify - 2026-12-03");
  });

  it("caps the joined name at 200 UTF-8 bytes without a trailing space, hyphen or dot", () => {
    const out = downloadBaseName(["A".repeat(198) + " - B"]);
    expect(bytes(out)).toBeLessThanOrEqual(200);
    expect(out).not.toMatch(/[\s.-]$/);
    expect(out).toBe("A".repeat(198));
  });

  it("never splits an emoji or leaves a replacement character", () => {
    const out = downloadBaseName(["x".repeat(199) + "😀"]);
    expect(bytes(out)).toBeLessThanOrEqual(200);
    expect(out).not.toContain("�");
    expect(out).toBe("x".repeat(199));
    expect(downloadBaseName(["😀".repeat(60)])).toBe("😀".repeat(50));
  });

  it("keeps the joiners that Persian, Hindi and emoji sequences need", () => {
    expect(downloadBaseName(["\u062F\u06CC\u062C\u06CC\u200C\u06A9\u0627\u0644\u0627"])).toBe("\u062F\u06CC\u062C\u06CC\u200C\u06A9\u0627\u0644\u0627");
    expect(downloadBaseName(["\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"])).toBe("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}");
  });

  it("composes accents before cutting, so a cut never drops a mark", () => {
    const out = resumeFileBase({ name: "e".repeat(78) + "e\u0301", label: "Shopify", date: new Date(2026, 11, 3) });
    expect(out).toBe("e".repeat(78) + "\u00E9 - Shopify - 2026-12-03");
  });

  it("cuts only between whole characters", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    const out = resumeFileBase({ name: "x".repeat(70) + family, label: "Shopify", date: new Date(2026, 11, 3) });
    expect(out).toBe("x".repeat(70) + " - Shopify - 2026-12-03");
    const ksha = "\u0915\u094D\u0937";
    const hindi = resumeFileBase({ name: "\u0905".repeat(25) + ksha, label: "Shopify", date: new Date(2026, 11, 3) });
    expect(hindi.startsWith("\u0905".repeat(25) + " - ")).toBe(true);
  });

  it("drops joiners at the edges of a part", () => {
    expect(resumeFileBase({ name: "\u200D", label: "Shopify", date: new Date(2026, 11, 3) })).toBe("Shopify - 2026-12-03");
  });

  it("keeps emoji tag sequences such as subdivision flags", () => {
    const england = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
    expect(downloadBaseName([england])).toBe(england);
  });

  it("falls back to Resume when the company is only hyphens", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "-", date: new Date(2026, 11, 3) })).toBe("Alex Kim - Resume - 2026-12-03");
  });

  it("drops tag characters at the start of a part", () => {
    expect(resumeFileBase({ name: "\u{E0041}\u{E0042}", label: "Shopify", date: new Date(2026, 11, 3) })).toBe("Shopify - 2026-12-03");
  });

  it("cuts by code point when Intl.Segmenter is missing", async () => {
    const original = Intl.Segmenter;
    vi.resetModules();
    Object.defineProperty(Intl, "Segmenter", { value: undefined, configurable: true, writable: true });
    try {
      const mod = await import("@/lib/fileName");
      expect(mod.resumeFileBase({ name: "Alex Kim", label: "Shopify", date: new Date(2026, 11, 3) })).toBe("Alex Kim - Shopify - 2026-12-03");
      expect(mod.downloadBaseName(["\u{1F600}".repeat(60)])).toBe("\u{1F600}".repeat(50));
    } finally {
      Object.defineProperty(Intl, "Segmenter", { value: original, configurable: true, writable: true });
      vi.resetModules();
    }
  });
});
