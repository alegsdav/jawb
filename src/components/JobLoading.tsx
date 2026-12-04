"use client";

import { useParams } from "next/navigation";
import { EditorSkeleton } from "@/components/EditorSkeleton";
import { useAddJobFlow } from "@/components/PendingJobProvider";

export function JobLoading() {
  const { id } = useParams<{ id: string }>();
  const { pending } = useAddJobFlow();
  return <EditorSkeleton kind="job" orb={pending?.status === "named" && pending.id === id} />;
}
