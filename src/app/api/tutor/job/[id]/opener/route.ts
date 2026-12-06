import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { JobOpenerRequestSchema, type JobOpenerResponse } from "@/lib/tutor/api-contract";
import { JobCopyMissingError, JobNotFoundError, assertJobExists, createSupabaseTutorDeps } from "@/lib/tutor/runtimeStore";
import { runJobOpener, tutorErrorResponse, tutorModel } from "@/lib/tutor/runtime";

export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });
  const raw = await req.text().catch(() => "");
  let body: unknown = {};
  try {
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    body = null;
  }
  const parsed = JobOpenerRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "That request isn't valid." }, { status: 400 });
  try {
    await assertJobExists(supabase, id);
    const out: JobOpenerResponse = await runJobOpener(
      createSupabaseTutorDeps(supabase, user.id, { kind: "job", job_id: id }),
      tutorModel(),
      parsed.data.pages,
    );
    return NextResponse.json(out);
  } catch (e) {
    if (e instanceof JobNotFoundError) return NextResponse.json({ error: "That job wasn't found." }, { status: 404 });
    if (e instanceof JobCopyMissingError) return NextResponse.json({ error: e.message }, { status: 409 });
    return tutorErrorResponse(e);
  }
}
