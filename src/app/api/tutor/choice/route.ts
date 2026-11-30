// STUB (v2 Step 0): replaced by workstream D
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ChoiceRequestSchema, type ChoiceResponse } from "@/lib/tutor/api-contract";

/**
 * POST /api/tutor/choice: logs one opt-in suggestion pick (spec v2 §1.7). The stub validates the request and
 * writes nothing; the real route inserts into suggestion_choices (insert-only, no user id) when pref logging is on.
 */
export async function POST(req: Request) {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const parsed = ChoiceRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const res: ChoiceResponse = { ok: true };
  return NextResponse.json(res);
}
