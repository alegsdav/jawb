"use client";

import type { Resume } from "@/lib/types";
import { countPlaceholders, plural } from "@/lib/facts";
import { visibleTexts } from "@/lib/status";
import { downloadBaseName } from "@/lib/fileName";

/** Every visible text field on the page (facts are never exported). Same function as visibleTexts in @/lib/status. */
export const resumeTexts = visibleTexts;

export function confirmPlaceholders(n: number, what: string, action: string): boolean {
  if (!n) return true;
  return confirm(
    `${what} still has ${plural(n, "[bracketed] placeholder")}. Replace ${n > 1 ? "them" : "it"} with your real numbers before you send it.\n\n${action} anyway?`,
  );
}

export async function downloadResumePdf(resume: Resume, baseName: string, { warn = true } = {}): Promise<boolean> {
  if (warn && !confirmPlaceholders(countPlaceholders(resumeTexts(resume)), "This resume", "Download")) return false;
  const [{ pdf }, { ResumePdf }] = await Promise.all([import("@react-pdf/renderer"), import("./ResumePdf")]);
  const blob = await pdf(<ResumePdf resume={resume} />).toBlob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${downloadBaseName([baseName])}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
