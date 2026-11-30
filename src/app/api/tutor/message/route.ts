// STUB (Step 0): replaced by workstream B
import { NextResponse } from "next/server";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { requireUser } from "@/lib/supabase/server";
import { MessageRequestSchema, type TutorUIMessage } from "@/lib/tutor/api-contract";
import { FIXTURE_ACTION_RESULT } from "@/lib/tutor/fixtures";

/** A short streamed reply with one data-action part, from fixtures. No model call. */
export async function POST(req: Request) {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const parsed = MessageRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write a message first." }, { status: 400 });

  const id = "stub-text";
  const stream = createUIMessageStream<TutorUIMessage>({
    execute: ({ writer }) => {
      writer.write({ type: "start" });
      writer.write({ type: "text-start", id });
      writer.write({ type: "text-delta", id, delta: "Got it. I've noted that for your memory." });
      writer.write({ type: "text-end", id });
      writer.write({ type: "data-action", id: FIXTURE_ACTION_RESULT.id, data: FIXTURE_ACTION_RESULT });
      writer.write({ type: "finish" });
    },
  });
  return createUIMessageStreamResponse({ stream });
}
