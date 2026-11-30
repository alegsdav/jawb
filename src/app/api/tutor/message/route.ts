import { after } from "next/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { MessageRequestSchema } from "@/lib/tutor/api-contract";
import { createSupabaseTutorDeps } from "@/lib/tutor/runtimeStore";
import { runTutorTurn, tutorErrorResponse, tutorModel } from "@/lib/tutor/runtime";

// A streamed reply can run for a while (up to three model steps).
export const maxDuration = 120;

/** The reason a request body was refused, in words the student can act on. */
function badRequestMessage(body: unknown): string {
  const text = body && typeof body === "object" ? (body as { text?: unknown }).text : undefined;
  if (text === undefined || (typeof text === "string" && text.trim() === "")) return "Write a message first.";
  if (typeof text === "string" && text.length > 2000) return "That message is too long (2,000 characters max).";
  return "That request isn't valid.";
}

/**
 * One turn of the Resume Tutor. The body is exactly MessageRequest ({ text, chip?, focus? }); the history stays on the
 * server. The reply is a UI message stream: text parts, plus data-action parts for each validated action.
 */
export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const parsed = MessageRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: badRequestMessage(body) }, { status: 400 });
  try {
    return await runTutorTurn(createSupabaseTutorDeps(supabase, user.id), parsed.data, tutorModel(), {
      schedule: (task) => after(task),
    });
  } catch (e) {
    return tutorErrorResponse(e);
  }
}
