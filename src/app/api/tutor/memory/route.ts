import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/api";
import {
  DeleteMemoryRequestSchema,
  MemoryPatchSchema,
  type OkResponse,
} from "@/lib/tutor/api-contract";
import { runBackfill } from "@/lib/tutor/backfill";
import { applyPatch, deleteAllMemory, loadMemory, memoryFailure } from "@/lib/tutor/memory";
import { loadMasterResume, supabaseMemoryStore } from "@/lib/tutor/memoryStore";

function failure(e: unknown, fallback: string) {
  const known = memoryFailure(e);
  if (known) return NextResponse.json({ error: known.error, ...(known.conflict ? { conflict: true } : {}) }, { status: known.status });
  console.error("tutor memory failed:", e);
  return NextResponse.json({ error: friendlyError(e, fallback) }, { status: 500 });
}

export async function GET() {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const store = supabaseMemoryStore(supabase);
    const master = await loadMasterResume(supabase);
    await runBackfill(store, user.id, master);
    return NextResponse.json(await loadMemory(store, user.id));
  } catch (e) {
    return failure(e, "Couldn't load your memory. Try again.");
  }
}

export async function PATCH(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const parsed = MemoryPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That change isn't valid." }, { status: 400 });
  try {
    const store = supabaseMemoryStore(supabase);
    const master = await loadMasterResume(supabase);
    const result = await applyPatch(store, user.id, parsed.data, master);
    return NextResponse.json({ ...(await loadMemory(store, user.id)), created_bullet_ids: result.created_bullet_ids ?? [] });
  } catch (e) {
    return failure(e, "Couldn't save that change. Try again.");
  }
}

export async function DELETE(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = DeleteMemoryRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Type DELETE to confirm." }, { status: 400 });
  try {
    await deleteAllMemory(supabaseMemoryStore(supabase), user.id);
    const ok: OkResponse = { ok: true };
    return NextResponse.json(ok);
  } catch (e) {
    return failure(e, "Couldn't delete your memory. Try again.");
  }
}
