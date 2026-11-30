"use client";

import { notFound } from "next/navigation";
import { AboutMe } from "@/components/tutor/AboutMe";
import { FIXTURE_MEMORY } from "@/lib/tutor/fixtures";
import type { Memory } from "@/lib/tutor/types";

/**
 * Dev-only preview of the About Me tab, rendered from fixtures with no backend. Not served in production.
 * The tutor facts get a recent date so the "New" pill shows.
 */
const PREVIEW_MEMORY: Memory = {
  ...FIXTURE_MEMORY,
  facts: FIXTURE_MEMORY.facts.map((f) => (f.source === "tutor" ? { ...f, created_at: "2026-11-29T20:00:00.000Z" } : f)),
};

export default function AboutMeDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main className="min-h-screen bg-bg p-6">
      <div className="mx-auto w-[440px] max-w-full">
        <AboutMe offline initial={PREVIEW_MEMORY} onOpenInTutor={() => {}} />
      </div>
    </main>
  );
}
