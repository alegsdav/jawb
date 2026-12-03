import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { paragraph } from "@/lib/doc/model";
import { PAGE_DEFAULTS, type DocBlock, type DocJSON } from "@/lib/doc/types";
import { emptyResume, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import {
  coverLetterDocx, coverLetterFileBase, coverLetterFont, coverLetterLayout, coverLetterParagraphs, coverLetterPdfLine, coverLetterTxt,
} from "@/lib/coverLetterFile";

const docxXml = (text: string, opts: Partial<Parameters<typeof coverLetterDocx>[1]> = {}) => {
  const bytes = coverLetterDocx(text, {
    fontFamily: "Calibri",
    sizePt: 11,
    margins: { top: 1, right: 1, bottom: 1, left: 1 },
    ...opts,
  });
  return new TextDecoder().decode(unzipSync(bytes)["word/document.xml"]);
};

describe("coverLetterParagraphs", () => {
  it("splits on one or more blank lines and keeps single line breaks inside a paragraph", () => {
    expect(coverLetterParagraphs("Dear Sam,\nI am applying.\n\nThanks,\nAlex\n\n\n\nBye")).toEqual([
      ["Dear Sam,", "I am applying."],
      ["Thanks,", "Alex"],
      ["Bye"],
    ]);
  });

  it("normalises CRLF line endings", () => {
    expect(coverLetterParagraphs("One\r\ntwo\r\n\r\nThree")).toEqual([["One", "two"], ["Three"]]);
  });

  it("trims trailing whitespace on lines and treats whitespace-only lines as blank", () => {
    expect(coverLetterParagraphs("First line   \t\n second  \n   \nThird ")).toEqual([["First line", " second"], ["Third"]]);
  });

  it("drops empty paragraphs", () => {
    expect(coverLetterParagraphs("\n\n  \n\n")).toEqual([]);
    expect(coverLetterParagraphs("")).toEqual([]);
  });
});

describe("coverLetterFileBase", () => {
  it("joins name, company, Cover letter and the local date", () => {
    expect(coverLetterFileBase({ name: "Alex Kim", company: "Shopify", title: "Designer", date: new Date(2026, 11, 3, 18) }))
      .toBe("Alex Kim - Shopify - Cover letter - 2026-12-03");
  });

  it("caps a long name and title so the Cover letter part and the date survive", () => {
    const base = coverLetterFileBase({
      name: "A".repeat(80),
      company: "",
      title: "B".repeat(200),
      date: new Date(2026, 11, 3),
    });
    expect(base.endsWith(" - Cover letter - 2026-12-03")).toBe(true);
  });

  it("uses the job title when the company is empty", () => {
    expect(coverLetterFileBase({ name: "Alex Kim", company: "  ", title: "Designer", date: new Date(2026, 11, 3) }))
      .toBe("Alex Kim - Designer - Cover letter - 2026-12-03");
    expect(coverLetterFileBase({ name: "Alex Kim", company: null, title: "Designer", date: new Date(2026, 11, 3) }))
      .toBe("Alex Kim - Designer - Cover letter - 2026-12-03");
  });
});

describe("coverLetterDocx", () => {
  it("is a zip with the three minimal package parts", () => {
    const entries = Object.keys(unzipSync(coverLetterDocx("Hi", {
      fontFamily: "Calibri", sizePt: 11, margins: { top: 1, right: 1, bottom: 1, left: 1 },
    }))).sort();
    expect(entries).toEqual(["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
  });

  it("writes one paragraph per paragraph, with a line break for each inner line", () => {
    const xml = docxXml("Dear Sam,\nI am applying.\n\nThanks");
    expect(xml.match(/<w:p>/g)).toHaveLength(2);
    expect(xml).toContain("<w:t xml:space=\"preserve\">Dear Sam,</w:t><w:br/><w:t xml:space=\"preserve\">I am applying.</w:t>");
    expect(xml).toContain("<w:t xml:space=\"preserve\">Thanks</w:t>");
    expect(xml).toContain("<w:spacing w:after=\"240\" w:line=\"300\" w:lineRule=\"auto\"/>");
  });

  it("escapes XML special characters", () => {
    const xml = docxXml(`R&D <team> "lead" it's`);
    expect(xml).toContain("R&amp;D &lt;team&gt; &quot;lead&quot; it&apos;s");
    expect(xml).not.toContain("<team>");
  });

  it("sets the font, size in half-points and US Letter page size", () => {
    const xml = docxXml("Hi", { fontFamily: "Garamond", sizePt: 10.5 });
    expect(xml).toContain("<w:rFonts w:ascii=\"Garamond\" w:hAnsi=\"Garamond\" w:cs=\"Garamond\"/>");
    expect(xml).toContain("<w:sz w:val=\"21\"/>");
    expect(xml).toContain("<w:pgSz w:w=\"12240\" w:h=\"15840\"/>");
  });

  it("converts margins from inches to twips", () => {
    const xml = docxXml("Hi", { margins: { top: 1, right: 0.75, bottom: 0.5, left: 1.25 } });
    expect(xml).toContain("w:top=\"1440\" w:right=\"1080\" w:bottom=\"720\" w:left=\"1800\"");
  });

  it("strips characters that are illegal in XML 1.0", () => {
    const xml = docxXml("a\u0007b\u0000c\u001fd\te");
    expect(xml).toContain("<w:t xml:space=\"preserve\">abcd</w:t><w:tab/><w:t xml:space=\"preserve\">e</w:t>");
  });
});

describe("coverLetterTxt", () => {
  it("normalises CRLF and ends with exactly one newline", () => {
    expect(coverLetterTxt("Dear Sam,\r\n\r\nThanks\r\n")).toBe("Dear Sam,\n\nThanks\n");
    expect(coverLetterTxt("Dear Sam,\n\nThanks")).toBe("Dear Sam,\n\nThanks\n");
  });

  it("changes nothing else", () => {
    expect(coverLetterTxt("  spaced  \n\n\ttabbed")).toBe("  spaced  \n\n\ttabbed\n");
  });
});

describe("coverLetterFont and coverLetterLayout", () => {
  const sized = (text: string, fontSize: string, fontFamily?: string): DocBlock =>
    paragraph(text, { marks: [{ type: "textStyle", attrs: { fontSize, ...(fontFamily ? { fontFamily } : {}) } }] });
  const resumeWith = (...content: DocBlock[]): Resume => withDoc(emptyResume(), { type: "doc", content } as DocJSON);

  it("takes the family and size most characters are set in, not the 16pt name line", () => {
    const resume = resumeWith(
      sized("Ada Lovelace", "16pt"),
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [sized("Wrote a thesis on auctions and mechanism design", "11pt", "Times New Roman")] },
          { type: "listItem", content: [sized("Ran a seminar series for two terms", "11pt", "Times New Roman")] },
        ],
      },
    );
    expect(coverLetterFont(resume)).toEqual({ fontFamily: "Times New Roman", sizePt: 11 });
  });

  it("falls back to the document defaults with no resume", () => {
    expect(coverLetterFont(null)).toEqual({ fontFamily: "Calibri", sizePt: 11 });
  });

  it("returns the defaults and the page defaults' margins for no resume", () => {
    expect(coverLetterLayout(null)).toEqual({
      name: "",
      fontFamily: "Calibri",
      sizePt: 11,
      margins: {
        top: PAGE_DEFAULTS.marginTop,
        right: PAGE_DEFAULTS.marginRight,
        bottom: PAGE_DEFAULTS.marginBottom,
        left: PAGE_DEFAULTS.marginLeft,
      },
    });
  });
});

describe("coverLetterPdfLine", () => {
  it("turns tabs into spaces and drops control characters the PDF can't draw", () => {
    expect(coverLetterPdfLine("\tDear Ms. Lee,\u0007")).toBe("    Dear Ms. Lee,");
  });
});
