import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ThreadQuerySchema } from "@/lib/tutor/api-contract";
import { listThread } from "@/lib/tutor/runtimeStore";
import { tutorErrorResponse } from "@/lib/tutor/runtime";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });
  const url = new URL(req.url);
  const query = ThreadQuerySchema.safeParse({
    before: url.searchParams.get("before") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!query.success) return NextResponse.json({ error: "Invalid thread query." }, { status: 400 });
  try {
    return NextResponse.json(await listThread(supabase, query.data, { kind: "job", job_id: id }));
  } catch (e) {
    return tutorErrorResponse(e);
  }
}
