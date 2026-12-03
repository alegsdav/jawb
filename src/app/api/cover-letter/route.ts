import { NextResponse } from "next/server";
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

export const maxDuration = 120;

export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { jobId } = ((await req.json().catch(() => ({}))) ?? {}) as { jobId?: string };
  if (!jobId) return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });

  const [{ data: job, error: eJ }, { data: resume, error: eR }, { data: master, error: eM }, factRows] = await Promise.all([
    supabase.from("jobs").select("*").eq("id", jobId).maybeSingle(),
    supabase.from("resumes").select("content").eq("job_id", jobId).maybeSingle(),
    supabase.from("resumes").select("content").eq("is_master", true).maybeSingle(),
    loadFacts(supabase),
  ]);
  const loadError = eJ ?? eR ?? eM ?? (factRows.error ? { message: factRows.error } : null);
  if (loadError) {
    console.error("cover-letter: loading failed:", loadError.message);
    return NextResponse.json({ error: friendlyError(loadError, "Couldn't load this job. Try again.") }, { status: 503 });
  }
  if (!job || !resume) return NextResponse.json({ error: "This job or its tailored copy no longer exists. Reload the page." }, { status: 404 });

  const tailored = normalizeResume(resume.content);
  const resumeText = resumeToPlainText(tailored);
  const facts = factRows.missing ? legacyFacts(master?.content) : factsForPrompt(factRows.facts, tailored).map((f) => f.text);
  const prev = job.analysis ? normalizeAnalysis(job.analysis) : null;
  const answers = formatAnswers(prev);
  const posting = `${job.title} at ${job.company} (${job.location})\n\n${job.description}`;
  try {
    const raw = await withAiBudget(supabase, { action: "cover_letter" }, (meter) =>
      geminiText(coverLetterPrompt({ resume: resumeText, job: posting, facts: formatFacts(facts), answers }), {
        temperature: 0.6,
        onUsage: meter.add,
      }),
    );
    const letter = guardCoverLetter(raw.trim(), {
      candidate: [...bulletTextMap(tailored).values(), ...facts, ...Object.values(prev?.answers ?? {})],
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
    return NextResponse.json({ cover_letter: letter, saved });
  } catch (e) {
    const limited = budgetErrorResponse(e);
    if (limited) return limited;
    console.error("cover-letter failed:", e);
    return NextResponse.json({ error: friendlyError(e, "The cover letter couldn't be drafted. Try again in a minute.") }, { status: 502 });
  }
}
