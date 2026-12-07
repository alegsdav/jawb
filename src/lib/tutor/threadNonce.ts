import "server-only";
import { createHash } from "node:crypto";

export function threadNonce(userId: string, jobId: string | null): string {
  return createHash("sha256").update(`jawb-tutor-nonce:${userId}:${jobId ?? "master"}`).digest("hex").slice(0, 20);
}
