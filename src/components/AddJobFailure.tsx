"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef } from "react";
import { useAddJobFlow } from "@/components/PendingJobProvider";
import type { IntakeBody } from "@/lib/addJob";
import type { AddFailure } from "@/lib/pendingJob";
import { useAddJob } from "@/lib/useAddJob";
import { PlusIcon } from "./icons";

export function AddJobFailure({ failure, body }: { failure: AddFailure; body: IntakeBody }) {
  const router = useRouter();
  const flow = useAddJobFlow();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  const initial =
    failure.kind === "pasteOnly" || failure.kind === "unreadable"
      ? { mode: "paste" as const, link: failure.link ?? "" }
      : failure.kind === "other"
        ? body.url && body.text
          ? { mode: "paste" as const, link: body.url, desc: body.text }
          : { mode: "one" as const, input: body.url ?? body.text ?? "" }
        : undefined;
  const add = useAddJob({ initial });
  const pasting = add.mode === "paste";

  return (
    <section aria-labelledby={headingId} className="mx-auto w-full max-w-md px-4 pt-[18vh] pb-10 space-y-6">
      <div className="space-y-2">
        <h1 id={headingId} ref={heading} tabIndex={-1} className="text-2xl font-semibold text-fg">
          {failure.heading}
        </h1>
        <p className="text-[15px] text-muted">{failure.message}</p>
      </div>

      {failure.kind === "duplicate" && failure.dup && (
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary" onClick={() => router.push(`/jobs/${failure.dup?.id}`)}>
            Open it
          </button>
          <button type="button" className="btn" onClick={() => flow.start(body, true)}>
            Add anyway
          </button>
        </div>
      )}

      <div className="space-y-3">
        {pasting ? (
          <div className="space-y-2">
            <label className="block space-y-1">
              <span className="label">Job link</span>
              <input
                type="url"
                inputMode="url"
                className="input w-full rounded-lg text-[13px]"
                placeholder="https://www.linkedin.com/jobs/view/…"
                value={add.link}
                onChange={(e) => {
                  add.setLink(e.target.value);
                  add.setError("");
                }}
              />
            </label>
            <label className="block space-y-1">
              <span className="label">Paste the job description</span>
              <textarea
                className="input w-full h-40 sm:h-48 resize-none rounded-lg text-[13px]"
                placeholder="Select the whole posting on the job site, copy, and paste it here"
                value={add.desc}
                autoFocus
                onChange={(e) => {
                  add.setDesc(e.target.value);
                  add.setError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add.submit();
                }}
              />
            </label>
          </div>
        ) : (
          <textarea
            rows={3}
            className="input block w-full resize-none rounded-lg text-[13px] leading-5"
            aria-label="Job link or description"
            placeholder="Paste another job link or description"
            value={add.input}
            onChange={(e) => {
              add.setInput(e.target.value);
              add.setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add.submit();
            }}
          />
        )}

        <div className="space-y-1.5">
          <button
            type="button"
            className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-fg text-[13px] font-medium text-surface transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none"
            disabled={pasting ? !add.desc.trim() : !add.input.trim()}
            onClick={add.submit}
          >
            <PlusIcon className="h-4 w-4" />
            Add job
          </button>
          {pasting && (
            <button type="button" className="h-8 w-full cursor-pointer rounded-lg text-[13px] text-muted hover:bg-surface-2 hover:text-fg" onClick={add.reset}>
              Cancel
            </button>
          )}
          <p role={add.error ? "alert" : undefined} className={`min-h-4 text-xs leading-4 ${add.error ? "text-bad" : "text-muted"}`}>
            {add.error || add.hint}
          </p>
        </div>
      </div>
    </section>
  );
}
