import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/lib/supabase/server";
import { geminiJSON } from "@/lib/gemini";
import { friendlyError } from "@/lib/api";
import { budgetErrorResponse, withAiBudget } from "@/lib/aiBudget";
import { dbErrorMessage, isMissingColumn } from "@/lib/db";
import { fetchPageFromUrl } from "@/lib/fetch-job";
import { normalizeResearch, RESEARCH_LIMITS, RESEARCH_MIGRATION_HINT, type JobResearch } from "@/lib/research";
import { extractResearch, ResearchError } from "@/lib/posting/research";

export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const READ_RESEARCH = "research, updated_at";

async function readJob(supabase: SupabaseClient, id: string) {
  return supabase.from("jobs").select(READ_RESEARCH).eq("id", id).maybeSingle();
}

class PageUnreadable extends Error {}

async function pageText(stored: JobResearch): Promise<string> {
  if (stored.page_text) return stored.page_text;
  if (!stored.url) return "";
  const text = await fetchPageFromUrl(stored.url);
  if (!text.trim()) throw new Error("empty page");
  return text.slice(0, RESEARCH_LIMITS.page_text);
}

async function readPage(stored: JobResearch): Promise<string> {
  try {
    return await pageText(stored);
  } catch {
    if (!stored.notes) throw new PageUnreadable();
    return "";
  }
}

const sameInputs = (a: JobResearch, b: JobResearch) => a.url === b.url && a.page_text === b.page_text && a.notes === b.notes;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Which job? Reload the page and try again." }, { status: 400 });

  const { data, error } = await readJob(supabase, id);
  if (error) {
    if (isMissingColumn(error)) return NextResponse.json({ error: RESEARCH_MIGRATION_HINT }, { status: 503 });
    return NextResponse.json({ error: dbErrorMessage(error, "load") }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: "This job no longer exists. It may have been deleted." }, { status: 404 });

  const row = data as { research: unknown; updated_at: string };
  const stored = normalizeResearch(row.research);
  if (!stored || (!stored.url && !stored.page_text && !stored.notes)) {
    return NextResponse.json({ error: "Add a careers page link, paste its text, or add notes first." }, { status: 400 });
  }

  let extracted: { phrases: string[]; values: string[] };
  try {
    extracted = await withAiBudget(supabase, { action: "company_research" }, async (meter) => {
      const page = await readPage(stored);
      return extractResearch({ page, notes: stored.notes }, (prompt) =>
        geminiJSON<unknown>(prompt, { temperature: 0, onUsage: meter.add }),
      );
    });
  } catch (e) {
    if (e instanceof PageUnreadable) {
      return NextResponse.json({ error: "Couldn't read that page. Paste the text from it instead." }, { status: 422 });
    }
    const limited = budgetErrorResponse(e);
    if (limited) return limited;
    if (e instanceof ResearchError) return NextResponse.json({ error: e.message }, { status: 502 });
    console.error("company research failed:", e);
    return NextResponse.json(
      { error: friendlyError(e, "Couldn't pull out their language. Try again in a minute.") },
      { status: 502 },
    );
  }

  const extractedAt = new Date().toISOString();
  let version = row.updated_at;
  let current = stored;
  for (let attempt = 0; attempt < 2; attempt++) {
    const next = { ...current, phrases: extracted.phrases, values: extracted.values, extracted_at: extractedAt };
    const { data: saved, error: saveError } = await supabase
      .from("jobs")
      .update({ research: next })
      .eq("id", id)
      .eq("updated_at", version)
      .select("updated_at");
    if (saveError) return NextResponse.json({ error: dbErrorMessage(saveError, "save") }, { status: 503 });
    if (saved?.length) return NextResponse.json({ research: next });

    const fresh = await readJob(supabase, id);
    if (fresh.error) return NextResponse.json({ error: dbErrorMessage(fresh.error, "load") }, { status: 503 });
    if (!fresh.data) return NextResponse.json({ error: "This job no longer exists. It may have been deleted." }, { status: 404 });
    const again = normalizeResearch((fresh.data as { research: unknown }).research);
    if (!again || !sameInputs(again, stored)) break;
    version = (fresh.data as { updated_at: string }).updated_at;
    current = again;
  }
  return NextResponse.json(
    { error: "This job changed while its language was being pulled out. Pull it out again." },
    { status: 409 },
  );
}
