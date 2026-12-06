import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/supabase/server";
import { geminiJSON } from "@/lib/gemini";
import { embedTexts } from "@/lib/tutor/embed";
import { friendlyError } from "@/lib/api";
import { budgetErrorResponse, withAiBudget } from "@/lib/aiBudget";
import { dbErrorMessage } from "@/lib/db";
import { normalizeResume } from "@/lib/resume";
import { supabaseMemoryStore } from "@/lib/tutor/memoryStore";
import { BreakdownError, loadBreakdown, saveBreakdown, TAILORING_MIGRATION_HINT } from "@/lib/posting/breakdown";
import { buildMatchMap, loadMatchMap, MatchError, saveMatchMap } from "@/lib/posting/match";
import { PrepError, runPrep, type PrepDeps, type PrepMemory } from "@/lib/posting/prep";

export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Failure = { missing: boolean; error: string };

const tailoringFailure = ({ missing, error }: Failure) =>
  new PrepError(503, missing ? TAILORING_MIGRATION_HINT : error);

const loadFailure = (e: unknown) => new PrepError(503, dbErrorMessage(e as { code?: string; message?: string }, "load"));

function prepDeps(supabase: SupabaseClient, userId: string, jobId: string): PrepDeps {
  const memory = supabaseMemoryStore(supabase);

  return {
    async loadJob() {
      const { data, error } = await supabase.from("jobs").select("description").eq("id", jobId).maybeSingle();
      if (error) throw loadFailure(error);
      return (data as { description: string } | null) ?? null;
    },
    async loadCopy() {
      const { data, error } = await supabase.from("resumes").select("content").eq("job_id", jobId).maybeSingle();
      if (error) throw loadFailure(error);
      return data ? normalizeResume((data as { content: unknown }).content) : null;
    },
    async loadTailoring() {
      const breakdown = await loadBreakdown(supabase, jobId);
      if (!breakdown.ok) throw tailoringFailure(breakdown);
      const match = await loadMatchMap(supabase, jobId);
      if (!match.ok) throw tailoringFailure(match);
      return { breakdown: breakdown.value, match: match.value };
    },
    async loadMemory(): Promise<PrepMemory> {
      try {
        const [facts, experiences, savedBullets, factVectors] = await Promise.all([
          memory.listFacts(userId),
          memory.listExperiences(userId),
          memory.listBullets(userId),
          memory.listFactEmbeddings(userId).catch(() => new Map<string, number[]>()),
        ]);
        return { facts, experiences, savedBullets, factVectors };
      } catch (e) {
        throw loadFailure(e);
      }
    },
    async saveBreakdown(b) {
      const saved = await saveBreakdown(supabase, jobId, b);
      if (!saved.ok) throw tailoringFailure(saved);
    },
    async saveMatch(m) {
      const saved = await saveMatchMap(supabase, jobId, m);
      if (!saved.ok) throw tailoringFailure(saved);
    },
    generateBreakdown: (prompt) =>
      withAiBudget(supabase, { action: "posting_breakdown" }, (meter) =>
        geminiJSON<unknown>(prompt, { temperature: 0, onUsage: meter.add }),
      ),
    buildMatch: async (input, factVectors, now) => {
      const out = await withAiBudget(supabase, { action: "match_map" }, async (meter) => {
        let answered = false;
        try {
          const map = await buildMatchMap(input, {
            embed: (texts) => embedTexts(texts),
            factVectors,
            generate: async (prompt) => {
              const reply = await geminiJSON<unknown>(prompt, { temperature: 0, onUsage: meter.add });
              answered = true;
              return reply;
            },
            now,
          });
          return { map };
        } catch (e) {
          if (answered && e instanceof MatchError) return { error: e };
          throw e;
        }
      });
      if ("error" in out) throw out.error;
      return out.map;
    },
  };
}

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });

  try {
    const { breakdown, match, built } = await runPrep(prepDeps(supabase, user.id, id));
    return NextResponse.json({ breakdown, match_map: match, built });
  } catch (e) {
    if (e instanceof PrepError) return NextResponse.json({ error: e.message }, { status: e.status });
    const limited = budgetErrorResponse(e);
    if (limited) return limited;
    if (e instanceof BreakdownError || e instanceof MatchError) {
      return NextResponse.json({ error: e.message }, { status: 502 });
    }
    console.error("prep failed:", e);
    return NextResponse.json(
      { error: friendlyError(e, "Couldn't get this job ready. Try again in a minute.") },
      { status: 502 },
    );
  }
}
