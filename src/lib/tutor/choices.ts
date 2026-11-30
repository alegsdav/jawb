/**
 * Suggestion-choice logging (spec v2 §1.7). Pure: no I/O, so the server route and the tests share one scrubber.
 *
 * The rule: a logged row holds only what the example text looks like (with names, numbers, contacts and
 * places replaced), which of the examples was picked, and coarse context. Never a user id, never the student's
 * facts or resume. The route builds every row on the server; the client's text is not trusted to be scrubbed.
 */
import type { ChoiceContext } from "./api-contract";
import type { ExperienceKind, TutorProfile } from "./types";

export const ROLE_CATEGORIES = ["swe", "data", "design", "product", "research", "business", "other"] as const;
export type RoleCategory = (typeof ROLE_CATEGORIES)[number];

/** Two-word terms that look like proper nouns but are ordinary skills or job words. Never redacted. */
const COMMON_PHRASES = new Set(
  [
    "Machine Learning",
    "Data Science",
    "Deep Learning",
    "Computer Vision",
    "Natural Language",
    "Google Analytics",
    "Google Sheets",
    "Microsoft Excel",
    "Power BI",
    "Power Query",
    "Visual Studio",
    "Unit Testing",
    "Customer Success",
    "Product Management",
    "Project Management",
    "Pull Request",
    "Front End",
    "Back End",
    "Full Stack",
    "Open Source",
    "Design System",
    "User Research",
    "Supply Chain",
  ].map((p) => p.toLowerCase()),
);

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|net|org|io|dev|co|edu|ai|app)\b(?:\/\S*)?/gi;
const HANDLE = /(?<![\w@])@[A-Za-z0-9_]{2,}/g;
const ORG_SUFFIX = /\b([A-Z][\w&'-]*)\s+(?:Inc|LLC|Ltd|Corp|Co|GmbH|plc|Limited)\b/g;
const INSTITUTION = /\b(?:University|College|Institute|School|Academy) of [A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)*/g;
const CAP_RUN = /\b[A-Z][\w'&-]*(?:\s+[A-Z][\w'&-]*)+\b/g;
const NUMBER = /\d+(?:[.,]\d+)*/g;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Removes or abstracts what identifies a student or an employer, and keeps the bullet's shape:
 * - emails, URLs and @handles become <email>, <url>, <handle>;
 * - each name in `knownNames` (the student's own companies, schools, names) becomes <name>, any case;
 * - "X Inc", "X Ltd", "University of X" become <name>;
 * - runs of two or more capitalised words become <name> (a bullet's first word is kept, as it is usually a verb);
 * - every number becomes "#" ("40%" becomes "#%", "2019" becomes "#").
 *
 * Heuristic: a capitalised pair that is not an ordinary term is still redacted, so some plain text is over-redacted.
 * That errs on the side of privacy.
 */
export function scrubExample(text: string, knownNames: readonly string[] = []): string {
  let out = text
    .replace(EMAIL, "<email>")
    .replace(URL_PATTERN, "<url>")
    .replace(HANDLE, "<handle>");

  // Longest first, so "Acme Corp" is replaced before "Acme" alone.
  const names = [...new Set(knownNames.map((n) => n.trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length);
  for (const name of names) {
    out = out.replace(new RegExp(`(?<!\\w)${escapeRegExp(name)}(?!\\w)`, "gi"), "<name>");
  }

  out = out
    .replace(ORG_SUFFIX, "<name>")
    .replace(INSTITUTION, "<name>")
    .replace(CAP_RUN, (run, offset: number) => {
      if (COMMON_PHRASES.has(run.toLowerCase())) return run;
      const words = run.split(/\s+/);
      // A bullet's first word is usually a verb: keep it, and redact only a run of two or more words after it.
      const keep = offset === 0 ? words.shift() : undefined;
      if (offset === 0 && words.length < 2) return run;
      if (COMMON_PHRASES.has(words.join(" ").toLowerCase())) return run;
      return keep ? `${keep} <name>` : "<name>";
    })
    .replace(NUMBER, "#");

  return out.replace(/\s{2,}/g, " ").trim();
}

/** Coarse role category from the student's goals (the first goal that matches wins). Unknown goals are `other`. */
const ROLE_PATTERNS: [RoleCategory, RegExp][] = [
  ["data", /\b(data|analytics|analyst|machine learning|ml|bi)\b/],
  ["swe", /\b(software|engineer\w*|developer|frontend|backend|full.?stack|devops|programm\w*|coding)\b/],
  ["design", /\b(design\w*|ux|ui)\b/],
  ["product", /\b(product|pm)\b/],
  ["research", /\b(research\w*|phd|academ\w*)\b/],
  ["business", /\b(business|finance|marketing|sales|consult\w*|operations|strategy|accounting)\b/],
];

export function roleCategoryOf(goals: readonly string[]): RoleCategory {
  for (const goal of goals) {
    const g = goal.toLowerCase();
    for (const [category, pattern] of ROLE_PATTERNS) if (pattern.test(g)) return category;
  }
  return "other";
}

/**
 * Lowercased, scrubbed skill tags: at most 5, each at most 40 characters. A tag that names something (a company,
 * a number, a contact) is dropped, not redacted, so the tag list stays a list of generic skills.
 */
export function skillTags(skills: readonly string[], knownNames: readonly string[] = []): string[] {
  const tags: string[] = [];
  for (const raw of skills) {
    const tag = raw.trim().replace(/\s+/g, " ").toLowerCase();
    if (!tag || tag.length > 40) continue;
    if (scrubExample(tag, knownNames) !== tag) continue;
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length === 5) break;
  }
  return tags;
}

/**
 * The coarse context of one choice: the experience's kind (when known), the goal-based role category and up to five
 * skill tags. No names, companies, schools or numbers.
 */
export function coarseContext(
  experience: { kind: ExperienceKind } | null,
  profile: Pick<TutorProfile, "goals" | "skills">,
  knownNames: readonly string[] = [],
): Required<Pick<ChoiceContext, "role_category" | "skills">> & { experience_kind?: ExperienceKind } {
  return {
    ...(experience ? { experience_kind: experience.kind } : {}),
    role_category: roleCategoryOf(profile.goals),
    skills: skillTags(profile.skills, knownNames),
  };
}

/** The names the student's own memory and master resume contain, which the scrubber must redact. */
export function knownNamesFrom(
  input: {
    experiences: readonly { org: string | null; title: string; location: string | null }[];
    master: {
      header: { name: string; contact: string };
      sections: readonly { items: readonly { title: string; subtitle: string; location: string }[] }[];
    } | null;
  },
): string[] {
  const names: string[] = [];
  for (const e of input.experiences) names.push(e.org ?? "", e.title, e.location ?? "");
  if (input.master) {
    names.push(input.master.header.name);
    for (const part of input.master.header.contact.split(/[|•·,;\n]+/)) names.push(part);
    for (const section of input.master.sections)
      for (const item of section.items) names.push(item.title, item.subtitle, item.location);
  }
  return [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2))];
}

export type ChoiceRow = { shown: string[]; picked: number; context: ChoiceContext };

/** One scrubbed row, ready to insert. `picked` is kept as the index into the (unchanged-length) `shown`. */
export function buildChoiceRow(input: {
  shown: readonly string[];
  picked: number;
  context: ChoiceContext;
  knownNames?: readonly string[];
}): ChoiceRow {
  const names = input.knownNames ?? [];
  const context: ChoiceContext = {};
  if (input.context.experience_kind) context.experience_kind = input.context.experience_kind;
  if (input.context.role_category) context.role_category = input.context.role_category.toLowerCase().slice(0, 40);
  if (input.context.skills) context.skills = skillTags(input.context.skills, names);
  return {
    shown: input.shown.map((s) => scrubExample(s, names)),
    picked: input.picked,
    context,
  };
}

/**
 * A sliding-window counter per key: `take(key)` is true while the key has fewer than `max` events in the last
 * `windowMs`, and records the event then. Per instance of the server only; a restart or another instance starts
 * over, which is fine for a spam guard.
 */
export function createWindowLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return {
    take(key: string): boolean {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 10_000) {
        for (const [k, v] of hits) if (v.every((at) => t - at >= windowMs)) hits.delete(k);
      }
      return true;
    },
  };
}
