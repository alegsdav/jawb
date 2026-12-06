import { describe, expect, it } from "vitest";
import type { Job } from "@/lib/types";
import { inProgress, sortInProgress } from "@/lib/progress";

type P = Pick<Job, "id" | "status" | "submitted_at" | "deadline" | "updated_at">;
const job = (id: string, over: Partial<P> = {}): P => ({
  id, status: "to_apply", submitted_at: null, deadline: null, updated_at: "2026-11-01", ...over,
});

describe("progress", () => {
  it("in progress = still To apply and not submitted", () => {
    const list = [job("a"), job("b", { status: "skipped" }), job("c", { status: "applied" }), job("d", { submitted_at: "2026-11-01" })];
    expect(inProgress(list).map((j) => j.id)).toEqual(["a"]);
  });

  it("sorts by deadline (none last) or recently updated", () => {
    const list = [
      job("none", { updated_at: "2026-11-05" }),
      job("late", { deadline: "2026-12-20", updated_at: "2026-11-01" }),
      job("soon", { deadline: "2026-11-20", updated_at: "2026-11-02" }),
      job("half", { updated_at: "2026-11-03" }),
      job("unknown", { updated_at: "2026-11-04" }),
    ];
    expect(sortInProgress(list, "deadline").map((j) => j.id)).toEqual(["soon", "late", "none", "unknown", "half"]);
    expect(sortInProgress(list, "updated").map((j) => j.id)).toEqual(["none", "unknown", "half", "soon", "late"]);
  });
});
