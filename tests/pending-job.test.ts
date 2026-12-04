import { describe, expect, it } from "vitest";
import { addedOn } from "@/lib/addJob";
import { CLOSED_MESSAGE, LISTING_MESSAGE } from "@/lib/fetch-job";
import { jobLabel } from "@/lib/jobLabel";
import { failureFromIntake, settle, type IntakeOk, type PendingJob } from "@/lib/pendingJob";
import { GENERIC_MESSAGE } from "@/lib/api";

const LINK = "https://jobs.example.com/acme/roles/42";
const CREATED = "2026-03-05T12:00:00Z";

describe("failureFromIntake", () => {
  it("a duplicate names the day it was added and keeps the existing job", () => {
    const dup = { id: "job-1", created_at: CREATED };
    const f = failureFromIntake({ error: "You already added this job.", duplicate: dup }, { url: LINK });
    expect(f).toEqual({
      kind: "duplicate",
      heading: "Already on your list",
      message: `You added this job on ${addedOn(CREATED)}.`,
      dup,
    });
  });

  it("a duplicate with an unreadable date falls back to a plain sentence", () => {
    const f = failureFromIntake({ duplicate: { id: "job-1", created_at: "not a date" } }, { text: "x" });
    expect(f.kind).toBe("duplicate");
    expect(f.message).toBe("You already added this job.");
  });

  it("a listing uses the listing heading and the server's message", () => {
    const f = failureFromIntake({ error: LISTING_MESSAGE, closed: true, listing: true }, { url: LINK });
    expect(f).toEqual({
      kind: "listing",
      heading: "That link is a list of jobs",
      message: LISTING_MESSAGE,
    });
  });

  it("a closed posting uses the closed heading and the server's message", () => {
    const f = failureFromIntake({ error: CLOSED_MESSAGE, closed: true }, { url: LINK });
    expect(f).toEqual({ kind: "closed", heading: "This posting is closed", message: CLOSED_MESSAGE });
  });

  it("a paste-only site asks for the description and keeps the link", () => {
    const f = failureFromIntake({ error: "LinkedIn postings can't be read.", pasteOnly: "LinkedIn" }, { url: LINK });
    expect(f).toEqual({
      kind: "pasteOnly",
      heading: "LinkedIn needs a login",
      message: "Copy the job description from the posting and paste it below. The link is kept.",
      site: "LinkedIn",
      link: LINK,
    });
  });

  it("a bare link that cannot be read is unreadable, with the link kept", () => {
    const f = failureFromIntake(
      { error: "Couldn't read that page. Paste the job description and keep the link.", unreadable: true },
      { url: LINK },
    );
    expect(f).toEqual({
      kind: "unreadable",
      heading: "Couldn't read this page",
      message: "Couldn't read that page. Paste the job description and keep the link.",
      link: LINK,
    });
  });

  it("a link with a pasted description that fails with a plain error is other, not unreadable", () => {
    const f = failureFromIntake({ error: "Something broke." }, { url: LINK, text: "Role text" });
    expect(f).toEqual({ kind: "other", heading: "Something went wrong", message: "Something broke." });
  });

  it("a bare link that fails for another reason (signed out, network, server) is other, not unreadable", () => {
    const f = failureFromIntake({ error: "You're signed out." }, { url: LINK });
    expect(f).toEqual({ kind: "other", heading: "Something went wrong", message: "You're signed out." });
  });

  it("a failure with no message falls back to the generic message", () => {
    const f = failureFromIntake({}, { text: "Role text" });
    expect(f).toEqual({ kind: "other", heading: "Something went wrong", message: GENERIC_MESSAGE });
  });
});

describe("settle", () => {
  const adding = (key = "k1"): PendingJob => ({ key, body: { url: LINK }, status: "adding" });

  it("a stale answer returns the same reference and changes nothing", () => {
    const current = adding("k2");
    const out = settle(current, "k1", { data: { id: "9", company: "Acme", title: "Analyst" } });
    expect(out).toBe(current);
  });

  it("null stays null", () => {
    expect(settle(null, "k1", { error: "x" })).toBeNull();
  });

  it("a success becomes named with the job's label", () => {
    const data: IntakeOk = { id: "9", company: "Acme", title: "Analyst" };
    const out = settle(adding(), "k1", { data });
    expect(out).toEqual({
      key: "k1",
      body: { url: LINK },
      status: "named",
      id: "9",
      label: jobLabel({ company: "Acme", title: "Analyst" }),
    });
  });

  it("a failure becomes failed with the classified failure", () => {
    const out = settle(adding(), "k1", { error: CLOSED_MESSAGE, closed: true });
    expect(out).toEqual({
      key: "k1",
      body: { url: LINK },
      status: "failed",
      failure: { kind: "closed", heading: "This posting is closed", message: CLOSED_MESSAGE },
    });
  });
});

describe("fallback messages", () => {
  it("match the server's closed and listing messages", () => {
    expect(failureFromIntake({ closed: true }, { url: LINK }).message).toBe(CLOSED_MESSAGE);
    expect(failureFromIntake({ listing: true }, { url: LINK }).message).toBe(LISTING_MESSAGE);
  });
});
