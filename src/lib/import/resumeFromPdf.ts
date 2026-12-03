import { flattenDoc } from "@/lib/doc/model";
import type { DocJSON } from "@/lib/doc/types";
import { emptyResume, withDoc } from "@/lib/resume";
import { NoTextError, pdfToDoc } from "@/lib/import/pdfToDoc";
import type { Resume } from "@/lib/types";

export const EMPTY_PDF_MESSAGE = "Couldn't find any text in that file.";

const hasText = (doc: DocJSON) => flattenDoc(doc).some((p) => p.text.trim());

export async function resumeFromPdf(data: Uint8Array): Promise<Resume> {
  const { doc, page } = await pdfToDoc(data);
  if (!hasText(doc)) throw new NoTextError(EMPTY_PDF_MESSAGE);
  return withDoc({ ...emptyResume(), page }, doc);
}
