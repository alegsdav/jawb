"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useAddJob } from "@/lib/useAddJob";
import { PlusIcon } from "./icons";

export function AddJobForm() {
  const {
    input, setInput, error, setError, hint, submit,
  } = useAddJob({ draftKey: "jawb:addjob:dashboard" });
  const [dragging, setDragging] = useState(false);

  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [input]);

  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      if (!/^text\//.test(file.type) && !/\.(txt|md)$/i.test(file.name)) {
        setError("Drop a link or text; for a PDF, open it and paste the text.");
        return;
      }
      setInput(await file.text());
      return;
    }
    const dropped = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain")).trim();
    if (dropped) setInput(dropped);
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={`rounded-xl bg-surface p-4 space-y-3 border text-[13px] ${dragging ? "border-fg/40" : "border-border"}`}
    >
      <h2 className="text-[15px] font-semibold">Jobs</h2>

      <textarea
        ref={box}
        rows={1}
        className="input block w-full resize-none overflow-y-auto rounded-lg text-[13px] leading-5 max-h-24 sm:max-h-28"
        aria-label="Job link or description"
        placeholder="Job link or description"
        value={input}
        onChange={(e) => {
          setInput(e.target.value);
          setError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
        }}
      />

      <div className="space-y-1.5">
        <button
          type="button"
          className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-fg text-[13px] font-medium text-surface transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none"
          disabled={!input.trim()}
          onClick={submit}
        >
          <PlusIcon className="h-4 w-4" />
          Add job
        </button>
        <p role={error ? "alert" : undefined} className={`min-h-4 text-xs leading-4 ${error ? "text-bad" : "text-muted"}`}>
          {error || hint}
        </p>
      </div>

      <JobMatchesPreview />
    </div>
  );
}

const PREVIEW_ROWS = [
  { title: "w-3/4", sub: "w-1/2" },
  { title: "w-2/3", sub: "w-2/5" },
  { title: "w-4/5", sub: "w-1/3" },
  { title: "w-3/5", sub: "w-1/2" },
  { title: "w-2/3", sub: "w-2/5" },
];

function JobMatchesPreview() {
  return (
    <section aria-labelledby="job-matches-heading" className="space-y-2.5 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="job-matches-heading" className="text-[13px] font-medium">Matches for you</h3>
        <span className="rounded-full bg-fg/[0.06] px-2 py-0.5 text-[11px] text-muted">Coming soon</span>
      </div>
      <ul aria-hidden className="space-y-2">
        {PREVIEW_ROWS.map((r, i) => (
          <li key={i} className={`items-center gap-3 rounded-lg border border-border p-2.5 ${i < 2 ? "flex" : "hidden lg:flex"}`}>
            <span className="h-8 w-8 shrink-0 rounded-md bg-fg/[0.06]" />
            <span className="min-w-0 flex-1 space-y-1.5">
              <span className={`block h-2.5 rounded-full bg-fg/[0.09] ${r.title}`} />
              <span className={`block h-2 rounded-full bg-fg/[0.05] ${r.sub}`} />
            </span>
            <span className="h-5 w-10 shrink-0 rounded-full bg-fg/[0.05]" />
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">Internships that fit your resume will show up here.</p>
    </section>
  );
}
