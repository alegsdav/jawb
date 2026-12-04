import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

export const PRODUCTION_PROJECT_REF = "qrylhqlbmackwbudyrvs";

const DEFAULT_EMAIL = "testalegs+claudetest@gmail.com";
const DEFAULT_PASSWORD = "Helloworld";
const SUPABASE_HOST_SUFFIX = ".supabase.co";
const USER_PAGE_SIZE = 1000;
const DAY_MS = 86400000;

type Row = Record<string, unknown>;
type JobStatus = "to_apply" | "applied" | "interview" | "rejected";
type AuthUser = { id: string; email?: string; app_metadata?: Record<string, unknown> };
type AdminResult<T> = Promise<{ data: T; error: { message: string } | null }>;
type TableResult = PromiseLike<{ error: { message: string } | null }>;

export type SeedArgs = { email: string; password: string; resetExisting: boolean };

export type SeedClient = {
  auth: {
    admin: {
      listUsers(params: { page: number; perPage: number }): AdminResult<{ users: AuthUser[] }>;
      createUser(attrs: {
        email: string;
        password: string;
        email_confirm: boolean;
        app_metadata: Record<string, unknown>;
      }): AdminResult<{ user: AuthUser | null }>;
      updateUserById(
        id: string,
        attrs: { password: string; email_confirm: boolean; app_metadata: Record<string, unknown> },
      ): AdminResult<{ user: AuthUser | null }>;
    };
  };
  from(table: string): {
    delete(): { eq(column: string, value: string): TableResult };
    insert(rows: Row[]): TableResult;
  };
};

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function projectRef(url: string): string {
  const host = hostOf(url);
  if (!host || !host.endsWith(SUPABASE_HOST_SUFFIX)) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL isn't a Supabase project URL.");
  }
  return host.split(".")[0];
}

export function parseSeedArgs(argv: string[], env: Record<string, string | undefined>): SeedArgs {
  if (!argv.includes("--preview")) throw new Error("Pass --preview to confirm this is the Preview project.");
  let email = DEFAULT_EMAIL;
  let password = env.SEED_PASSWORD || DEFAULT_PASSWORD;
  let resetExisting = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--preview") continue;
    if (arg === "--reset-existing") {
      resetExisting = true;
      continue;
    }
    if (arg === "--email" || arg === "--password") {
      const value = argv[i + 1];
      if (value === undefined || (arg === "--email" && value.startsWith("--"))) throw new Error(`${arg} needs a value.`);
      if (arg === "--email") email = value;
      else password = value;
      i++;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (password.length < 6) throw new Error("The password must be at least 6 characters.");
  return { email, password, resetExisting };
}

export function assertPreviewTarget(url: string, env: Record<string, string | undefined>): string {
  const ref = projectRef(url);
  const productionUrl = env.PRODUCTION_SUPABASE_URL;
  let productionRef: string | null = null;
  if (productionUrl) {
    try {
      productionRef = projectRef(productionUrl);
    } catch {
      throw new Error("PRODUCTION_SUPABASE_URL isn't a https://<ref>.supabase.co URL, so the seed script can't rule out production.");
    }
  }
  const productionMatches = productionRef === ref;
  if (ref === PRODUCTION_PROJECT_REF || productionMatches) {
    throw new Error("That is the production project. The seed script only runs against Preview.");
  }
  return ref;
}

function isoDaysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
}

function resumeContent() {
  return {
    version: 2,
    header: {
      name: "Sam Rivera",
      contact: "Boston, MA • sam.rivera@example.com • (555) 010-0142",
    },
    sections: [
      {
        id: "s-edu",
        title: "EDUCATION",
        items: [
          {
            id: "i-edu-1",
            title: "Riverside State University",
            subtitle: "B.S. in Computer Science",
            location: "Boston, MA",
            dates: "Sep 2022 – May 2026",
            bullets: [
              { id: "b-edu-1-1", text: "GPA 3.7 / 4.0, Dean's List for six semesters" },
              { id: "b-edu-1-2", text: "Coursework in databases, distributed systems and operating systems" },
            ],
          },
        ],
      },
      {
        id: "s-exp",
        title: "EXPERIENCE",
        items: [
          {
            id: "i-exp-1",
            title: "Brightline Health",
            subtitle: "Software Engineering Intern",
            location: "Boston, MA",
            dates: "Jun 2025 – Aug 2025",
            bullets: [
              { id: "b-exp-1-1", text: "Built a patient-scheduling API in TypeScript and Node.js that cut average booking time from 6 minutes to 90 seconds" },
              { id: "b-exp-1-2", text: "Wrote 140 unit and integration tests, raising coverage of the scheduling module from 48% to 91%" },
              { id: "b-exp-1-3", text: "Shipped a React intake form for insurance details, used by 12 front-desk staff across 3 clinics" },
            ],
          },
          {
            id: "i-exp-2",
            title: "University Information Technology",
            subtitle: "Help Desk Technician",
            location: "Boston, MA",
            dates: "Sep 2023 – May 2025",
            bullets: [
              { id: "b-exp-2-1", text: "Resolved about 25 support tickets a day by email, phone and in person, with a 94% first-contact resolution rate" },
              { id: "b-exp-2-2", text: "Wrote 3 how-to guides on VPN setup and password resets that cut repeat tickets by 30% in one term" },
              { id: "b-exp-2-3", text: "Trained and supervised 4 student technicians on the ticketing system and escalation rules" },
            ],
          },
        ],
      },
      {
        id: "s-proj",
        title: "PROJECTS",
        items: [
          {
            id: "i-proj-1",
            title: "Course Planner",
            subtitle: "Personal project, React and PostgreSQL",
            location: "",
            dates: "2025",
            bullets: [
              { id: "b-proj-1-1", text: "Built a web app that checks degree requirements against a student's transcript, used by more than 200 students in its first term" },
              { id: "b-proj-1-2", text: "Designed the PostgreSQL schema and a prerequisite rules engine covered by 60 unit tests" },
            ],
          },
        ],
      },
      {
        id: "s-skills",
        title: "SKILLS",
        items: [
          {
            id: "i-skills-1",
            title: "Skills",
            subtitle: "",
            location: "",
            dates: "",
            bullets: [
              { id: "b-skills-1", text: "Languages: TypeScript, JavaScript, Python, SQL, Java. Tools: React, Node.js, PostgreSQL, Git, Docker" },
            ],
          },
        ],
      },
    ],
  };
}

const JOB_SEEDS: {
  company: string;
  title: string;
  location: string;
  slug: string;
  status: JobStatus;
  daysAgo?: number;
  reachedInterview?: boolean;
  paragraphs: string[];
}[] = [
  {
    company: "Northwind Analytics",
    title: "Junior Data Engineer",
    location: "Boston, MA (hybrid)",
    slug: "junior-data-engineer",
    status: "to_apply",
    paragraphs: [
      "Northwind Analytics builds the data pipelines that power reporting for regional hospitals and clinics. As a Junior Data Engineer, you will work with the platform team to build and maintain the batch jobs that load patient-flow data into our warehouse, and you will help make those jobs faster and easier to trust.",
      "Responsibilities include writing SQL transformations and Python ingestion scripts, adding data quality checks that catch bad records before they reach dashboards, documenting pipelines so analysts can find them, and joining the on-call rotation for pipeline failures with support from senior engineers. You will also review pull requests from teammates and help retire jobs we no longer need.",
      "Qualifications: a bachelor's degree in computer science or a related field, or equivalent project experience; solid SQL and at least one year of Python; familiarity with Git and the command line; and curiosity about how data moves through a system. Experience with dbt, Airflow or a cloud warehouse is a plus but not required. We value clear written updates and careful work over speed.",
      "Benefits include health coverage, a retirement match and a learning budget for certifications and conferences.",
    ],
  },
  {
    company: "Harbor Logistics",
    title: "Software Engineer I",
    location: "Remote (US)",
    slug: "software-engineer-i",
    status: "applied",
    daysAgo: 7,
    paragraphs: [
      "Harbor Logistics runs freight routing software for mid-sized carriers across the United States. The Software Engineer I role joins the dispatch team, which owns the web application that drivers and dispatchers use every day. You will ship features end to end, from the API to the React screens, with guidance from engineers who have been on the team for several years.",
      "Day to day you will write TypeScript for Node.js services and the React front end, add automated tests for the code you change, fix bugs reported by customer support, and take part in code reviews and sprint planning. You will also measure how the app performs for dispatchers during busy morning hours and suggest improvements.",
      "Qualifications: one to two years of professional or internship experience building web applications, or a strong portfolio of shipped projects; working knowledge of TypeScript, React and SQL; comfort reading unfamiliar code; and clear communication across time zones. Experience with logistics or operations software is a plus.",
      "This is a fully remote role for candidates who can work US Eastern to Pacific hours. Benefits include health coverage and four weeks of paid leave.",
    ],
  },
  {
    company: "Lumen Labs",
    title: "Full-Stack Developer",
    location: "Cambridge, MA (hybrid)",
    slug: "full-stack-developer",
    status: "interview",
    daysAgo: 14,
    reachedInterview: true,
    paragraphs: [
      "Lumen Labs makes tools that help research teams organize experiments and share results. We are hiring a Full-Stack Developer to build the workspace where scientists design studies, upload data and review findings. The work spans a Python API, a PostgreSQL database and a React interface that many users see every day.",
      "You will design new features with the product team, build them end to end, and keep existing ones reliable. Typical projects include a dashboard that compares experiment runs, import tools for common lab data formats, and permissions that let collaborators edit or only view a study. You will write tests, review code and help improve our deployment pipeline.",
      "Qualifications: experience building and shipping full-stack features in a production app; comfort with Python or TypeScript on the backend and React on the front end; a good understanding of relational databases and efficient queries; and an interest in scientific work. A degree in a technical field helps but is not required.",
      "We work a hybrid schedule, with three days a week in our Cambridge office. Benefits include health and dental coverage, equity and a yearly training budget.",
    ],
  },
  {
    company: "Cedar Bank Technology",
    title: "Frontend Engineer",
    location: "Boston, MA",
    slug: "frontend-engineer",
    status: "rejected",
    daysAgo: 30,
    reachedInterview: false,
    paragraphs: [
      "Cedar Bank Technology builds the online banking screens used by community banks in New England. As a Frontend Engineer you will work on the account, payments and statement views that customers use every week, with a strong focus on accessibility and clear error messages.",
      "You will build reusable components in React and TypeScript, write tests for critical flows such as bill payment, work with designers on new layouts, and help the team meet accessibility standards such as WCAG 2.1 AA. You will also take part in security reviews and keep third-party dependencies current.",
      "Qualifications: two or more years of frontend experience in a regulated or high-traffic environment; strong knowledge of React, CSS and modern browser APIs; experience testing components and user flows; and a working understanding of accessibility. Familiarity with financial products is a plus.",
      "Benefits include a hybrid schedule, health coverage, a retirement plan with an employer match and a home internet stipend.",
    ],
  },
];

function jobRows(userId: string, now: Date): Row[] {
  return JOB_SEEDS.map((job) => ({
    user_id: userId,
    company: job.company,
    title: job.title,
    location: job.location,
    url: `https://example.com/jobs/${job.slug}`,
    description: job.paragraphs.join("\n\n"),
    status: job.status,
    ...(job.daysAgo === undefined ? {} : { date_applied: isoDaysAgo(now, job.daysAgo) }),
    ...(job.reachedInterview === undefined ? {} : { reached_interview: job.reachedInterview }),
  }));
}

const FACT_TEXTS = [
  "Built a patient-scheduling API in TypeScript and Node.js at Brightline Health that cut average booking time from 6 minutes to 90 seconds",
  "Wrote 140 unit and integration tests that raised coverage of the Brightline scheduling module from 48% to 91%",
  "Resolved about 25 IT support tickets a day as a help desk technician, with a 94% first-contact resolution rate",
  "Trained and supervised 4 student technicians on the university help desk ticketing system",
  "Built Course Planner, a React and PostgreSQL app that checks degree requirements and was used by more than 200 students in its first term",
];

export function seedRows(userId: string, now = new Date()) {
  const master: Row = {
    user_id: userId,
    name: "Master resume",
    is_master: true,
    content: resumeContent(),
  };
  const jobs = jobRows(userId, now);
  const facts: Row[] = FACT_TEXTS.map((text) => ({ user_id: userId, text, source: "manual", active: true }));
  return { master, jobs, facts };
}

function tableError(action: string, table: string, message: string): Error {
  return new Error(
    `Couldn't ${action} ${table}: ${message}. Were the migrations in supabase/migrations/ run on this project?`,
  );
}

async function findUser(admin: SeedClient, email: string): Promise<AuthUser | undefined> {
  const wanted = email.toLowerCase();
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: USER_PAGE_SIZE });
    if (error) throw new Error(`Couldn't list users: ${error.message}`);
    const match = data.users.find((user) => user.email?.toLowerCase() === wanted);
    if (match) return match;
    if (data.users.length < USER_PAGE_SIZE) return undefined;
  }
}

async function ensureUser(admin: SeedClient, args: SeedArgs): Promise<{ userId: string; created: boolean }> {
  const existing = await findUser(admin, args.email);
  if (existing) {
    const madeBySeed = existing.app_metadata?.seed === true || args.email.toLowerCase() === DEFAULT_EMAIL;
    if (!madeBySeed && !args.resetExisting) {
      throw new Error(
        `${args.email} already exists and wasn't made by this script. Re-running would change its password and delete its jobs, resumes and facts. Pass --reset-existing to do that anyway.`,
      );
    }
    const { error } = await admin.auth.admin.updateUserById(existing.id, {
      password: args.password,
      email_confirm: true,
      app_metadata: { ...(existing.app_metadata ?? {}), invited: true, seed: true },
    });
    if (error) throw new Error(`Couldn't update ${args.email}: ${error.message}`);
    return { userId: existing.id, created: false };
  }
  const { data, error } = await admin.auth.admin.createUser({
    email: args.email,
    password: args.password,
    email_confirm: true,
    app_metadata: { invited: true, seed: true },
  });
  if (error || !data.user) throw new Error(`Couldn't create ${args.email}: ${error?.message ?? "no user returned"}`);
  return { userId: data.user.id, created: true };
}

export async function seed(
  admin: SeedClient,
  args: SeedArgs,
  now = new Date(),
): Promise<{ userId: string; created: boolean }> {
  const { userId, created } = await ensureUser(admin, args);
  const { master, jobs, facts } = seedRows(userId, now);

  for (const table of ["facts", "jobs", "resumes"]) {
    const { error } = await admin.from(table).delete().eq("user_id", userId);
    if (error) throw tableError("reset", table, error.message);
  }

  const inserts: [string, Row[]][] = [
    ["resumes", [master]],
    ["jobs", jobs],
    ["facts", facts],
  ];
  for (const [table, rows] of inserts) {
    const { error } = await admin.from(table).insert(rows);
    if (error) throw new Error(`${tableError("insert into", table, error.message).message} The account's sample data is incomplete until a re-run succeeds.`);
  }
  return { userId, created };
}

function fail(error: unknown): never {
  console.error((error as Error).message);
  process.exit(1);
}

async function main(): Promise<void> {
  let args: SeedArgs;
  try {
    args = parseSeedArgs(process.argv.slice(2), process.env);
  } catch (error) {
    fail(error);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(
      "Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the Preview project (e.g. node --env-file=.env.preview scripts/seed-preview.ts --preview).",
    );
    process.exit(1);
  }
  let ref: string;
  try {
    ref = assertPreviewTarget(url, process.env);
  } catch (error) {
    fail(error);
  }
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as SeedClient;
  try {
    const { userId, created } = await seed(admin, args);
    const counts = seedRows(userId);
    console.error(
      `${created ? "Created" : "Updated"} ${args.email} on Supabase project ${ref}: ` +
        `1 master resume, ${counts.jobs.length} jobs, ${counts.facts.length} facts.`,
    );
  } catch (error) {
    fail(error);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
