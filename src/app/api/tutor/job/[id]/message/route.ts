import { after } from "next/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { MessageRequestSchema, messageRequestError } from "@/lib/tutor/api-contract";
import { JobCopyMissingError, JobNotFoundError, assertJobExists, createSupabaseTutorDeps } from "@/lib/tutor/runtimeStore";
import { runTutorTurn, tutorErrorResponse, tutorModel } from "@/lib/tutor/runtime";
import { threadNonce } from "@/lib/tutor/threadNonce";

export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });
  const body = await req.json().catch(() => null);
  const parsed = MessageRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: messageRequestError(body) }, { status: 400 });
  try {
    await assertJobExists(supabase, id);
    return await runTutorTurn(createSupabaseTutorDeps(supabase, user.id, { kind: "job", job_id: id }), parsed.data, tutorModel(), {
      schedule: (task) => after(task),
      nonce: threadNonce(user.id, id),
    });
  } catch (e) {
    if (e instanceof JobNotFoundError) return NextResponse.json({ error: "That job wasn't found." }, { status: 404 });
    if (e instanceof JobCopyMissingError) return NextResponse.json({ error: e.message }, { status: 409 });
    return tutorErrorResponse(e);
  }
}
