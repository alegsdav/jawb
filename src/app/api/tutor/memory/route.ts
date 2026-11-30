// STUB (Step 0): replaced by workstream A
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import {
  DeleteMemoryRequestSchema,
  MemoryPatchSchema,
  type OkResponse,
} from "@/lib/tutor/api-contract";
import { FIXTURE_MEMORY } from "@/lib/tutor/fixtures";

export async function GET() {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json(FIXTURE_MEMORY);
}

export async function PATCH(req: Request) {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const patch = MemoryPatchSchema.safeParse(await req.json().catch(() => null));
  if (!patch.success) return NextResponse.json({ error: "That change isn't valid." }, { status: 400 });
  return NextResponse.json(FIXTURE_MEMORY);
}

export async function DELETE(req: Request) {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = DeleteMemoryRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Type DELETE to confirm.' }, { status: 400 });
  const ok: OkResponse = { ok: true };
  return NextResponse.json(ok);
}
