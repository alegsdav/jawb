import { describe, expect, it } from "vitest";
import { paragraph } from "@/lib/doc/model";
import type { DocJSON } from "@/lib/doc/types";
import {
  cleanMaterialLabel,
  docTextFromDoc,
  fromMaterialPatch,
  labelFromFileName,
  materialKind,
  materialPayload,
} from "@/lib/tutor/materials";

describe("labelFromFileName", () => {
  it("strips the extension and keeps the rest of the name", () => {
    expect(labelFromFileName("review.docx")).toBe("review");
    expect(labelFromFileName("Spring review.v2.pdf")).toBe("Spring review.v2");
    expect(labelFromFileName("notes.TXT")).toBe("notes");
  });

  it("falls back when nothing is left, and caps the label at 80 characters", () => {
    expect(labelFromFileName(".txt")).toBe("Uploaded file");
    expect(labelFromFileName(`${"x".repeat(120)}.pdf`)).toBe("x".repeat(80));
  });
});

describe("cleanMaterialLabel", () => {
  it("trims, caps at 80 and uses the fallback when blank", () => {
    expect(cleanMaterialLabel("  Q3 review  ")).toBe("Q3 review");
    expect(cleanMaterialLabel("   ")).toBe("Pasted text");
    expect(cleanMaterialLabel("   ", "Uploaded file")).toBe("Uploaded file");
    expect(cleanMaterialLabel(`  ${"y".repeat(100)}  `)).toHaveLength(80);
  });
});

describe("materialKind", () => {
  it("recognises PDF, Word and text files by type or extension", () => {
    expect(materialKind({ name: "a.pdf", type: "" })).toBe("pdf");
    expect(materialKind({ name: "a.bin", type: "application/pdf" })).toBe("pdf");
    expect(materialKind({ name: "a.docx", type: "" })).toBe("docx");
    expect(materialKind({ name: "a.txt", type: "" })).toBe("text");
    expect(materialKind({ name: "a.doc", type: "application/msword" })).toBeNull();
    expect(materialKind({ name: "a.png", type: "image/png" })).toBeNull();
  });
});

describe("docTextFromDoc", () => {
  it("joins the flattened paragraphs with newlines", () => {
    const doc = { type: "doc", content: [paragraph("Led a team of 4 analysts"), paragraph("Cut report time by 30%")] } as DocJSON;
    expect(docTextFromDoc(doc)).toBe("Led a team of 4 analysts\nCut report time by 30%");
  });
});

describe("materialPayload", () => {
  it("trims the text and cleans the label", () => {
    expect(materialPayload("  Led a team  ", " ")).toEqual({ text: "Led a team", label: "Pasted text" });
  });
});

describe("fromMaterialPatch", () => {
  it("leaves out facts that are not ticked", () => {
    const patch = fromMaterialPatch(
      "Review",
      [
        { text: "Led a team", include: true },
        { text: "Cut report time by 30%", include: false },
      ],
      null,
    );
    expect(patch.facts.map((f) => f.text)).toEqual(["Led a team"]);
  });

  it("trims edited text and drops blank texts", () => {
    const patch = fromMaterialPatch(
      "Review",
      [
        { text: "  Led a team of 4 analysts  ", include: true },
        { text: "   ", include: true },
        { text: "", include: true },
      ],
      null,
    );
    expect(patch.facts).toEqual([{ text: "Led a team of 4 analysts", experience_id: null }]);
  });

  it("sends experience_id null for None, and the chosen experience otherwise", () => {
    const facts = [{ text: "Led a team", include: true }];
    expect(fromMaterialPatch("Review", facts, null).facts[0].experience_id).toBeNull();
    expect(fromMaterialPatch("Review", facts, "exp-1").facts[0].experience_id).toBe("exp-1");
  });

  it("builds the facts.fromMaterial op with a cleaned label", () => {
    expect(fromMaterialPatch("  Q3 review  ", [{ text: "Led a team", include: true }], null)).toEqual({
      op: "facts.fromMaterial",
      label: "Q3 review",
      facts: [{ text: "Led a team", experience_id: null }],
    });
  });
});
