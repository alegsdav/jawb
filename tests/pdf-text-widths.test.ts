import { describe, expect, it } from "vitest";
import { glyphWidthsUnits, textWidthPt } from "@/lib/pdfTextWidths";

const FAMILIES = [
  null,
  "Calibri",
  "Carlito",
  "Arial",
  "Helvetica",
  "Times New Roman",
  "Georgia",
  "DejaVu Serif",
  "DejaVu Sans",
  "CMU Serif",
  "Latin Modern Roman",
  "Latin Modern Sans",
  "Some Unknown Family",
];
const STYLES = [
  [false, false],
  [true, false],
  [false, true],
  [true, true],
] as const;

describe("pdfTextWidths: every family and bold/italic combination has widths", () => {
  it("measures text and glyphs for each family, bold and italic, without throwing", () => {
    for (const family of FAMILIES) {
      for (const [bold, italic] of STYLES) {
        const width = textWidthPt("Resume, 2024 — “quotes”", family, bold, italic, 10);
        expect(Number.isFinite(width) && width > 0).toBe(true);
        const glyphs = glyphWidthsUnits("Resume ﬁ é", family, bold, italic);
        expect(glyphs).toHaveLength("Resume ﬁ é".length);
        expect(glyphs.every((w) => Number.isFinite(w) && w > 0)).toBe(true);
      }
    }
  });

  it("measures Helvetica bold italic with the Helvetica-Bold widths, which the standard AFM shares", () => {
    expect(textWidthPt("Portfolio: example.com", "Helvetica", true, true, 11)).toBeCloseTo(
      textWidthPt("Portfolio: example.com", "Helvetica", true, false, 11),
      6,
    );
    expect(glyphWidthsUnits("Portfolio", "Arial", true, true)).toEqual(glyphWidthsUnits("Portfolio", "Arial", true, false));
  });
});

describe("pdfTextWidths: characters the table lacks", () => {
  const carlito = (text: string) => glyphWidthsUnits(text, "Calibri", false, false);

  it("measures a no-break space as a space", () => {
    expect(carlito(" ")).toEqual(carlito(" "));
    expect(textWidthPt(" ", "Calibri", false, false, 10)).toBeCloseTo(textWidthPt(" ", "Calibri", false, false, 10), 6);
  });

  it("measures an accented letter as its base letter, precomposed or with a combining mark", () => {
    expect(carlito("é")).toEqual(carlito("e"));
    expect(carlito("é")).toEqual([carlito("e")[0], 0]);
  });

  it("measures a ligature as the letters it stands for", () => {
    expect(carlito("ﬁ")).toEqual([carlito("f")[0] + carlito("i")[0]]);
  });

  it("uses the fallback width for a character with no table entry and no decomposition", () => {
    expect(carlito("\u{1F600}")).toEqual([500, 500]);
  });
});
