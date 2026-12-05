"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { postApi } from "@/lib/api";
import type { IntakeBody } from "@/lib/addJob";
import { settle, type IntakeOk, type PendingJob } from "@/lib/pendingJob";
import { aliasOrbClock, clearOrbClock, startOrbClock } from "@/lib/orbFill";

const NEW_JOB_PATH = "/jobs/new";
const NAMED_HOLD_MS = 10000;

type AddJobFlow = {
  pending: PendingJob | null;
  start: (body: IntakeBody, force?: boolean) => void;
};

const AddJobFlowContext = createContext<AddJobFlow | null>(null);

export function PendingJobProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState<PendingJob | null>(null);
  const latestKey = useRef<string | null>(null);
  const seq = useRef(0);
  const pathRef = useRef(pathname);

  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  const start = useCallback(
    (body: IntakeBody, force = false) => {
      seq.current += 1;
      const key = `${Date.now()}-${seq.current}`;
      latestKey.current = key;
      startOrbClock(key);
      setPending({ key, body, status: "adding" });
      if (pathRef.current !== NEW_JOB_PATH) {
        pathRef.current = NEW_JOB_PATH;
        router.push(NEW_JOB_PATH);
      }
      postApi<IntakeOk>("/api/intake", force ? { ...body, force: true } : body).then((r) => {
        setPending((cur) => settle(cur, key, r));
        if (!r.data?.id) {
          clearOrbClock(key);
          return;
        }
        aliasOrbClock(key, r.data.id);
        window.dispatchEvent(new CustomEvent("jawb:job-added", { detail: { id: r.data.id } }));
        if (latestKey.current === key && pathRef.current === NEW_JOB_PATH) router.replace(`/jobs/${r.data.id}`);
      });
    },
    [router],
  );

  useEffect(() => {
    if (!pending || pathRef.current === NEW_JOB_PATH) return;
    if (pending.status === "failed") {
      setPending(null);
      return;
    }
    if (pending.status === "named") {
      const key = pending.key;
      const t = setTimeout(() => setPending((cur) => (cur?.key === key ? null : cur)), NAMED_HOLD_MS);
      return () => clearTimeout(t);
    }
  }, [pathname, pending]);

  const value = useMemo(() => ({ pending, start }), [pending, start]);

  return <AddJobFlowContext.Provider value={value}>{children}</AddJobFlowContext.Provider>;
}

export function useAddJobFlow(): AddJobFlow {
  const flow = useContext(AddJobFlowContext);
  if (!flow) throw new Error("useAddJobFlow must be used inside PendingJobProvider");
  return flow;
}
