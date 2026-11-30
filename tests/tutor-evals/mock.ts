/**
 * A scripted language model for the deterministic suite. Each reply is what the model "says" on one turn: optional
 * text and optional tool calls. Works for generateText (doGenerate) and streamText (doStream).
 */
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

export type ScriptedCall = { name: string; input: unknown };

/** The actions whose card is the reply: the runtime ends the turn after one (src/lib/tutor/runtime.ts DISPLAY_ONLY_TOOLS). */
const DISPLAY_ONLY = ["propose_edit", "show_examples", "ask_question"];
export type ScriptedReply = { text?: string; calls?: ScriptedCall[] };

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

export type ScriptedOptions = {
  /**
   * The real runtime takes a second model step after a step that called tools, to write its reply. With this set, the
   * step after a scripted reply that called tools is an empty step (no text, no calls), counted in `served.followUps`,
   * and the next scripted reply is the next student turn. Without it, an unexpected call throws, so a test that makes
   * more calls than it scripted fails loudly.
   */
  followUp?: boolean;
};

export type ScriptedModel = MockLanguageModelV4 & { served: { replies: number; followUps: number } };

/** A model that plays `replies` in order, one per student turn (see ScriptedOptions for the steps after a tool call). */
export function scriptedModel(replies: ScriptedReply[], opts: ScriptedOptions = {}): ScriptedModel {
  let turn = 0;
  let afterCalls = false;
  const served = { replies: 0, followUps: 0 };
  const take = (): { reply: ScriptedReply; n: number } => {
    const n = turn + served.followUps;
    if (afterCalls && opts.followUp) {
      afterCalls = false;
      served.followUps++;
      return { reply: {}, n };
    }
    if (turn >= replies.length) throw new Error(`scriptedModel: no reply left (${replies.length} scripted)`);
    const reply = replies[turn++];
    served.replies++;
    // The runtime stops after a display-only call (a card is the reply), so only a step with calls and no display-only
    // call gets a follow-up step.
    afterCalls = Boolean(reply.calls?.length) && !reply.calls?.some((c) => DISPLAY_ONLY.includes(c.name));
    return { reply, n };
  };
  const toolCallId = (n: number, k: number) => `call-${n}-${k}`;
  const finishReason = (r: ScriptedReply) => ({
    unified: (r.calls?.length ? "tool-calls" : "stop") as "tool-calls" | "stop",
    raw: undefined,
  });

  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const { reply, n } = take();
      return {
        content: [
          ...(reply.text ? [{ type: "text" as const, text: reply.text }] : []),
          ...(reply.calls ?? []).map((c, k) => ({
            type: "tool-call" as const,
            toolCallId: toolCallId(n, k),
            toolName: c.name,
            input: JSON.stringify(c.input),
          })),
        ],
        finishReason: finishReason(reply),
        usage,
        warnings: [],
      };
    },
    doStream: async () => {
      const { reply, n } = take();
      const chunks = [
        ...(reply.text
          ? [
              { type: "text-start" as const, id: "t" },
              { type: "text-delta" as const, id: "t", delta: reply.text },
              { type: "text-end" as const, id: "t" },
            ]
          : []),
        ...(reply.calls ?? []).map((c, k) => ({
          type: "tool-call" as const,
          toolCallId: toolCallId(n, k),
          toolName: c.name,
          input: JSON.stringify(c.input),
        })),
        { type: "finish" as const, finishReason: finishReason(reply), usage },
      ];
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
  return Object.assign(model, { served });
}
