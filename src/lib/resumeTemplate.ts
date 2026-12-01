/**
 * The clean template a student starts from when they have no resume yet ("I don't have a resume yet"). It is a plain
 * version-3 resume converted by normalizeResume, so it has the app's default page and fonts and the Harvard look of
 * every other resume. Each section holds one placeholder entry, so the formatting exists for the tutor to clone.
 *
 * Build mode (the tutor fills this resume in with the student) is detected from two things: the student chose the
 * template (`build_mode` in tutor_profile.settings, set when the template is created), and placeholder lines remain in
 * the resume. Once no placeholder line is left, build mode is over, whatever the flag says.
 */
import { flattenDoc } from "./doc/model";
import { normalizeResume, resumeDoc, uid } from "./resume";
import type { Resume } from "./types";

/** The template's section headings, in order. */
export const TEMPLATE_HEADINGS = ["Education", "Experience", "Projects", "Skills"] as const;

const BULLET_PLACEHOLDER = "[What you did — the result]";

/**
 * A line that is only bracketed placeholders, such as "[School name]<TAB>[dates]" or "[Your degree]". A bracketed
 * phrase inside a sentence ("Grew [# users] by 3x") is not one, so a student's own text never counts.
 */
const PLACEHOLDER_LINE = /^\s*\[[^[\]]*\](?:[\s|·•–—\-,/]*\[[^[\]]*\])*\s*$/;

/** Whether a paragraph's text is a placeholder line. */
export function isPlaceholderText(text: string): boolean {
  return PLACEHOLDER_LINE.test(text) && text.trim() !== "";
}

/** The placeholder lines still in the resume's document (empty when none are left). */
export function placeholderLines(r: Resume): string[] {
  return flattenDoc(resumeDoc(r))
    .map((p) => p.text)
    .filter(isPlaceholderText);
}

/**
 * The clean template: the header (name and email when known, else blank) and the four headings, each with its
 * placeholder entry. Section and entry ids are fresh; normalizeResume derives the document from them.
 */
export function buildTemplateResume(opts: { name?: string; email?: string } = {}): Resume {
  const item = (title: string, location: string, subtitle: string, bullets: string[] = []) => ({
    id: uid(),
    title,
    subtitle,
    location,
    dates: "",
    bullets: bullets.map((text) => ({ id: uid(), text })),
  });
  const section = (title: string, items: ReturnType<typeof item>[]) => ({ id: uid(), title, items });
  const raw = {
    version: 3,
    header: { name: opts.name?.trim() ?? "", contact: opts.email?.trim() ?? "" },
    sections: [
      section("Education", [item("[School name]", "[dates]", "[Your degree]")]),
      section("Experience", [item("[Employer]", "[dates]", "[Your role]", [BULLET_PLACEHOLDER])]),
      section("Projects", [item("[Project name]", "[dates]", "[Tools and what it does]", [BULLET_PLACEHOLDER])]),
      // Skills is one plain line: the list of tools and languages.
      section("Skills", [{ id: uid(), title: "[Languages, tools, frameworks]", subtitle: "", location: "", dates: "", bullets: [] }]),
    ],
  };
  return normalizeResume(raw);
}

/** The settings flag the template sets when it is created. */
export type BuildSettings = { build_mode?: boolean };

/** Build mode is on while the student chose the template and placeholder lines remain in the resume. */
export function isBuildMode(settings: BuildSettings, r: Resume): boolean {
  return settings.build_mode === true && placeholderLines(r).length > 0;
}

/** The student says they are finished with the build ("I'm done", "that's all", "skip the rest"). */
const BUILD_DONE =
  /^\s*(?:ok(?:ay)?[,.!\s]*)?(?:i'?m|i am) done(?:\s+(?:for now|building|with (?:this|it|the resume|my resume)))?\s*[.!]*\s*$|^\s*(?:that'?s (?:all|it)|done|stop)\s*[.!]*\s*$|\b(?:done building|skip the rest|stop building)\b/i;

/** Whether the student's message says the build is over. Only read in build mode. */
export function isBuildDone(text: string): boolean {
  return BUILD_DONE.test(text.replace(/[‘’]/g, "'"));
}
