"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AddJobFailure } from "@/components/AddJobFailure";
import { EditorSkeleton } from "@/components/EditorSkeleton";
import { useAddJobFlow } from "@/components/PendingJobProvider";
import { orbClockStart } from "@/lib/orbFill";

export default function NewJobPage() {
  const router = useRouter();
  const { pending } = useAddJobFlow();

  useEffect(() => {
    if (!pending) router.replace("/");
  }, [pending, router]);

  if (pending?.status === "failed") {
    return <AddJobFailure key={pending.key} failure={pending.failure} body={pending.body} />;
  }
  return (
    <EditorSkeleton
      kind="job"
      orb={pending?.status === "adding" || pending?.status === "named"}
      orbStartedAt={orbClockStart(pending?.key)}
    />
  );
}
