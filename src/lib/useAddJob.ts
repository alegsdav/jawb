"use client";

import { useEffect, useState } from "react";
import { useAddJobFlow } from "@/components/PendingJobProvider";
import { addHint, classifyOneBox, isLinkInput, pasteBody, type IntakeBody } from "@/lib/addJob";
import { browserStorage, clearDraft, isEmptyDraft, readDraft, writeDraft } from "@/lib/addJobDraft";

type Initial = { mode?: "one" | "paste"; input?: string; link?: string; desc?: string };

type Options = {
  draftKey?: string;
  initial?: Initial;
  onSent?: () => void;
};

export function useAddJob({ draftKey, initial, onSent }: Options = {}) {
  const flow = useAddJobFlow();
  const [mode, setMode] = useState<"one" | "paste">(initial?.mode ?? "one");
  const [input, setInput] = useState(initial?.input ?? "");
  const [link, setLink] = useState(initial?.link ?? "");
  const [desc, setDesc] = useState(initial?.desc ?? "");
  // False until the stored draft has been read (in an effect, after hydration): nothing is saved before that, so the
  // empty first render can't overwrite the draft.
  const [restored, setRestored] = useState(!draftKey);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!draftKey) return;
    const d = readDraft(draftKey, browserStorage());
    if (d) {
      setMode("one");
      if (d.mode !== "paste") setInput(d.input);
      else if (d.desc.trim()) {
        setInput(d.desc);
        setLink(d.link);
      } else setInput(d.link);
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

  function reset() {
    setMode("one");
    setInput(link);
    setLink("");
    setDesc("");
    setError("");
  }

  function go(body: IntakeBody) {
    flow.start(body);
    setMode("one");
    setInput("");
    setLink("");
    setDesc("");
    setError("");
    if (draftKey) clearDraft(draftKey, browserStorage());
    onSent?.();
  }

  function submit() {
    if (mode === "paste") {
      const p = pasteBody(link, desc);
      if (!p.ok) return setError(p.message);
      return go(p.body);
    }
    const c = classifyOneBox(input);
    switch (c.kind) {
      case "empty":
        return;
      case "error":
        return setError(c.message);
      case "site":
      case "url":
        return go({ url: c.url });
      case "text":
        return go(link.trim() ? { url: link.trim(), text: c.text } : { text: c.text });
    }
  }

  return {
    mode,
    input, setInput,
    link, setLink,
    desc, setDesc,
    error, setError,
    hint: addHint(mode, input, link),
    isUrl: isLinkInput(input),
    submit,
    reset,
  };
}
