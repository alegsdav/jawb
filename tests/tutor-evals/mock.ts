/**
 * A scripted language model for the deterministic suite. Each reply is what the model "says" on one turn: optional
 * text and optional tool calls. Works for generateText (doGenerate) and streamText (doStream).
 */
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

export type ScriptedCall = { name: string; input: unknown };
export type ScriptedReply = { text?: string; calls?: ScriptedCall[] };

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

/**
 * A model that plays `replies` in order, one per call. A call after the last reply throws, so a test that makes
 * more model calls than it scripted fails loudly.
 */
export function scriptedModel(replies: ScriptedReply[]): MockLanguageModelV4 {
  let turn = 0;
  const take = (): { reply: ScriptedReply; n: number } => {
    const reply = replies[turn];
    if (!reply) throw new Error(`scriptedModel: no reply left (${replies.length} scripted)`);
    return { reply, n: turn++ };
  };
  const toolCallId = (n: number, k: number) => `call-${n}-${k}`;
  const finishReason = (r: ScriptedReply) => ({
    unified: (r.calls?.length ? "tool-calls" : "stop") as "tool-calls" | "stop",
    raw: undefined,
  });

  return new MockLanguageModelV4({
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
}
