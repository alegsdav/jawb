import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/api";
import { UndoFactRequestSchema, type OkResponse } from "@/lib/tutor/api-contract";
import { memoryFailure, undoFact } from "@/lib/tutor/memory";
import { supabaseMemoryStore } from "@/lib/tutor/memoryStore";

/**
 * Undo a tutor change to a fact: with no body, deletes the fact the tutor just saved; with `previous_text`, restores
 * that text. Only facts the tutor saved can be undone (others get 400).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = UndoFactRequestSchema.safeParse(await req.json().catch(() => ({})));
  if (!body.success) return NextResponse.json({ error: "Invalid undo request." }, { status: 400 });
  const { id } = await params;
  try {
    await undoFact(supabaseMemoryStore(supabase), user.id, id, body.data.previous_text);
    const ok: OkResponse = { ok: true };
    return NextResponse.json(ok);
  } catch (e) {
    const known = memoryFailure(e);
    if (known) return NextResponse.json({ error: known.error }, { status: known.status });
    console.error("tutor undo failed:", e);
    return NextResponse.json({ error: friendlyError(e, "Couldn't undo that. Try again.") }, { status: 500 });
  }
}
