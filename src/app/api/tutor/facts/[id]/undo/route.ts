// STUB (Step 0): replaced by workstream A
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { UndoFactRequestSchema, type OkResponse } from "@/lib/tutor/api-contract";

export async function POST(req: Request) {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = UndoFactRequestSchema.safeParse(await req.json().catch(() => ({})));
  if (!body.success) return NextResponse.json({ error: "Invalid undo request." }, { status: 400 });
  const ok: OkResponse = { ok: true };
  return NextResponse.json(ok);
}
