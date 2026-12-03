import { describe, expect, it } from "vitest";
import { downloadBaseName, isoDay, resumeFileBase } from "@/lib/fileName";

const dec3 = new Date(2026, 11, 3, 9, 30);

describe("isoDay", () => {
  it("zero-pads month and day in local time", () => {
    expect(isoDay(new Date(2026, 0, 5, 12))).toBe("2026-01-05");
    expect(isoDay(dec3)).toBe("2026-12-03");
  });
});

describe("resumeFileBase", () => {
  it("names a job copy by name, company and day", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "Shopify", date: dec3 })).toBe("Alex Kim - Shopify - 2026-12-03");
  });

  it("names the master resume with the Resume label", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "Resume", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
  });

  it("drops an empty name", () => {
    expect(resumeFileBase({ name: "", label: "Shopify", date: dec3 })).toBe("Shopify - 2026-12-03");
    expect(resumeFileBase({ name: null, label: "Shopify", date: dec3 })).toBe("Shopify - 2026-12-03");
  });

  it("keeps the date when the company name is long", () => {
    const out = resumeFileBase({ name: "Alex Kim", label: "C".repeat(200), date: dec3 });
    expect(out.endsWith(" - 2026-12-03")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(150);
  });

  it("omits the day when the date is invalid", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "Shopify", date: new Date("nope") })).toBe("Alex Kim - Shopify");
  });

  it("falls back to Resume for an empty company", () => {
    expect(resumeFileBase({ name: "Alex Kim", label: "", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
    expect(resumeFileBase({ name: "Alex Kim", label: "   ", date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
    expect(resumeFileBase({ name: "Alex Kim", label: undefined, date: dec3 })).toBe("Alex Kim - Resume - 2026-12-03");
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

  it("caps the length at 150 without a trailing space, hyphen or dot", () => {
    const out = downloadBaseName(["A".repeat(147) + " - B"]);
    expect(out.length).toBeLessThanOrEqual(150);
    expect(out).not.toMatch(/[\s.-]$/);
    expect(out).toBe("A".repeat(147));
  });

  it("does not leave a lone surrogate when cutting", () => {
    const out = downloadBaseName(["x".repeat(149) + "😀"]);
    expect(out.length).toBeLessThanOrEqual(150);
    expect(out).toBe("x".repeat(149));
  });
});
