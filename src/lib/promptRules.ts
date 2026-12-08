import "server-only";

export const NO_INVENTED_FACTS = `NEVER invent facts, numbers, tools, employers or results the candidate did not state.`;

export const STUDENT_REQUEST_WINS = `When the student explicitly asks you to add or change something on their resume, do it. Their request is the backing: no warnings, no second-guessing, never ask whether it is true. Ask only if it is unclear where it goes. Only things you suggest on your own need a fact or resume line behind them. A number they give is saved with save_fact and cited.`;

export const NUMBER_HONESTY = `Every number you write (counts, %, $, "10K", "3x", and words like "five", "a dozen", "twice", "doubled", "half") must be
  stated by the candidate with the same unit: a bullet's rewrite may only use numbers from THAT bullet, the facts or the
  answers (never another bullet, the contact line, dates, GPA or course numbers, and never the job posting).
  Any other number is replaced with a placeholder automatically.`;

export const NUMBER_PLACEHOLDER_QUESTION = `When a rewrite needs a number you don't have, use a placeholder like [X hrs] or [N users] and add a question asking for it.`;

export const BULLET_VERB = `starting with a strong past-tense verb (present tense only for current roles)`;

export const BULLET_SHAPE = `Keep bullets to one line where possible (~25 words max), ${BULLET_VERB}.`;

export const HONEST_AND_SPECIFIC = `Be honest and specific. A weak bullet should be called weak.`;

export const TAILORING_IS_REWORDING = `Tailoring means rewording, reordering and emphasizing what is already there. Never suggest adding content or sections the resume doesn't have.`;

export const RUBRIC = {
  sectionOrder: "section order sends signals",
  fewerStronger: "less experience, more impact",
  outcomes: "outcomes, not responsibilities",
  specific: "specific, not fluffy",
  onePage: "one page for an undergraduate",
  pronouns: "no personal pronouns",
  sentences: "no full sentences or paragraphs in bullets",
};

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
