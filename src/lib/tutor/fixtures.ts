/**
 * Fixtures for the tutor (spec §4.6): a realistic student (a CS junior at a state school, aiming at data and backend
 * internships), their master resume, their memory, and a six-message thread that contains every action type.
 * The stub routes return these until the real implementations land. Tests and the dev pages use them too.
 *
 * Ids: paragraph ids on the master are 8 characters (as newId makes them); uuids are fixed, version-4 shaped
 * strings so the zod uuid check accepts them.
 */
import { buildDoc, paragraph, type FlatEntry } from "../doc/model";
import { emptyResume, withDoc } from "../resume";
import type { Fact, Resume } from "../types";
import type { TutorAction, TutorActionResult } from "./actions";
import type { Experience, Memory, SavedBullet, TutorMessage, TutorPriorities, TutorProfile } from "./types";

/** A fixed uuid (version 4 shape) from a small number. */
const uid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

// ---------------------------------------------------------------------------------------------------------------
// Master resume. Built the way the tests build one: a document from flat paragraphs, structure derived by withDoc.

const plain = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false,
});
const heading = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
});
const bullet = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: "bulletList", depth: 1, bullet: true,
});

export const MASTER_RESUME_ID = uid(0x501);

export const FIXTURE_MASTER: Resume = withDoc(
  emptyResume(),
  buildDoc([
    plain("hdrname1", "Maya Okafor"),
    plain("hdrcont1", "Seattle, WA • maya.okafor@example.com • github.com/mokafor"),
    heading("secexper", "EXPERIENCE"),
    plain("entlumen", "Lumen Analytics\tSeattle, WA"),
    plain("rolelumn", "Software Engineering Intern\tJun 2025 – Aug 2025"),
    bullet("bulletl1", "Built a data-quality checker in Python that flags bad ingest batches before they reach dashboards"),
    bullet("bulletl2", "Sped up the nightly ETL job by rewriting a pandas join"),
    bullet("bulletl3", "Wrote unit tests for the billing service, raising coverage from 41% to 78%"),
    plain("entcampu", "Campus IT Help Desk\tSeattle, WA"),
    plain("rolecamp", "Student Technician\tSep 2023 – Present"),
    bullet("bulletc1", "Resolved about 15 support tickets a week for faculty and students on laptops and Wi-Fi"),
    heading("secprojs", "PROJECTS"),
    plain("enttrail", "Trailhead\tOpen source"),
    plain("roletrai", "Route planner for hikers, React and Node\t2024"),
    bullet("bulletp1", "Built offline map caching so routes still load without signal"),
    heading("seclead1", "LEADERSHIP"),
    plain("entrobo1", "UW Robotics Club\tSeattle, WA"),
    plain("rolerobo", "Software lead\t2024 – Present"),
    bullet("bulletr1", "Led a team of 4 students building an autonomous rover for the regional competition"),
    heading("seceduc1", "EDUCATION"),
    plain("entuwedu", "University of Washington\tSeattle, WA"),
    plain("roleuwed", "B.S. Computer Science, GPA 3.6\tExpected June 2027"),
  ]),
);

// ---------------------------------------------------------------------------------------------------------------
// Experiences: four on the resume and one "Not on resume" (entry_id null).

const CREATED = "2026-11-12T17:40:00.000Z";
const UPDATED = "2026-11-12T18:20:00.000Z";

export const FIXTURE_EXPERIENCES: Experience[] = [
  {
    id: uid(0x201), kind: "work", title: "Software Engineering Intern", org: "Lumen Analytics",
    dates: "Jun 2025 – Aug 2025", location: "Seattle, WA", entry_id: "entlumen", created_at: CREATED, updated_at: UPDATED,
  },
  {
    id: uid(0x202), kind: "project", title: "Trailhead route planner", org: "Open source",
    dates: "2024", location: null, entry_id: "enttrail", created_at: CREATED, updated_at: UPDATED,
  },
  {
    id: uid(0x203), kind: "leadership", title: "Software lead", org: "UW Robotics Club",
    dates: "2024 – Present", location: "Seattle, WA", entry_id: "entrobo1", created_at: CREATED, updated_at: UPDATED,
  },
  {
    id: uid(0x204), kind: "education", title: "B.S. Computer Science", org: "University of Washington",
    dates: "Expected June 2027", location: "Seattle, WA", entry_id: "entuwedu", created_at: CREATED, updated_at: UPDATED,
  },
  {
    // Not on the one-pager: the tutor knows about it, the resume doesn't show it.
    id: uid(0x205), kind: "other", title: "Volunteer math tutor", org: "Community learning center",
    dates: "2023 – 2025", location: null, entry_id: null, created_at: CREATED, updated_at: UPDATED,
  },
];

// Ids of the user's chat messages (see FIXTURE_THREAD). Tutor facts point at these.
const M1 = uid(0x101);
const M3 = uid(0x103);
const M5 = uid(0x105);

const fact = (
  n: number,
  text: string,
  over: Partial<Fact> & Pick<Fact, "source">,
): Fact => ({
  id: uid(0x300 + n),
  text,
  active: !/\[[^\]\n]+\]/.test(text),
  resume_id: null,
  bullet_id: null,
  entry_id: null,
  experience_id: null,
  message_id: null,
  created_at: CREATED,
  updated_at: UPDATED,
  ...over,
});

export const FIXTURE_FACTS: Fact[] = [
  fact(1, "Junior, Computer Science major at the University of Washington, targeting data and backend internships", {
    source: "tutor", message_id: M1,
  }),
  fact(2, "Cut nightly ETL runtime by 40% by moving a pandas join into SQL", {
    source: "tutor", message_id: M3, experience_id: uid(0x201), entry_id: "entlumen",
  }),
  fact(3, "Built a data-quality checker in Python that flags bad ingest batches before they reach dashboards", {
    source: "resume", resume_id: MASTER_RESUME_ID, bullet_id: "bulletl1", entry_id: "entlumen", experience_id: uid(0x201),
  }),
  fact(4, "Wrote unit tests for the billing service, raising coverage from 41% to 78%", {
    source: "resume", resume_id: MASTER_RESUME_ID, bullet_id: "bulletl3", entry_id: "entlumen", experience_id: uid(0x201),
  }),
  fact(5, "Knows Python, SQL, pandas, React, and PostgreSQL", { source: "manual" }),
  fact(6, "Built offline map caching for a hiking route planner", {
    source: "manual", experience_id: uid(0x202), entry_id: "enttrail",
  }),
  fact(7, "Led a 4-person team building an autonomous rover for the regional robotics competition", {
    source: "manual", experience_id: uid(0x203), entry_id: "entrobo1",
  }),
  fact(8, "Tutored calculus for about 20 students a week as a volunteer", {
    source: "tutor", message_id: M5, experience_id: uid(0x205),
  }),
  fact(9, "Prefers backend and data work over frontend", { source: "tutor", message_id: M1 }),
  fact(10, "Dean's List, Fall 2024 and Spring 2025", { source: "manual", experience_id: uid(0x204) }),
  fact(11, "Cut p99 latency by [N]% on the billing API", {
    source: "resume", resume_id: MASTER_RESUME_ID, entry_id: "entlumen", experience_id: uid(0x201), active: false,
  }),
];

export const FIXTURE_SAVED_BULLETS: SavedBullet[] = [
  {
    id: uid(0x401), experience_id: uid(0x202),
    text: "Added a sync conflict resolver so offline edits merge without losing data", created_at: UPDATED,
  },
  {
    id: uid(0x402), experience_id: uid(0x205),
    text: "Explained limits and derivatives with worked examples to first-year students", created_at: UPDATED,
  },
];

export const FIXTURE_PRIORITIES: TutorPriorities = {
  strengths: ["The Lumen ETL bullet names a tool and a result", "Clear progression from coursework to an internship"],
  gaps: ["Project and tutoring bullets don't show outcomes", "No summary that points at a target role"],
  weakest_bullet_ids: ["bulletr1", "bulletp1"],
  opener_strength: "The Lumen ETL bullet names a tool and a result.",
};

export const FIXTURE_PROFILE: TutorProfile = {
  summary:
    "CS junior at UW aiming for summer data or backend internships. Strongest on concrete data work; wants to show outcomes from projects and tutoring.",
  goals: ["Data engineering internship", "Backend software engineering internship, Seattle or remote"],
  avoid: ["The retail job from high school"],
  skills: ["Python", "SQL", "pandas", "React", "PostgreSQL"],
  settings: { brutal: false, nudges: "low" },
  priorities: FIXTURE_PRIORITIES,
  data_consent: false,
  onboarded_at: "2026-11-12T17:45:00.000Z",
};

export const FIXTURE_MEMORY: Memory = {
  profile: FIXTURE_PROFILE,
  experiences: FIXTURE_EXPERIENCES,
  facts: FIXTURE_FACTS,
  saved_bullets: FIXTURE_SAVED_BULLETS,
};

// ---------------------------------------------------------------------------------------------------------------
// The thread. Six messages; together they contain every action type (save_fact, update_fact, link_fact,
// create_experience, propose_edit, show_examples, ask_question, set_goal).

const at = (minute: number) => `2026-11-12T18:${String(minute).padStart(2, "0")}:00.000Z`;

/** The first-run opener returned by POST /api/tutor/onboard. */
/** A message as written: its actions are bare, and `wrap` gives each one its stable id and applied result. */
type RawMessage = Omit<TutorMessage, "actions"> & { actions: TutorAction[] };

const RAW_OPENER: RawMessage = {
  id: uid(0x100),
  role: "assistant",
  content:
    "Your Lumen ETL bullet is the strongest line on the page: it names a tool and a result. Would you like to start with your internship bullets, or talk about the roles you're aiming for?",
  actions: [
    {
      type: "ask_question",
      question: "Where should we start?",
      chips: ["Start with my internship", "Talk about my goals", "Show me a strong example"],
    },
  ],
  created_at: at(0),
};

const RAW_THREAD: RawMessage[] = [
  {
    id: M1,
    role: "user",
    content: "I'm a junior CS major looking for summer data or backend internships. I'm not sure where to start.",
    actions: [],
    created_at: at(1),
  },
  {
    id: uid(0x102),
    role: "assistant",
    content:
      "Good, that's a clear target. I've noted it. Your Lumen internship is the strongest thing you have, so we can start there. Want to talk about that role, or about the internship you're aiming for?",
    actions: [
      { type: "save_fact", text: FIXTURE_FACTS[0].text },
      { type: "set_goal", goals: FIXTURE_PROFILE.goals },
      {
        type: "ask_question",
        question: "Want to start with the Lumen bullets?",
        chips: ["Start with Lumen", "Show all my experience"],
      },
    ],
    created_at: at(2),
  },
  {
    id: M3,
    role: "user",
    content: "Actually the ETL speedup was 40%, not 35%. I rechecked the job history.",
    actions: [],
    created_at: at(3),
  },
  {
    id: uid(0x104),
    role: "assistant",
    content:
      "Thanks for checking. I've corrected it. The bullet can also say what the join was, so a reader sees the technical choice.",
    actions: [
      { type: "update_fact", fact_id: FIXTURE_FACTS[1].id, text: FIXTURE_FACTS[1].text },
      { type: "link_fact", fact_id: FIXTURE_FACTS[1].id, experience_id: uid(0x201) },
      {
        type: "propose_edit",
        bullet_id: "bulletl2",
        before: "Sped up the nightly ETL job by rewriting a pandas join",
        after: "Cut nightly ETL runtime by 40% by moving a pandas join into SQL",
        why: "It leads with the result and states the number your fact backs (40%, not 35%).",
        sources: [{ kind: "fact", fact_id: FIXTURE_FACTS[1].id }],
      },
    ],
    created_at: at(4),
  },
  {
    id: M5,
    role: "user",
    content: "I also tutored calculus as a volunteer for two years. It's not on my resume because it isn't a job.",
    actions: [],
    created_at: at(5),
  },
  {
    id: uid(0x106),
    role: "assistant",
    content:
      "That's worth adding. Volunteer teaching shows the same skill as the robotics lead role. I've kept it off the one-pager for now and saved it under your experience.",
    actions: [
      {
        type: "create_experience",
        kind: "other",
        title: "Volunteer math tutor",
        org: "Community learning center",
        dates: "2023 – 2025",
      },
      {
        type: "show_examples",
        topic: "How a strong data bullet names the outcome",
        bullets: [
          "Cut nightly ETL runtime 40% by moving a pandas join into SQL, saving about 90 minutes of compute a night",
          "Built a data-quality checker that caught bad ingest batches before they reached 12 dashboards",
        ],
        for_bullet_id: "bulletl1",
      },
    ],
    created_at: at(6),
  },
];

/** A bare action as its stored result: save and update carry what the store returned (as a live save does). */
function resultFor(id: string, action: TutorAction): TutorActionResult {
  if (action.type === "save_fact") return { id, action, applied: { fact: FIXTURE_FACTS[0] } };
  if (action.type === "update_fact") {
    return { id, action, applied: { fact: FIXTURE_FACTS[1], previous_text: "Cut nightly ETL runtime by 35%" } };
  }
  return { id, action };
}

const wrap = (m: RawMessage): TutorMessage => ({ ...m, actions: m.actions.map((a, i) => resultFor(`${m.id}:${i}`, a)) });

export const FIXTURE_OPENER: TutorMessage = wrap(RAW_OPENER);
export const FIXTURE_THREAD: TutorMessage[] = RAW_THREAD.map(wrap);

/** One validated action as the message route streams it (the stub sends this one). */
export const FIXTURE_ACTION_RESULT: TutorActionResult = {
  id: `${M1}:0`,
  action: RAW_THREAD[1].actions[0],
  applied: { fact: FIXTURE_FACTS[0] },
};

/** Every action type once, for tests that check each schema and validator. */
export const FIXTURE_ACTIONS: TutorAction[] = RAW_THREAD.flatMap((m) => m.actions);
