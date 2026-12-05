import type { MemoryPatch } from "@/lib/tutor/api-contract";
import { flattenDoc } from "@/lib/doc/model";
import type { DocJSON } from "@/lib/doc/types";

export const MATERIAL_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MATERIAL_LABEL_MAX = 80;
export const MATERIAL_FACT_MAX = 400;
export const PASTED_LABEL = "Pasted text";
export const UPLOADED_LABEL = "Uploaded file";

export type FromMaterialPatch = Extract<MemoryPatch, { op: "facts.fromMaterial" }>;

export type MaterialFact = { text: string; include: boolean };

export type MaterialKind = "pdf" | "docx" | "text";

export function cleanMaterialLabel(raw: string, fallback = PASTED_LABEL): string {
  const label = raw.trim().slice(0, MATERIAL_LABEL_MAX).trim();
  return label || fallback;
}

export function labelFromFileName(name: string): string {
  return cleanMaterialLabel(name.replace(/\.[^./\\]+$/, ""), UPLOADED_LABEL);
}

export function materialKind(file: { name: string; type: string }): MaterialKind | null {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf";
  if (/\.docx$/i.test(file.name) || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (file.type === "text/plain" || /\.txt$/i.test(file.name)) return "text";
  return null;
}

export function docTextFromDoc(doc: DocJSON): string {
  return flattenDoc(doc).map((p) => p.text).join("\n").trim();
}

export function materialPayload(text: string, label: string): { text: string; label: string } {
  return { text: text.trim(), label: cleanMaterialLabel(label) };
}

export function fromMaterialPatch(label: string, facts: MaterialFact[], experienceId: string | null): FromMaterialPatch {
  return {
    op: "facts.fromMaterial",
    label: cleanMaterialLabel(label),
    facts: facts
      .filter((f) => f.include)
      .map((f) => ({ text: f.text.trim().slice(0, MATERIAL_FACT_MAX), experience_id: experienceId }))
      .filter((f) => f.text.length > 0),
  };
}
