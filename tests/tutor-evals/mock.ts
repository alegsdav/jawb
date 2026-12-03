import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

export type ScriptedCall = { name: string; input: unknown };

const DISPLAY_ONLY = ["propose_edit", "show_examples", "ask_question"];
export type ScriptedReply = { text?: string; calls?: ScriptedCall[] };

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

export type ScriptedOptions = {
  followUp?: boolean;
};

export type ScriptedModel = MockLanguageModelV4 & { served: { replies: number; followUps: number } };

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
