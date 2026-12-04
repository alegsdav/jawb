import { describe, expect, it } from "vitest";
import { isEmptyResume, normalizeResume } from "@/lib/resume";
import {
  assertPreviewTarget,
  parseSeedArgs,
  PRODUCTION_PROJECT_REF,
  projectRef,
  seed,
  seedRows,
  type SeedClient,
} from "../scripts/seed-preview";

const PREVIEW_URL = "https://abcdefghijklmnopqrst.supabase.co";
const NOW = new Date("2026-12-04T12:00:00Z");

type User = { id: string; email?: string; app_metadata?: Record<string, unknown> };

function fakeClient(options: { users?: User[]; deleteErrors?: Record<string, string>; insertErrors?: Record<string, string> } = {}) {
  const calls: string[] = [];
  const users: User[] = options.users ?? [];
  const client: SeedClient = {
    auth: {
      admin: {
        listUsers: async ({ page, perPage }) => {
          calls.push(`listUsers:${page}`);
          return { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null };
        },
        createUser: async (attrs) => {
          calls.push("createUser");
          const user: User = { id: "new-user", email: attrs.email, app_metadata: attrs.app_metadata };
          users.push(user);
          return { data: { user }, error: null };
        },
        updateUserById: async (id, attrs) => {
          calls.push(`updateUserById:${id}`);
          const user = users.find((u) => u.id === id) ?? null;
          if (user) user.app_metadata = attrs.app_metadata;
          return { data: { user }, error: null };
        },
      },
    },
    from: (table) => ({
      delete: () => ({
        eq: (column, value) => {
          calls.push(`delete:${table}:${column}=${value}`);
          const message = options.deleteErrors?.[table];
          return Promise.resolve({ error: message ? { message } : null });
        },
      }),
      insert: (rows) => {
        calls.push(`insert:${table}:${rows.length}`);
        const message = options.insertErrors?.[table];
        return Promise.resolve({ error: message ? { message } : null });
      },
    }),
  };
  return { client, calls, users };
}

describe("projectRef", () => {
  it("returns the first label of a Supabase URL", () => {
    expect(projectRef(PREVIEW_URL)).toBe("abcdefghijklmnopqrst");
  });

  it("lowercases an uppercase host", () => {
    expect(projectRef("https://ABCDEFGHIJKLMNOPQRST.SUPABASE.CO")).toBe("abcdefghijklmnopqrst");
  });

  it("throws for a URL that is not a Supabase project", () => {
    expect(() => projectRef("https://example.com")).toThrow(
      "NEXT_PUBLIC_SUPABASE_URL isn't a Supabase project URL.",
    );
  });

  it("throws for garbage", () => {
    expect(() => projectRef("not a url")).toThrow("NEXT_PUBLIC_SUPABASE_URL isn't a Supabase project URL.");
  });
});

describe("parseSeedArgs", () => {
  it("throws without --preview", () => {
    expect(() => parseSeedArgs([], {})).toThrow("Pass --preview to confirm this is the Preview project.");
  });

  it("uses the default email and password", () => {
    expect(parseSeedArgs(["--preview"], {})).toEqual({
      email: "testalegs+claudetest@gmail.com",
      password: "Helloworld",
      resetExisting: false,
    });
  });

  it("takes --email and --password", () => {
    expect(parseSeedArgs(["--preview", "--email", "a@b.co", "--password", "secret1"], {})).toEqual({
      email: "a@b.co",
      password: "secret1",
      resetExisting: false,
    });
  });

  it("takes --reset-existing", () => {
    expect(parseSeedArgs(["--preview", "--reset-existing"], {}).resetExisting).toBe(true);
  });

  it("takes a --password value that starts with --", () => {
    expect(parseSeedArgs(["--preview", "--password", "--secret99"], {}).password).toBe("--secret99");
  });

  it("uses SEED_PASSWORD when no password flag is given", () => {
    expect(parseSeedArgs(["--preview"], { SEED_PASSWORD: "fromenv1" }).password).toBe("fromenv1");
  });

  it("throws for a password shorter than 6 characters", () => {
    expect(() => parseSeedArgs(["--preview", "--password", "abc"], {})).toThrow(
      "The password must be at least 6 characters.",
    );
  });

  it("throws for a flag with no value", () => {
    expect(() => parseSeedArgs(["--preview", "--email"], {})).toThrow("--email needs a value.");
  });

  it("throws for an unknown argument", () => {
    expect(() => parseSeedArgs(["--preview", "--force"], {})).toThrow("Unknown argument: --force");
  });
});

describe("assertPreviewTarget", () => {
  it("refuses the production project", () => {
    expect(() => assertPreviewTarget(`https://${PRODUCTION_PROJECT_REF}.supabase.co`, {})).toThrow(
      "That is the production project. The seed script only runs against Preview.",
    );
  });

  it("refuses to run when PRODUCTION_SUPABASE_URL can't be read", () => {
    expect(() => assertPreviewTarget(PREVIEW_URL, { PRODUCTION_SUPABASE_URL: "not a url" })).toThrow(
      "can't rule out production",
    );
  });

  it("refuses to run when PRODUCTION_SUPABASE_URL is a custom domain", () => {
    expect(() => assertPreviewTarget(PREVIEW_URL, { PRODUCTION_SUPABASE_URL: "https://api.jawb.app" })).toThrow(
      "can't rule out production",
    );
  });

  it("refuses a project that matches PRODUCTION_SUPABASE_URL", () => {
    expect(() =>
      assertPreviewTarget(PREVIEW_URL, { PRODUCTION_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co" }),
    ).toThrow("That is the production project.");
  });

  it("returns the ref for another project", () => {
    expect(assertPreviewTarget(PREVIEW_URL, { PRODUCTION_SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF}.supabase.co` })).toBe(
      "abcdefghijklmnopqrst",
    );
  });
});

describe("seedRows", () => {
  it("makes four jobs with one of each status", () => {
    const { jobs } = seedRows("user-1", NOW);
    expect(jobs.map((j) => j.status)).toEqual(["to_apply", "applied", "interview", "rejected"]);
  });

  it("sets date_applied relative to now", () => {
    const { jobs } = seedRows("user-1", NOW);
    expect(jobs.map((j) => j.date_applied)).toEqual([undefined, "2026-11-27", "2026-11-20", "2026-11-04"]);
  });

  it("marks only the interview job as reached_interview", () => {
    const { jobs } = seedRows("user-1", NOW);
    expect(jobs.map((j) => j.reached_interview)).toEqual([undefined, undefined, true, false]);
  });

  it("gives every row the user id", () => {
    const { master, jobs, facts } = seedRows("user-1", NOW);
    for (const row of [master, ...jobs, ...facts]) expect(row.user_id).toBe("user-1");
  });

  it("builds a master resume the app reads as non-empty with EDUCATION and EXPERIENCE", () => {
    const { master } = seedRows("user-1", NOW);
    const resume = normalizeResume(master.content);
    expect(isEmptyResume(resume)).toBe(false);
    const titles = resume.sections.map((s) => s.title);
    expect(titles).toContain("EDUCATION");
    expect(titles).toContain("EXPERIENCE");
  });

  it("makes five manual, active facts", () => {
    const { facts } = seedRows("user-1", NOW);
    expect(facts).toHaveLength(5);
    expect(facts.every((f) => f.source === "manual" && f.active === true)).toBe(true);
  });
});

describe("seed", () => {
  const args = { email: "Test@Example.com", password: "secret1", resetExisting: false };
  const seeded = { invited: true, seed: true };

  it("creates the user when no account matches", async () => {
    const { client, calls, users } = fakeClient();
    const result = await seed(client, args, NOW);
    expect(result).toEqual({ userId: "new-user", created: true });
    expect(users[0]).toMatchObject({ email: "Test@Example.com", app_metadata: seeded });
    expect(calls.some((c) => c.startsWith("updateUserById"))).toBe(false);
  });

  it("updates the existing user, matching the email case-insensitively", async () => {
    const { client, calls, users } = fakeClient({
      users: [{ id: "u1", email: "test@example.COM", app_metadata: { provider: "email", seed: true } }],
    });
    const result = await seed(client, args, NOW);
    expect(result).toEqual({ userId: "u1", created: false });
    expect(calls).not.toContain("createUser");
    expect(users[0].app_metadata).toEqual({ provider: "email", ...seeded });
  });

  it("refuses an existing account the script didn't make, before touching it", async () => {
    const { client, calls } = fakeClient({ users: [{ id: "u1", email: "test@example.com", app_metadata: {} }] });
    await expect(seed(client, args, NOW)).rejects.toThrow(/wasn't made by this script/);
    expect(calls.filter((c) => !c.startsWith("listUsers"))).toEqual([]);
  });

  it("resets an account the script didn't make when --reset-existing is passed", async () => {
    const { client } = fakeClient({ users: [{ id: "u1", email: "test@example.com" }] });
    await expect(seed(client, { ...args, resetExisting: true }, NOW)).resolves.toEqual({ userId: "u1", created: false });
  });

  it("resets the default test account even without the seed marker", async () => {
    const { client } = fakeClient({ users: [{ id: "u1", email: "testalegs+claudetest@gmail.com" }] });
    const defaults = { email: "testalegs+claudetest@gmail.com", password: "secret1", resetExisting: false };
    await expect(seed(client, defaults, NOW)).resolves.toEqual({ userId: "u1", created: false });
  });

  it("pages through listUsers until a short page", async () => {
    const filler = Array.from({ length: 1000 }, (_, i) => ({ id: `f${i}`, email: `x${i}@example.com` }));
    const { client, calls } = fakeClient({
      users: [...filler, { id: "u2", email: "test@example.com", app_metadata: { seed: true } }],
    });
    const result = await seed(client, args, NOW);
    expect(result).toEqual({ userId: "u2", created: false });
    expect(calls).toContain("listUsers:2");
  });

  it("clears facts, jobs and resumes for the user, then inserts resumes, jobs and facts", async () => {
    const { client, calls } = fakeClient({ users: [{ id: "u1", email: "test@example.com", app_metadata: { seed: true } }] });
    await seed(client, args, NOW);
    expect(calls.filter((c) => !c.startsWith("listUsers"))).toEqual([
      "updateUserById:u1",
      "delete:facts:user_id=u1",
      "delete:jobs:user_id=u1",
      "delete:resumes:user_id=u1",
      "insert:resumes:1",
      "insert:jobs:4",
      "insert:facts:5",
    ]);
  });

  it("rejects with a message naming the table when an insert fails", async () => {
    const { client } = fakeClient({ insertErrors: { jobs: "relation does not exist" } });
    await expect(seed(client, args, NOW)).rejects.toThrow(/insert into jobs: relation does not exist/);
  });

  it("rejects with a message naming the table when a delete fails", async () => {
    const { client } = fakeClient({ deleteErrors: { facts: "permission denied" } });
    await expect(seed(client, args, NOW)).rejects.toThrow(/reset facts: permission denied/);
  });
});
