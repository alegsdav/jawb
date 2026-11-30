import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ThreadQuerySchema } from "@/lib/tutor/api-contract";
import { listThread } from "@/lib/tutor/runtimeStore";
import { tutorErrorResponse } from "@/lib/tutor/runtime";

/** GET /api/tutor/thread?before=<iso>&limit=50: the newest page of messages, oldest first. */
export async function GET(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const url = new URL(req.url);
  const query = ThreadQuerySchema.safeParse({
    before: url.searchParams.get("before") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!query.success) return NextResponse.json({ error: "Invalid thread query." }, { status: 400 });
  try {
    return NextResponse.json(await listThread(supabase, query.data));
  } catch (e) {
    return tutorErrorResponse(e);
  }
}
