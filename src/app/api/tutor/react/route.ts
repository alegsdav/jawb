import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { ReactRequestSchema, type ReactResponse } from "@/lib/tutor/api-contract";
import { createReactDeps, runReact } from "@/lib/tutor/react";
import { tutorErrorResponse, tutorModel } from "@/lib/tutor/runtime";

export const maxDuration = 60;

export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const parsed = ReactRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  try {
    const out: ReactResponse = await runReact(createReactDeps(supabase, user.id), tutorModel(), parsed.data);
    return NextResponse.json(out);
  } catch (e) {
    return tutorErrorResponse(e);
  }
}
