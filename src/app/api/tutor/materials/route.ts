import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/api";
import { geminiJSON } from "@/lib/gemini";
import { materialFactsPrompt } from "@/lib/prompts";
import { budgetErrorResponse, withAiBudget } from "@/lib/aiBudget";
import { FACTS_MIGRATION_HINT, loadFacts } from "@/lib/factStore";
import { checkExtractedFacts } from "@/lib/coaching";
import { freshFacts } from "@/lib/facts";
import { flattenDoc } from "@/lib/doc/model";
import { NoTextError, pdfToDoc } from "@/lib/import/pdfToDoc";

export const maxDuration = 60;

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_CHARS = 20_000;
const MAX_LABEL_CHARS = 80;
const MAX_PROPOSALS = 12;

const cleanLabel = (raw: unknown, fallback: string) => {
  const label = typeof raw === "string" ? raw.trim().slice(0, MAX_LABEL_CHARS) : "";
  return label || fallback;
};

async function pdfText(data: Uint8Array): Promise<string> {
  const { doc } = await pdfToDoc(data);
  const text = flattenDoc(doc).map((p) => p.text).join("\n").trim();
  if (!text) throw new NoTextError();
  return text;
}

export async function POST(req: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  let text: string;
  let label: string;

  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "Couldn't read that upload. Try again." }, { status: 400 });
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
    if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "That file is over 4 MB." }, { status: 413 });
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      return NextResponse.json({ error: "Upload a PDF, or paste the text." }, { status: 415 });
    }
    label = cleanLabel(form.get("label"), cleanLabel(file.name, "Uploaded PDF"));
    try {
      text = await pdfText(new Uint8Array(await file.arrayBuffer()));
    } catch (e) {
      if (e instanceof NoTextError) return NextResponse.json({ error: e.message }, { status: 422 });
      console.error("tutor materials: PDF read failed:", e instanceof Error ? e.name : "unknown error");
      return NextResponse.json(
        { error: friendlyError(e, "Couldn't read that file. Export it again as a text PDF, or paste the text.") },
        { status: 422 },
      );
    }
  } else {
    const body = ((await req.json().catch(() => ({}))) ?? {}) as { text?: unknown; label?: unknown };
    text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return NextResponse.json({ error: "Paste the text first." }, { status: 400 });
    label = cleanLabel(body.label, "Pasted text");
  }

  if (text.length > MAX_TEXT_CHARS) {
    return NextResponse.json(
      { error: "That document is over 20,000 characters. Paste only the part about your work." },
      { status: 413 },
    );
  }

  const existing = await loadFacts(supabase);
  if (existing.missing) return NextResponse.json({ error: FACTS_MIGRATION_HINT }, { status: 503 });
  if (existing.error) return NextResponse.json({ error: existing.error }, { status: 503 });

  try {
    const raw = await withAiBudget(supabase, { action: "extract_material" }, (meter) =>
      geminiJSON<unknown>(materialFactsPrompt({ text, label }), { temperature: 0, onUsage: meter.add }),
    );
    const { kept, dropped } = checkExtractedFacts(raw, text, MAX_PROPOSALS);
    const proposed = freshFacts(
      kept.map((t) => ({ text: t })),
      existing.facts,
    ).map((f) => f.text);
    return NextResponse.json({ proposed, dropped, label });
  } catch (e) {
    const limited = budgetErrorResponse(e);
    if (limited) return limited;
    console.error("tutor materials failed:", e instanceof Error ? e.name : "unknown error");
    return NextResponse.json(
      { error: friendlyError(e, "Couldn't read that document. Try again in a minute.") },
      { status: 502 },
    );
  }
}
