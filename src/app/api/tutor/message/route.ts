import { after } from "next/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { MessageRequestSchema, messageRequestError } from "@/lib/tutor/api-contract";
import { createSupabaseTutorDeps } from "@/lib/tutor/runtimeStore";
import { runTutorTurn, tutorErrorResponse, tutorModel } from "@/lib/tutor/runtime";
import { threadNonce } from "@/lib/tutor/threadNonce";

export const maxDuration = 120;

export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const parsed = MessageRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: messageRequestError(body) }, { status: 400 });
  try {
    return await runTutorTurn(createSupabaseTutorDeps(supabase, user.id), parsed.data, tutorModel(), {
      schedule: (task) => after(task),
      nonce: threadNonce(user.id, null),
    });
  } catch (e) {
    return tutorErrorResponse(e);
  }
}
