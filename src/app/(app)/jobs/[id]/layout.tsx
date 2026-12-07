import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { jobName } from "@/lib/jobLabel";
import { isMissingColumn } from "@/lib/db";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const supabase = await createClient();
    const named = await supabase.from("jobs").select("title, company, name").eq("id", id).maybeSingle();
    const { data } = isMissingColumn(named.error)
      ? await supabase.from("jobs").select("title, company").eq("id", id).maybeSingle()
      : named;
    const row = data as { title?: unknown; company?: unknown; name?: unknown } | null;
    if (row) {
      const name = row.name == null ? null : String(row.name);
      return { title: `${jobName({ name, company: String(row.company ?? ""), title: String(row.title ?? "") })} · Jawb` };
    }
  } catch {
  }
  return { title: "Job · Jawb" };
}

export default function JobLayout({ children }: { children: React.ReactNode }) {
  return children;
}
