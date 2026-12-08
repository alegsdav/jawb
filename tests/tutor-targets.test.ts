import { describe, expect, it } from "vitest";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import {
  afterSend,
  bulletEntryMap,
  examplesTarget,
  focusLabel,
  focusPillText,
  focusReduce,
  fillTargetFromFocus,
  NO_FOCUS,
  pickSendFocus,
} from "@/lib/tutor/targets";
import { chipRequest, CHIP_LABELS } from "@/lib/tutor/chips";
import { CHIP_IDS, type ChipId } from "@/lib/tutor/api-contract";
import { CHIP_INTENTS } from "@/lib/tutor/prompt";
import { parseTutorText, inlineSpans } from "@/lib/tutor/richText";

const BULLET = "bulletl2";
const ENTRY = "entlumen";

describe("pickSendFocus (B1): what a send carries", () => {
  it("uses the selection when the caller gives no focus", () => {
    expect(pickSendFocus(undefined, { bullet_id: BULLET })).toEqual({ bullet_id: BULLET });
    expect(pickSendFocus(null, { entry_id: ENTRY })).toEqual({ entry_id: ENTRY });
  });

  it("an explicit focus wins over the selection", () => {
    expect(pickSendFocus({ entry_id: ENTRY }, { bullet_id: BULLET })).toEqual({ entry_id: ENTRY });
  });

  it("is null when there is neither a focus nor a selection", () => {
    expect(pickSendFocus(null, null)).toBeNull();
    expect(pickSendFocus({}, {})).toBeNull();
  });

  it("returns a copy, so the caller's object is not shared", () => {
    const sel = { bullet_id: BULLET };
    const out = pickSendFocus(null, sel);
    expect(out).not.toBe(sel);
  });
});

describe("focus state (attached bullet): only the student attaches, and only × / Escape / empty canvas clear", () => {
  const OTHER = "bulletl1";

  it("a click on a bullet attaches it and marks it", () => {
    const s = focusReduce(NO_FOCUS, { kind: "attach", target: { entry_id: ENTRY, bullet_id: BULLET } });
    expect(s).toEqual({ attached: { entry_id: ENTRY, bullet_id: BULLET }, marker: BULLET });
  });

  it("a click on an entry does nothing: no box, and a bullet already attached stays", () => {
    expect(focusReduce(NO_FOCUS, { kind: "attach", target: { entry_id: ENTRY } })).toBe(NO_FOCUS);
    const attached = { attached: { bullet_id: BULLET }, marker: BULLET };
    expect(focusReduce(attached, { kind: "attach", target: { entry_id: ENTRY } })).toBe(attached);
  });

  it("a click on another bullet moves the attachment", () => {
    const s = focusReduce({ attached: { bullet_id: BULLET }, marker: BULLET }, { kind: "attach", target: { bullet_id: OTHER } });
    expect(s).toEqual({ attached: { bullet_id: OTHER }, marker: OTHER });
  });

  it("a target that names nothing attaches nothing", () => {
    const before = { attached: { bullet_id: BULLET }, marker: BULLET };
    expect(focusReduce(before, { kind: "attach", target: {} })).toBe(before);
  });

  it("the pill's × clears the attachment and the marker", () => {
    expect(focusReduce({ attached: { bullet_id: BULLET }, marker: BULLET }, { kind: "clear" })).toEqual(NO_FOCUS);
  });

  it("the empty-canvas click and Escape use the same clear", () => {
    const attached = { attached: { entry_id: ENTRY }, marker: ENTRY };
    expect(focusReduce(attached, { kind: "clear" })).toEqual(NO_FOCUS);
  });

  it("a tutor marker moves the box but never attaches the focus", () => {
    const s = focusReduce(NO_FOCUS, { kind: "mark", target: { bullet_id: BULLET } });
    expect(s).toEqual({ attached: null, marker: BULLET });
  });

  it("a tutor mark on an entry draws no box there: the box goes back to the attached bullet, or away", () => {
    const attached = { attached: { bullet_id: BULLET }, marker: OTHER };
    expect(focusReduce(attached, { kind: "mark", target: { entry_id: ENTRY } })).toEqual({ attached: { bullet_id: BULLET }, marker: BULLET });
    const markedOnly = { attached: null, marker: OTHER };
    expect(focusReduce(markedOnly, { kind: "mark", target: { entry_id: ENTRY } })).toEqual({ attached: null, marker: null });
  });

  it("a tutor marker leaves an existing attachment as it is", () => {
    const s = focusReduce({ attached: { bullet_id: BULLET }, marker: BULLET }, { kind: "mark", target: { bullet_id: OTHER } });
    expect(s).toEqual({ attached: { bullet_id: BULLET }, marker: OTHER });
  });

  it("a marker timer clears the box only while it still marks that paragraph", () => {
    expect(focusReduce({ attached: { bullet_id: BULLET }, marker: BULLET }, { kind: "unmark", id: BULLET })).toEqual({ attached: { bullet_id: BULLET }, marker: null });
    const moved = { attached: { bullet_id: BULLET }, marker: OTHER };
    expect(focusReduce(moved, { kind: "unmark", id: BULLET })).toBe(moved);
  });

  it("a send that names no target keeps the attachment", () => {
    const s = { attached: { bullet_id: BULLET }, marker: BULLET };
    expect(afterSend(s, null)).toBe(s);
    expect(afterSend(s, undefined)).toBe(s);
  });

  it("a send that names a bullet attaches it, so follow-ups stay on it", () => {
    expect(afterSend(NO_FOCUS, { entry_id: ENTRY, bullet_id: BULLET })).toEqual({ attached: { entry_id: ENTRY, bullet_id: BULLET }, marker: BULLET });
  });

  it("a send that names only an entry leaves the focus as it is", () => {
    expect(afterSend(NO_FOCUS, { entry_id: ENTRY })).toBe(NO_FOCUS);
    const s = { attached: { bullet_id: BULLET }, marker: BULLET };
    expect(afterSend(s, { entry_id: ENTRY })).toBe(s);
  });

  it("after the × a send carries no focus (pickSendFocus with nothing attached)", () => {
    const cleared = focusReduce({ attached: { bullet_id: BULLET }, marker: BULLET }, { kind: "clear" });
    expect(pickSendFocus(null, cleared.attached)).toBeNull();
  });
});

describe("focus label (the pill's snippet)", () => {
  it("collapses whitespace and keeps a short text whole", () => {
    expect(focusLabel("  Led   the\nteam ")).toBe("Led the team");
  });

  it("cuts a long text to 40 characters with an ellipsis", () => {
    const out = focusLabel("a".repeat(30) + " " + "b".repeat(30));
    expect(out).toBe("a".repeat(30) + " " + "b".repeat(9) + "…");
    expect([...out.replace("…", "")].length).toBe(40);
  });

  it("is empty when there is no text", () => {
    expect(focusLabel(null)).toBe("");
    expect(focusLabel("   ")).toBe("");
  });

  it("the pill names the bullet or entry, or falls back to the plain name", () => {
    expect(focusPillText({ bullet_id: BULLET }, "Ran the spring fair")).toBe("About: “Ran the spring fair”");
    expect(focusPillText({ bullet_id: BULLET }, null)).toBe("About: this bullet");
    expect(focusPillText({ entry_id: ENTRY }, null)).toBe("About: this entry");
  });
});

describe("examplesTarget (B3): where examples apply", () => {
  it("uses the example's own target first", () => {
    expect(examplesTarget({ for_entry_id: ENTRY }, { bullet_id: BULLET })).toEqual({ bullet_id: undefined, entry_id: ENTRY });
    expect(examplesTarget({ for_bullet_id: BULLET }, null)).toEqual({ bullet_id: BULLET, entry_id: undefined });
  });

  it("falls back to the selection when the example names nothing", () => {
    expect(examplesTarget({}, { entry_id: ENTRY })).toEqual({ entry_id: ENTRY });
  });

  it("is null when neither names a bullet or entry (the card asks the student to pick one)", () => {
    expect(examplesTarget({}, null)).toBeNull();
    expect(examplesTarget({}, { })).toBeNull();
  });
});

describe("fillTargetFromFocus (B3): a call with no target takes the turn's focus", () => {
  const entryOf = bulletEntryMap(FIXTURE_MASTER);

  it("maps each bullet to its entry, from the master", () => {
    expect(entryOf.get(BULLET)).toBe(ENTRY);
  });

  it("a propose_edit with a bullet focus rewrites that bullet", () => {
    const out = fillTargetFromFocus("propose_edit", { after: "x", why: "y", sources: [] }, { bullet_id: BULLET }, entryOf);
    expect(out).toMatchObject({ bullet_id: BULLET });
    expect(out).not.toHaveProperty("entry_id");
  });

  it("a propose_edit with an entry focus is a new bullet under that entry", () => {
    const out = fillTargetFromFocus("propose_edit", { after: "x", why: "y", sources: [] }, { entry_id: ENTRY }, entryOf);
    expect(out).toMatchObject({ entry_id: ENTRY });
    expect(out).not.toHaveProperty("bullet_id");
  });

  it("a show_examples with a bullet focus names the bullet and its entry", () => {
    const out = fillTargetFromFocus("show_examples", { topic: "t", bullets: ["a", "b"] }, { bullet_id: BULLET }, entryOf);
    expect(out).toMatchObject({ for_bullet_id: BULLET, for_entry_id: ENTRY });
  });

  it("a show_examples with an entry focus names the entry", () => {
    const out = fillTargetFromFocus("show_examples", { topic: "t", bullets: ["a", "b"] }, { entry_id: ENTRY }, entryOf);
    expect(out).toMatchObject({ for_entry_id: ENTRY });
  });

  it("never overrides a target the model named", () => {
    const input = { topic: "t", bullets: ["a", "b"], for_entry_id: "other0001" };
    expect(fillTargetFromFocus("show_examples", input, { bullet_id: BULLET }, entryOf)).toBe(input);
    const edit = { after: "x", why: "y", sources: [], entry_id: "other0001" };
    expect(fillTargetFromFocus("propose_edit", edit, { bullet_id: BULLET }, entryOf)).toBe(edit);
  });

  it("leaves other actions, and calls with no focus, untouched", () => {
    const input = { topic: "t", bullets: ["a", "b"] };
    expect(fillTargetFromFocus("show_examples", input, null, entryOf)).toBe(input);
    expect(fillTargetFromFocus("ask_question", input, { bullet_id: BULLET }, entryOf)).toBe(input);
  });
});

describe("chipRequest (B2): every chip maps to a send", () => {
  it.each(CHIP_IDS.map((id) => [id]))("%s sends its label as the text, with its id as chip", (id: ChipId) => {
    const req = chipRequest(id, null);
    expect(req.text).toBe(CHIP_LABELS[id]);
    expect(req.text.length).toBeGreaterThan(0);
    expect(req.chip).toBe(id);
    expect(req).not.toHaveProperty("focus");
  });

  it.each(CHIP_IDS.map((id) => [id]))("%s carries the selection as focus when there is one", (id: ChipId) => {
    expect(chipRequest(id, { bullet_id: BULLET })).toEqual({ text: CHIP_LABELS[id], chip: id, focus: { bullet_id: BULLET } });
  });

  it("every chip has a label and an intent for the model", () => {
    for (const id of CHIP_IDS) {
      expect(CHIP_LABELS[id]).toBeTruthy();
      expect(CHIP_INTENTS[id]).toBeTruthy();
    }
  });

  it("hit_harder, the chip that failed in production, sends a request with its id", () => {
    expect(chipRequest("hit_harder", { bullet_id: BULLET })).toEqual({
      text: "Make this bullet hit harder",
      chip: "hit_harder",
      focus: { bullet_id: BULLET },
    });
  });
});

describe("parseTutorText (B7): the safe subset", () => {
  it("keeps plain text as one paragraph", () => {
    expect(parseTutorText("Good start.")).toEqual([{ kind: "p", lines: [[{ text: "Good start.", bold: false }]] }]);
  });

  it("turns **bold** into bold spans, and leaves stray asterisks as text", () => {
    expect(inlineSpans("Lead with **the result**, not a 5** count")).toEqual([
      { text: "Lead with ", bold: false },
      { text: "the result", bold: true },
      { text: ", not a 5** count", bold: false },
    ]);
  });

  it("keeps line breaks inside a paragraph", () => {
    const [block] = parseTutorText("First line\nSecond line");
    expect(block).toEqual({
      kind: "p",
      lines: [[{ text: "First line", bold: false }], [{ text: "Second line", bold: false }]],
    });
  });

  it("makes a run of '- ' lines one list", () => {
    const blocks = parseTutorText("Three fixes:\n- Add **numbers**\n- Cut the summary\n\nThen stop.");
    expect(blocks.map((b) => b.kind)).toEqual(["p", "ul", "p"]);
    const list = blocks[1];
    expect(list.kind === "ul" && list.items).toEqual([
      [{ text: "Add ", bold: false }, { text: "numbers", bold: true }],
      [{ text: "Cut the summary", bold: false }],
    ]);
  });

  it("never produces markup: HTML in the text stays plain text", () => {
    const blocks = parseTutorText('<img src=x onerror="alert(1)"> **<b>x</b>**');
    const flat = JSON.stringify(blocks);
    expect(flat).toContain("<img src=x");
    expect(blocks[0].kind).toBe("p");
  });
});
