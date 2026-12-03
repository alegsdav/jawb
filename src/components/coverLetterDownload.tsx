import type { Job, Resume } from "@/lib/types";
import { countPlaceholders } from "@/lib/facts";
import {
  coverLetterDocx, coverLetterFileBase, coverLetterLayout, coverLetterTxt, type CoverLetterLayout,
} from "@/lib/coverLetterFile";
import { confirmPlaceholders } from "./pdfDownload";

export type CoverLetterKind = "docx" | "pdf" | "txt";

const MIME: Record<CoverLetterKind, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  txt: "text/plain;charset=utf-8",
};

async function buildBlob(kind: CoverLetterKind, text: string, layout: CoverLetterLayout): Promise<Blob> {
  if (kind === "txt") return new Blob([coverLetterTxt(text)], { type: MIME.txt });
  if (kind === "docx") {
    const bytes = coverLetterDocx(text, { fontFamily: layout.fontFamily, sizePt: layout.sizePt, margins: layout.margins });
    return new Blob([new Uint8Array(bytes)], { type: MIME.docx });
  }
  const [{ pdf }, { CoverLetterPdf }] = await Promise.all([import("@react-pdf/renderer"), import("./CoverLetterPdf")]);
  return pdf(CoverLetterPdf({ text, layout })).toBlob();
}

export async function downloadCoverLetter(
  kind: CoverLetterKind,
  { text, resume, job }: { text: string; resume: Resume | null; job: Job },
): Promise<boolean> {
  if (!confirmPlaceholders(countPlaceholders([text]), "This cover letter", "Download")) return false;
  const blob = await buildBlob(kind, text, coverLetterLayout(resume));
  const base = coverLetterFileBase({ name: resume?.header.name, company: job.company, title: job.title, date: new Date() });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${base}.${kind}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
