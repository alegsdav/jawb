import { describe, expect, it } from "vitest";
import { TUTOR_RULES } from "@/lib/tutor/prompt";
import { parseTutorText, stripTagTokens } from "@/lib/tutor/richText";
import { savedReplyText } from "@/lib/tutor/runtime";

const plain = (text: string) =>
  parseTutorText(text).map((b) => (b.kind === "p" ? b.lines.map((l) => l.map((s) => s.text).join("")) : b.items.map((i) => i.map((s) => s.text).join(""))));

describe("stripTagTokens: well-formed tag tokens only", () => {
  it("removes opening and closing tags with lowercase names, underscores and dashes", () => {
    expect(stripTagTokens("Which role?</question>")).toBe("Which role?");
    expect(stripTagTokens("<question>Which role?</question>")).toBe("Which role?");
    expect(stripTagTokens("<memory_data>x</memory_data>")).toBe("x");
    expect(stripTagTokens("<my-tag>x</my-tag>")).toBe("x");
  });

  it("matches tags case-insensitively", () => {
    expect(stripTagTokens("<Question>Hi</QUESTION>")).toBe("Hi");
  });

  it("leaves comparisons, arrows and numbers alone", () => {
    expect(stripTagTokens("a < b")).toBe("a < b");
    expect(stripTagTokens("a <b and c> d")).toBe("a <b and c> d");
    expect(stripTagTokens("Reach <3 users")).toBe("Reach <3 users");
    expect(stripTagTokens("cut <5% of latency")).toBe("cut <5% of latency");
    expect(stripTagTokens("x <= 3 and y >= 2")).toBe("x <= 3 and y >= 2");
  });
});

describe("parseTutorText strips tag tokens before it parses", () => {
  it("removes a closing question tag at the end of a paragraph", () => {
    expect(plain("Your Lumen bullet is strong.\n\nWhich metric do you track?</question>")).toEqual([
      ["Your Lumen bullet is strong."],
      ["Which metric do you track?"],
    ]);
  });

  it("removes a wrapped question with its opening tag", () => {
    expect(plain("<question>Would you like to tighten the summary?</question>")).toEqual([["Would you like to tighten the summary?"]]);
  });

  it("keeps a < b and <3 in the text", () => {
    expect(plain("Latency: a < b, and <3 is the goal.")).toEqual([["Latency: a < b, and <3 is the goal."]]);
  });

  it("strips tags inside list items too", () => {
    expect(plain("Three fixes:\n- <b>Add numbers</b>\n- Cut the summary")).toEqual([["Three fixes:"], ["Add numbers", "Cut the summary"]]);
  });
});

describe("savedReplyText: what is persisted to tutor_messages", () => {
  it("strips tag tokens from the joined reply", () => {
    expect(savedReplyText(["Good start.", "Which role?</question>"])).toBe("Good start.\n\nWhich role?");
  });

  it("drops a repeated step and keeps the rest, the same as before", () => {
    expect(savedReplyText(["Same line.", "Same line.", "<question>Next?</question>"])).toBe("Same line.\n\nNext?");
  });

  it("keeps comparisons unchanged", () => {
    expect(savedReplyText(["Keep a < b in mind."])).toBe("Keep a < b in mind.");
  });

  it("caps the saved text at 20000 characters", () => {
    expect(savedReplyText(["x".repeat(25000)])).toHaveLength(20000);
  });
});

describe("TUTOR_RULES: no tags in replies", () => {
  it("tells the model never to write XML or HTML-like tags", () => {
    expect(TUTOR_RULES).toMatch(/Never write XML or HTML-like tags/);
    expect(TUTOR_RULES).toMatch(/<question>/);
  });
});
