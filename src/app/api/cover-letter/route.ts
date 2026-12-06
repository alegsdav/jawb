import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/supabase/server";
import { geminiText } from "@/lib/gemini";
import { coverLetterPrompt, formatFacts } from "@/lib/prompts";
import { bulletTextMap, normalizeResume, resumeToPlainText } from "@/lib/resume";
import { formatAnswers } from "@/lib/answers";
import { guardCoverLetter, normalizeAnalysis } from "@/lib/analysis";
import { friendlyError } from "@/lib/api";
import { budgetErrorResponse, withAiBudget } from "@/lib/aiBudget";
import { loadFacts } from "@/lib/factStore";
import { factsForPrompt, legacyFacts } from "@/lib/facts";
import { isMissingRelation } from "@/lib/db";
import { topMatches } from "@/lib/coverLetter";
import { closestLetter, type LetterOther, type SimilarLetter } from "@/lib/letterSimilarity";
import { normalizeResearch } from "@/lib/research";
import { isBreakdownStale, postingBreakdownSchema } from "@/lib/posting/breakdown";
import { matchMapSchema } from "@/lib/posting/match";

export const maxDuration = 120;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OTHER_LETTERS_LIMIT = 50;

export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = ((await req.json().catch(() => ({}))) ?? {}) as { jobId?: string; distinctFrom?: unknown };
  const { jobId } = body;
  if (!jobId) return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });
  const distinctFrom = typeof body.distinctFrom === "string" && body.distinctFrom ? body.distinctFrom : null;
  if (distinctFrom && !UUID_RE.test(distinctFrom)) {
    return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });
  }

  const [{ data: job, error: eJ }, { data: resume, error: eR }, { data: master, error: eM }, factRows, tailoringRes] =
    await Promise.all([
      supabase.from("jobs").select("*").eq("id", jobId).maybeSingle(),
      supabase.from("resumes").select("content").eq("job_id", jobId).maybeSingle(),
      supabase.from("resumes").select("content").eq("is_master", true).maybeSingle(),
      loadFacts(supabase),
      supabase.from("job_tailoring").select("posting_breakdown, match_map").eq("job_id", jobId).maybeSingle(),
    ]);
  const loadError = eJ ?? eR ?? eM ?? (factRows.error ? { message: factRows.error } : null);
  if (loadError) {
    console.error("cover-letter: loading failed:", loadError.message);
    return NextResponse.json({ error: friendlyError(loadError, "Couldn't load this job. Try again.") }, { status: 503 });
  }
  if (!job || !resume) return NextResponse.json({ error: "This job or its tailored copy no longer exists. Reload the page." }, { status: 404 });

  const tailoringRow = tailoringRes.error
    ? null
    : (tailoringRes.data as { posting_breakdown?: unknown; match_map?: unknown } | null);
  if (tailoringRes.error && !isMissingRelation(tailoringRes.error)) {
    console.error("cover-letter: loading the match map failed:", tailoringRes.error.message);
  }
  const breakdown = postingBreakdownSchema.safeParse(tailoringRow?.posting_breakdown);
  const match = matchMapSchema.safeParse(tailoringRow?.match_map);

  const tailored = normalizeResume(resume.content);
  const resumeText = resumeToPlainText(tailored);
  const facts = factRows.missing ? legacyFacts(master?.content) : factsForPrompt(factRows.facts, tailored).map((f) => f.text);
  const factText = new Map(factRows.facts.filter((f) => f.active).map((f) => [f.id, f.text]));
  const freshBreakdown = breakdown.success && !isBreakdownStale(breakdown.data, job.description ?? "") ? breakdown.data : null;
  const matches = topMatches(
    freshBreakdown,
    match.success ? match.data : null,
    bulletTextMap(tailored),
    factText,
  );
  const research = normalizeResearch(job.research);
  const prev = job.analysis ? normalizeAnalysis(job.analysis) : null;
  const answers = formatAnswers(prev);
  const posting = `${job.title} at ${job.company} (${job.location})\n\n${job.description}`;

  let avoid: string | null = null;
  if (distinctFrom) {
    const { data: other, error: eO } = await supabase.from("jobs").select("cover_letter").eq("id", distinctFrom).maybeSingle();
    if (eO) console.error("cover-letter: loading the other letter failed:", eO.message);
    else avoid = (other as { cover_letter: string | null } | null)?.cover_letter?.trim() || null;
    if (!avoid) {
      return NextResponse.json({ error: "Couldn't load the other letter. Reload the page and try again." }, { status: eO ? 503 : 409 });
    }
  }

  try {
    const raw = await withAiBudget(supabase, { action: "cover_letter" }, (meter) =>
      geminiText(
        coverLetterPrompt({
          resume: resumeText,
          job: posting,
          facts: formatFacts(facts),
          answers,
          matches,
          research: research && (research.phrases.length || research.values.length) ? { phrases: research.phrases, values: research.values } : null,
          avoid,
        }),
        { temperature: 0.6, onUsage: meter.add },
      ),
    );
    const letter = guardCoverLetter(raw.trim(), {
      candidate: [
        ...bulletTextMap(tailored).values(),
        ...facts,
        ...Object.values(prev?.answers ?? {}),
        ...matches.flatMap((m) => m.evidence),
      ],
      posting,
    });
    let saved = false;
    if (typeof job.updated_at === "string") {
      const { data: rows, error: saveError } = await supabase
        .from("jobs")
        .update({ cover_letter: letter })
        .eq("id", jobId)
        .eq("updated_at", job.updated_at)
        .select("updated_at");
      if (saveError) console.error("cover-letter: saving result failed:", saveError.message);
      saved = !saveError && !!rows?.length;
    }
    const similar = await findSimilar(supabase, jobId, letter, [job.company, job.title]);
    return NextResponse.json({ cover_letter: letter, saved, similar });
  } catch (e) {
    const limited = budgetErrorResponse(e);
    if (limited) return limited;
    console.error("cover-letter failed:", e);
    return NextResponse.json({ error: friendlyError(e, "The cover letter couldn't be drafted. Try again in a minute.") }, { status: 502 });
  }
}

async function findSimilar(
  supabase: SupabaseClient,
  jobId: string,
  letter: string,
  names: string[],
): Promise<SimilarLetter | null> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .select("id, company, title, cover_letter")
      .neq("id", jobId)
      .neq("cover_letter", "")
      .order("updated_at", { ascending: false })
      .limit(OTHER_LETTERS_LIMIT);
    if (error) {
      console.error("cover-letter: loading other letters failed:", error.message);
      return null;
    }
    const others: LetterOther[] = ((data ?? []) as { id: string; company: string | null; title: string | null; cover_letter: string | null }[]).map(
      (r) => ({ job_id: r.id, company: r.company, title: r.title, cover_letter: r.cover_letter }),
    );
    return closestLetter(letter, others, names);
  } catch (e) {
    console.error("cover-letter: comparing letters failed:", e);
    return null;
  }
}
