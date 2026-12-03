import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { jobLabel } from "@/lib/jobLabel";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const supabase = await createClient();
    const { data } = await supabase.from("jobs").select("title, company").eq("id", id).maybeSingle();
    if (data) {
      return { title: `${jobLabel({ company: String(data.company ?? ""), title: String(data.title ?? "") })} · Jawb` };
    }
  } catch {
  }
  return { title: "Job · Jawb" };
}

export default function JobLayout({ children }: { children: React.ReactNode }) {
  return children;
}
