"use client";

import { useParams } from "next/navigation";
import { EditorSkeleton } from "@/components/EditorSkeleton";
import { useAddJobFlow } from "@/components/PendingJobProvider";
import { orbClockStart } from "@/lib/orbFill";

export function JobLoading() {
  const { id } = useParams<{ id: string }>();
  const { pending } = useAddJobFlow();
  return <EditorSkeleton kind="job" orb={pending?.status === "named" && pending.id === id} orbStartedAt={orbClockStart(id)} />;
}
