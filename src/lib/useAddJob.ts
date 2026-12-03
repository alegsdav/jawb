"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { postApi } from "@/lib/api";
import { findDuplicateJob } from "@/lib/status";
import {
  addHint, classifyOneBox, isLinkInput, pasteBody, type ExistingJob, type IntakeBody, type PasteReason,
} from "@/lib/addJob";
import { browserStorage, clearDraft, isEmptyDraft, readDraft, writeDraft } from "@/lib/addJobDraft";

export type AddJobDup = { id: string; created_at: string; body: IntakeBody; fromUrl: string | null };

type Options = {
  existing?: readonly ExistingJob[];
  onAdded?: (id: string) => void;
  draftKey?: string;
};

export function useAddJob({ existing = [], onAdded, draftKey }: Options = {}) {
  const router = useRouter();
  const [mode, setMode] = useState<"one" | "paste">("one");
  const [input, setInput] = useState("");
  const [link, setLink] = useState("");
  const [desc, setDesc] = useState("");
  // False until the stored draft has been read (in an effect, after hydration): nothing is saved before that, so the
  // empty first render can't overwrite the draft.
  const [restored, setRestored] = useState(!draftKey);

  useEffect(() => {
    if (!draftKey) return;
    const d = readDraft(draftKey, browserStorage());
    if (d) {
      setMode(d.mode);
      setInput(d.input);
      setLink(d.link);
      setDesc(d.desc);
    }
    setRestored(true);
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || !restored) return;
    const d = { mode, input, link, desc };
    const storage = browserStorage();
    if (isEmptyDraft(d)) clearDraft(draftKey, storage);
    else writeDraft(draftKey, d, storage);
  }, [draftKey, restored, mode, input, link, desc]);
  const [reason, setReason] = useState<PasteReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dup, setDup] = useState<AddJobDup | null>(null);
  const [closedMsg, setClosedMsg] = useState<string | null>(null);

  function toPaste(url: string, why: PasteReason) {
    setError("");
    setMode("paste");
    setLink(url);
    setDesc("");
    setReason(why);
  }

  function reset() {
    setMode("one");
    setInput(link);
    setLink("");
    setDesc("");
    setReason(null);
    setError("");
    setDup(null);
  }

  const clear = useCallback(() => {
    setClosedMsg(null);
    setMode("one");
    setInput("");
    setLink("");
    setDesc("");
    setReason(null);
    setError("");
    setDup(null);
    setBusy(false);
  }, []);

  async function send(body: IntakeBody, fromUrl: string | null, force = false): Promise<void> {
    setError("");
    setDup(null);
    if (!force && body.url) {
      const same = findDuplicateJob(existing, { url: body.url });
      if (same) return setDup({ id: same.id, created_at: same.created_at, body, fromUrl });
    }
    setBusy(true);
    const r = await postApi<{ id: string }>("/api/intake", force ? { ...body, force: true } : body);
    if (r.data?.id) {
      if (draftKey) clearDraft(draftKey, browserStorage());
      router.push(`/jobs/${r.data.id}`);
      onAdded?.(r.data.id);
      return;
    }
    setBusy(false);
    if (r.closed) {
      setClosedMsg(r.error ?? "This link doesn't lead to an open job posting.");
      return;
    }
    if (r.duplicate) {
      setDup({ ...r.duplicate, body, fromUrl });
    } else if (r.pasteOnly) {
      toPaste(fromUrl ?? link, { site: r.pasteOnly });
    } else if (fromUrl && mode === "one") {
      toPaste(fromUrl, { failed: r.error ?? "Couldn't read that page. Paste the job description and keep the link." });
    } else {
      setError(r.error ?? "Something went wrong.");
    }
  }

  function submit() {
    if (busy) return;
    if (mode === "paste") {
      const p = pasteBody(link, desc);
      if (!p.ok) return setError(p.message);
      return send(p.body, null);
    }
    const c = classifyOneBox(input);
    switch (c.kind) {
      case "empty":
        return;
      case "site":
        return toPaste(c.url, { site: c.site });
      case "url":
        return send({ url: c.url }, c.url);
      case "error":
        return setError(c.message);
      case "text":
        return send({ text: c.text }, null);
    }
  }

  return {
    mode,
    input, setInput,
    link, setLink,
    desc, setDesc,
    reason,
    busy,
    error, setError,
    dup, setDup,
    closedMsg, setClosedMsg,
    hint: addHint(mode, input, link),
    isUrl: isLinkInput(input),
    submit,
    send,
    reset,
    clear,
  };
}
