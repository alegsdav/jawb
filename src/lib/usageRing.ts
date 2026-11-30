import type { UsageBucket, UsageSummary } from "./tutor/api-contract";

/**
 * The sidebar's AI usage ring (spec §1.6): one ring that fills toward whichever bucket is closest to its limit.
 * Pure, so the ring and the tests share one rule. `full` also covers a bucket whose limit is 0 (AI off for the user).
 */

export type RingTone = "ok" | "warn" | "full";

export type RingState = {
  /** 0 to 1: how far the closest bucket is to its limit. 0 when usage isn't available. */
  fraction: number;
  tone: RingTone;
  /** The bucket closest to its limit, or null when usage isn't available. */
  worst: { label: string; used: number; limit: number } | null;
};

/** At or above this share of a bucket used, the ring turns to the warning colour. */
export const RING_WARN_AT = 0.8;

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

/** Share of one bucket used, 0 to 1. A bucket with limit 0 (AI off) is full. */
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

/** The ring's accessible name: "AI usage: tutor messages this hour 12 of 60". */
export function ringLabel(state: RingState): string {
  if (!state.worst) return "AI usage";
  return `AI usage: ${state.worst.label} ${state.worst.used} of ${state.worst.limit}`;
}
