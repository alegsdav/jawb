"use client";

import { useCallback, useMemo, useState } from "react";
import type { Resume } from "@/lib/types";
import { docPlainText } from "@/lib/doc/model";
import { resumeDoc } from "@/lib/resume";
import { countPlaceholders } from "@/lib/facts";
import { downloadResumePdf, resumeTexts } from "./pdfDownload";
import { CopyIcon, DownloadIcon } from "./icons";
import { IconButton } from "./DocToolbar";

/** What gets printed or copied: the document and page setup, never the master-only `facts` or the baseline. */
const printable = (r: Resume): Resume => ({ version: r.version, doc: r.doc, page: r.page, header: r.header, sections: r.sections });

/**
 * "Download PDF" and "Copy as text" as reusable actions (toolbar buttons, menu items, or the compact
 * `ResumeActions` below). Failures set `error` to a short message instead of failing silently.
 *
 * `placeholderNotice` (the master page): a download of a resume that still has [placeholders] is held, and `unconfirmed`
 * shows how many, until `downloadAnyway()` (a non-blocking notice, never a dialog). Off by default: the PDF's own
 * confirm then runs, as before.
 */
export function useResumeActions(full: Resume, fileName: string | (() => string), opts: { placeholderNotice?: boolean } = {}) {
  const placeholderNotice = !!opts.placeholderNotice;
  const resume = useMemo(() => printable(full), [full]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(0);

  const build = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      await downloadResumePdf(resume, typeof fileName === "function" ? fileName() : fileName, { warn: !placeholderNotice });
    } catch (e) {
      console.error("PDF download failed:", e);
      setError("Couldn't build the PDF. Try again, or use Copy as text.");
    } finally {
      setBusy(false);
    }
  }, [resume, fileName, placeholderNotice]);

  /** Download: with `placeholderNotice`, a resume with placeholders waits for "Download anyway" (see `unconfirmed`). */
  const download = useCallback(async () => {
    if (placeholderNotice) {
      const n = countPlaceholders(resumeTexts(resume));
      if (n > 0) {
        setUnconfirmed(n);
        return;
      }
    }
    await build();
  }, [resume, placeholderNotice, build]);

  const downloadAnyway = useCallback(async () => {
    setUnconfirmed(0);
    await build();
  }, [build]);

  const copy = useCallback(async () => {
    setError("");
    try {
      await navigator.clipboard.writeText(docPlainText(resumeDoc(resume)));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Couldn't copy. Your browser blocked the clipboard; download the PDF instead.");
    }
  }, [resume]);

  return {
    download, downloadAnyway, copy, busy, copied, error,
    /** Placeholders still in the resume while a download waits for "Download anyway"; 0 otherwise. */
    unconfirmed,
    dismissUnconfirmed: () => setUnconfirmed(0),
  };
}

/** "Copy as text" and "Download PDF" as icon buttons, with the error message next to them. */
export function ResumeActions({ resume, fileName }: { resume: Resume; fileName: string }) {
  const { download, copy, busy, copied, error } = useResumeActions(resume, fileName);
  return (
    <>
      <IconButton label={copied ? "Copied" : "Copy as text"} onClick={copy}>
        <CopyIcon />
      </IconButton>
      <IconButton label={busy ? "Building PDF…" : "Download PDF"} onClick={download} disabled={busy}>
        <DownloadIcon />
      </IconButton>
      {error && (
        <span role="alert" className="max-w-xs truncate px-1 text-xs text-bad" title={error}>
          {error}
        </span>
      )}
    </>
  );
}
