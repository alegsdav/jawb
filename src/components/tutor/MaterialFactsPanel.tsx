"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Experience } from "@/lib/tutor/types";
import { postApi } from "@/lib/api";
import { LoadingState } from "@/components/ui/loading-state";
import {
  MATERIAL_FACT_MAX,
  MATERIAL_LABEL_MAX,
  MATERIAL_MAX_FILE_BYTES,
  PASTED_LABEL,
  cleanMaterialLabel,
  docTextFromDoc,
  fromMaterialPatch,
  labelFromFileName,
  materialKind,
  materialPayload,
  type FromMaterialPatch,
  type MaterialFact,
  type MaterialKind,
} from "@/lib/tutor/materials";

const PATH = "/api/tutor/materials";
const ACCEPT = ".pdf,.docx,.txt,application/pdf,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const READ_DOCX_FAILED = "Couldn't read that Word file. Save it again as .docx, or export it as PDF.";
const READ_FILE_FAILED = "Couldn't read that file. Try again, or paste the text.";

type Proposals = { proposed: string[]; dropped: number; label: string };
type Result = { data?: Proposals; error?: string };
type Mode = "paste" | "upload";

async function fileText(file: File, kind: Exclude<MaterialKind, "pdf">): Promise<{ text: string } | { error: string }> {
  if (kind === "text") return { text: (await file.text()).trim() };
  const { docxToDoc, DocxError } = await import("@/lib/import/docxToDoc");
  try {
    return { text: docTextFromDoc(docxToDoc(new Uint8Array(await file.arrayBuffer())).doc) };
  } catch (e) {
    if (e instanceof DocxError) return { error: e.message };
    return { error: READ_DOCX_FAILED };
  }
}

const plural = (n: number) => (n === 1 ? "fact" : "facts");

export function MaterialFactsPanel({
  experiences,
  onKeep,
}: {
  experiences: Experience[];
  onKeep: (patch: FromMaterialPatch) => Promise<boolean>;
}) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const session = useRef(0);
  const wasOpen = useRef(false);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("paste");
  const [pasted, setPasted] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState(PASTED_LABEL);
  const [review, setReview] = useState<MaterialFact[] | null>(null);
  const [label, setLabel] = useState(PASTED_LABEL);
  const [dropped, setDropped] = useState(0);
  const [experienceId, setExperienceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) wasOpen.current = true;
    else if (wasOpen.current) buttonRef.current?.focus();
  }, [open]);

  const close = () => {
    session.current += 1;
    setMode("paste");
    setPasted("");
    setFile(null);
    setName(PASTED_LABEL);
    setReview(null);
    setLabel(PASTED_LABEL);
    setDropped(0);
    setExperienceId("");
    setBusy(false);
    setError("");
    setOpen(false);
  };

  const chooseFile = (f: File | null) => {
    setError("");
    if (!f) {
      setFile(null);
      return;
    }
    if (f.size > MATERIAL_MAX_FILE_BYTES) {
      setFile(null);
      setError("That file is over 4 MB.");
      return;
    }
    if (!materialKind(f)) {
      setFile(null);
      setError("Upload a PDF, a Word (.docx) file or a text (.txt) file.");
      return;
    }
    setFile(f);
    setName(labelFromFileName(f.name));
  };

  const requestProposals = async (): Promise<Result> => {
    const chosen = cleanMaterialLabel(name, file ? labelFromFileName(file.name) : PASTED_LABEL);
    if (mode === "paste") {
      if (!pasted.trim()) return { error: "Paste the text first." };
      return postApi<Proposals>(PATH, materialPayload(pasted, chosen));
    }
    const kind = file ? materialKind(file) : null;
    if (!file || !kind) return { error: "Choose a file first." };
    if (kind === "pdf") {
      const body = new FormData();
      body.append("file", file);
      body.append("label", chosen);
      return postApi<Proposals>(PATH, body);
    }
    const read = await fileText(file, kind);
    if ("error" in read) return { error: read.error };
    if (!read.text) return { error: "Couldn't find any text in that file." };
    return postApi<Proposals>(PATH, materialPayload(read.text, chosen));
  };

  const findFacts = async () => {
    setError("");
    setBusy(true);
    const current = session.current;
    let result: Result;
    try {
      result = await requestProposals();
    } catch {
      result = { error: READ_FILE_FAILED };
    }
    if (current !== session.current) return;
    setBusy(false);
    if (!result.data) {
      setError(result.error ?? "Couldn't read that document. Try again in a minute.");
      return;
    }
    setLabel(result.data.label);
    setDropped(result.data.dropped);
    setReview(result.data.proposed.map((text) => ({ text, include: true })));
    setExperienceId("");
  };

  const keep = async () => {
    if (!review) return;
    const patch = fromMaterialPatch(label, review, experienceId || null);
    if (patch.facts.length === 0) return;
    const current = session.current;
    setBusy(true);
    setError("");
    const ok = await onKeep(patch);
    if (current !== session.current) return;
    if (ok) close();
    else setBusy(false);
  };

  const editReview = (index: number, change: Partial<MaterialFact>) => {
    setReview((rows) => (rows ? rows.map((r, i) => (i === index ? { ...r, ...change } : r)) : rows));
  };

  const keptCount = review?.filter((r) => r.include && r.text.trim()).length ?? 0;

  if (!open) {
    return (
      <button
        ref={buttonRef}
        type="button"
        className="inline-flex min-h-9 items-center rounded-md px-2 text-[13px] font-medium text-accent hover:bg-surface-2"
        onClick={() => setOpen(true)}
      >
        Add from a document
      </button>
    );
  }

  return (
    <section
      role="region"
      aria-labelledby={titleId}
      className="space-y-3 rounded-md border border-border p-3"
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="text-[13px] font-medium">
          Add facts from a document
        </h3>
        <button
          type="button"
          className="inline-flex min-h-9 items-center rounded-md px-2 text-[13px] text-muted hover:bg-surface-2 hover:text-fg"
          onClick={close}
        >
          Cancel
        </button>
      </div>

      {review === null ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void findFacts();
          }}
        >
          <div role="group" aria-label="Where the text comes from" className="flex gap-2">
            {(["paste", "upload"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                disabled={busy}
                onClick={() => {
                  setMode(m);
                  setError("");
                }}
                className={`min-h-9 rounded-md border px-3 text-[13px] ${
                  mode === m ? "border-accent bg-accent-soft text-fg" : "border-border text-muted hover:text-fg"
                }`}
              >
                {m === "paste" ? "Paste" : "Upload"}
              </button>
            ))}
          </div>

          {mode === "paste" ? (
            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-paste`} className="block text-[13px] font-medium">
                Paste a review, project summary or email
              </label>
              <textarea
                id={`${baseId}-paste`}
                className="input min-h-32 w-full text-[13px]"
                value={pasted}
                autoFocus
                disabled={busy}
                onChange={(e) => setPasted(e.target.value)}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor={`${baseId}-file`} className="block text-[13px] font-medium">
                File (PDF, Word or text, up to 4 MB)
              </label>
              <input
                id={`${baseId}-file`}
                type="file"
                accept={ACCEPT}
                disabled={busy}
                autoFocus
                className="block w-full text-[13px]"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = "";
                  chooseFile(f);
                }}
              />
              {file && <p className="text-[12px] text-muted">Chosen: {file.name}</p>}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor={`${baseId}-name`} className="block text-[13px] font-medium">
              Name
            </label>
            <input
              id={`${baseId}-name`}
              className="input min-h-9 w-full"
              maxLength={MATERIAL_LABEL_MAX}
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-[12px] text-muted">Each fact you keep shows this name under it.</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={busy || (mode === "paste" ? !pasted.trim() : !file)}
            >
              {busy ? <LoadingState label="Finding facts" className="loading-on-fill" /> : "Find facts"}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <p className="text-[13px] font-medium" aria-live="polite">
            {review.length === 0 ? "No new facts found in that document." : `${review.length} ${plural(review.length)} found`}
          </p>
          {dropped > 0 && <p className="text-[12px] text-muted">Skipped {dropped} that used numbers not in the document.</p>}

          {review.length > 0 && (
            <>
              <ul className="space-y-2">
                {review.map((row, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Keep fact ${i + 1}`}
                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      checked={row.include}
                      disabled={busy}
                      onChange={(e) => editReview(i, { include: e.target.checked })}
                    />
                    <input
                      aria-label={`Fact ${i + 1}`}
                      className="input min-h-9 min-w-0 flex-1 text-[13px]"
                      maxLength={MATERIAL_FACT_MAX}
                      value={row.text}
                      disabled={busy}
                      onChange={(e) => editReview(i, { text: e.target.value })}
                    />
                  </li>
                ))}
              </ul>

              <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-[13px]">
                <label htmlFor={`${baseId}-exp`} className="text-muted">
                  Experience
                </label>
                <select
                  id={`${baseId}-exp`}
                  className="input min-h-9"
                  value={experienceId}
                  disabled={busy}
                  onChange={(e) => setExperienceId(e.target.value)}
                >
                  <option value="">None</option>
                  {experiences.map((exp) => (
                    <option key={exp.id} value={exp.id}>
                      {exp.title}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {review.length > 0 && (
              <button type="button" className="btn btn-sm btn-primary" disabled={busy || keptCount === 0} onClick={() => void keep()}>
                {busy ? <LoadingState label="Saving" className="loading-on-fill" /> : `Keep ${keptCount} ${plural(keptCount)}`}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => {
                setReview(null);
                setError("");
              }}
            >
              Back
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[13px] text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
