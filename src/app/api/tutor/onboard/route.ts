// STUB (Step 0): replaced by workstream B
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import type { OnboardResponse } from "@/lib/tutor/api-contract";
import { FIXTURE_OPENER } from "@/lib/tutor/fixtures";

export async function POST() {
  const { user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body: OnboardResponse = { message: FIXTURE_OPENER };
  return NextResponse.json(body);
}
