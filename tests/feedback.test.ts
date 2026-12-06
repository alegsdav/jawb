import { describe, expect, it } from "vitest";
import { normalizeAnalysis } from "@/lib/analysis";

describe("normalizeAnalysis (round 2 fields)", () => {
  it("keeps original on bullets and bullet_id/placeholder on questions", () => {
    const a = normalizeAnalysis({
      bullets: [{ bullet_id: "b1", rating: "weak", note: "", rewrite: "x", original: "Did stuff" }],
      questions: [
        { id: "q1", question: "How many users?", why: "", bullet_id: "[b:b1]", placeholder: "[N users]" },
        { id: "q2", question: "Other?", why: "", bullet_id: "b1" },
        { id: "q3", question: "Hours?", why: "", bullet_id: "b2", placeholder: "X hrs" },
      ],
    });
    expect(a.bullets[0].original).toBe("Did stuff");
    expect(a.questions[0]).toMatchObject({ bullet_id: "b1", placeholder: "[N users]" });
    expect(a.questions[1]).not.toHaveProperty("bullet_id");
    expect(a.questions[2].placeholder).toBe("[X hrs]");
  });

  it("does not invent original for old analyses", () => {
    const a = normalizeAnalysis({ bullets: [{ bullet_id: "b1", rating: "ok", note: "", rewrite: "" }] });
    expect(a.bullets[0]).not.toHaveProperty("original");
  });
});
