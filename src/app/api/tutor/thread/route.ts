// STUB (Step 0): replaced by workstream B
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ThreadQuerySchema, type ThreadResponse } from "@/lib/tutor/api-contract";
import { FIXTURE_THREAD } from "@/lib/tutor/fixtures";

export async function GET(req: Request) {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const url = new URL(req.url);
  const query = ThreadQuerySchema.safeParse({
    before: url.searchParams.get("before") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!query.success) return NextResponse.json({ error: "Invalid thread query." }, { status: 400 });

  const body: ThreadResponse = { messages: FIXTURE_THREAD, has_more: false };
  return NextResponse.json(body);
}
