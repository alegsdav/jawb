import type { UsageBucket, UsageSummary } from "./tutor/api-contract";

export type RingTone = "ok" | "warn" | "full";

export type RingState = {
  fraction: number;
  tone: RingTone;
  worst: { label: string; used: number; limit: number } | null;
};

const RING_WARN_AT = 0.8;

/** The buckets the ring looks at, in tie-break order. The tutor buckets are missing before migration 0013. */
export function ringBuckets(usage: UsageSummary | null | undefined): { label: string; bucket: UsageBucket }[] {
  if (!usage || !usage.available) return [];
  const out = [
    { label: "analyses today", bucket: usage.heavy },
    { label: "quick actions this hour", bucket: usage.light },
  ];
  if (usage.tutor) {
    out.push({ label: "tutor messages this hour", bucket: usage.tutor.hour });
    out.push({ label: "tutor messages today", bucket: usage.tutor.day });
  }
  return out;
}

export function bucketFraction(b: UsageBucket): number {
  if (!(b.limit > 0)) return 1;
  const f = b.used / b.limit;
  if (!Number.isFinite(f)) return 0;
  return Math.min(1, Math.max(0, f));
}

export function ringState(usage: UsageSummary | null | undefined): RingState {
  let worst: { label: string; bucket: UsageBucket; fraction: number } | null = null;
  for (const { label, bucket } of ringBuckets(usage)) {
    const fraction = bucketFraction(bucket);
    if (!worst || fraction > worst.fraction) worst = { label, bucket, fraction };
  }
  if (!worst) return { fraction: 0, tone: "ok", worst: null };
  const tone: RingTone = worst.fraction >= 1 ? "full" : worst.fraction >= RING_WARN_AT ? "warn" : "ok";
  return {
    fraction: worst.fraction,
    tone,
    worst: { label: worst.label, used: worst.bucket.used, limit: worst.bucket.limit },
  };
}

export function ringLabel(state: RingState): string {
  if (!state.worst) return "AI usage";
  return `AI usage: ${state.worst.label} ${state.worst.used} of ${state.worst.limit}`;
}
