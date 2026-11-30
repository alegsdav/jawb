import { describe, expect, it } from "vitest";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { bulletEntryMap, examplesTarget, fillTargetFromFocus, nextHeldSelection, pickSendFocus } from "@/lib/tutor/targets";
import { chipRequest, CHIP_LABELS } from "@/lib/tutor/chips";
import { CHIP_IDS, type ChipId } from "@/lib/tutor/api-contract";
import { CHIP_INTENTS } from "@/lib/tutor/prompt";
import { parseTutorText, inlineSpans } from "@/lib/tutor/richText";

const BULLET = "bulletl2"; // in entlumen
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

describe("nextHeldSelection (B1, B2): the selection survives a press on the tutor", () => {
  it("a press outside the pane drops the hold, so the document's selection is used again", () => {
    expect(nextHeldSelection({ sel: { bullet_id: BULLET } }, false, null)).toBeNull();
  });

  it("a press inside the pane holds the live selection", () => {
    expect(nextHeldSelection(null, true, { bullet_id: BULLET })).toEqual({ sel: { bullet_id: BULLET } });
  });

  it("a press inside the pane after the document cleared its selection keeps the one held before", () => {
    // The chip press: the document clears its selection on pointerdown, so the live value is already null here.
    expect(nextHeldSelection({ sel: { bullet_id: BULLET } }, true, null)).toEqual({ sel: { bullet_id: BULLET } });
  });

  it("with nothing held and nothing selected, the hold is empty (not missing)", () => {
    expect(nextHeldSelection(null, true, null)).toEqual({ sel: null });
  });

  it("a newer live selection replaces the held one", () => {
    expect(nextHeldSelection({ sel: { bullet_id: BULLET } }, true, { entry_id: ENTRY })).toEqual({ sel: { entry_id: ENTRY } });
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
