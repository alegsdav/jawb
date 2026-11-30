// STUB (v2 Step 0): replaced by workstream A
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ReactRequestSchema, type ReactResponse } from "@/lib/tutor/api-contract";

/**
 * POST /api/tutor/react: re-checks the bullets that changed in one entry (spec v2 §1.1-1.2). The stub validates
 * the request and never nudges, so the UI can be built against the real shape.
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
  const parsed = ReactRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const res: ReactResponse = { nudged: false };
  return NextResponse.json(res);
}
