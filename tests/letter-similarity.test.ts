import { describe, expect, it } from "vitest";
import { closestLetter, letterSimilarity, SIMILAR_THRESHOLD } from "@/lib/letterSimilarity";

const BODY = `I spent two summers building data pipelines for a regional logistics company and cut the nightly report from six hours to forty minutes. That work taught me to measure a change before I trust it and to explain the result to people who never read SQL.

Acme's graduate program looks for analysts who move between code and the business questions behind it. I want to work on the team that sets pricing models, where a small gain in forecasting shows up on the revenue line within a quarter.

I would welcome a conversation about the role and can start in June.`;

const letter = (company: string, body = BODY) => `Dear Hiring Manager,\n\n${body.replaceAll("Acme", company)}\n\nSincerely,\nAnn Student`;

const OTHER_BODY = `Your recruiting team mentioned the field engineering rotation at a warehouse automation firm. I have wired sensors to a conveyor prototype, written the controller logs analysis that found a jam pattern, and presented the fix to two shift leads who were skeptical at first.

Field work suits me because I like being the person who can read a schematic and also talk to the night crew. I would bring that habit of checking the floor before trusting the dashboard.

Thank you for considering my application. I am free for interviews on weekdays.`;

const OTHER = `Dear Team,\n\n${OTHER_BODY}\n\nBest,\nAnn`;

describe("letterSimilarity", () => {
  it("scores a letter with only the company swapped at 0.8 or more", () => {
    const score = letterSimilarity(letter("Acme"), letter("Globex"), ["Acme", "Globex"]);
    expect(score).toBeGreaterThanOrEqual(0.8);
  });

  it("scores two genuinely different letters below 0.2", () => {
    expect(letterSimilarity(letter("Acme"), OTHER, ["Acme", "Warehouse"])).toBeLessThan(0.2);
  });

  it("lands between 0 and the swapped case when one paragraph is reused and two are rewritten", () => {
    const paragraphs = BODY.split("\n\n");
    const mixed = [paragraphs[0], OTHER_BODY.split("\n\n")[0], OTHER_BODY.split("\n\n")[1]].join("\n\n");
    const score = letterSimilarity(letter("Acme"), `Dear Team,\n\n${mixed}\n\nBest,\nAnn`, ["Acme"]);
    expect(score).toBeGreaterThan(0.05);
    expect(score).toBeLessThan(0.6);
  });

  it("scores letters under 40 words as 0", () => {
    const short = "Dear Team,\n\nThanks for reading my note about the role.\n\nSincerely,\nAnn";
    expect(letterSimilarity(short, short, [])).toBe(0);
  });

  it("ignores the salutation, the sign-off and placeholders", () => {
    const plain = letter("Acme");
    const dressed = `Dear [Hiring Manager],\n\n${BODY.replaceAll("Acme", "Acme")}\n\nBest regards,\nBen [Surname]`;
    expect(letterSimilarity(plain, dressed, ["Acme"])).toBeGreaterThanOrEqual(0.99);
    const withPlaceholder = BODY.replace("forty minutes", "[X minutes]");
    expect(letterSimilarity(BODY, withPlaceholder, [])).toBeGreaterThanOrEqual(0.9);
  });

  it("is 0 when either side is empty", () => {
    expect(letterSimilarity("", letter("Acme"), ["Acme"])).toBe(0);
  });
});

describe("closestLetter", () => {
  const others = (cover: string | null) => [
    { job_id: "b", company: "Globex", title: "Analyst Intern", cover_letter: cover },
    { job_id: "c", company: "Initech", title: "Field Engineer", cover_letter: OTHER },
  ];

  it("returns the best match at or above the threshold, with its company and title", () => {
    const found = closestLetter(letter("Acme"), others(letter("Globex")), ["Acme", "Analyst Intern"]);
    expect(found).not.toBeNull();
    expect(found?.job_id).toBe("b");
    expect(found?.company).toBe("Globex");
    expect(found?.title).toBe("Analyst Intern");
    expect(found?.score).toBeGreaterThanOrEqual(SIMILAR_THRESHOLD);
  });

  it("returns null when no other letter reaches the threshold", () => {
    const unrelated = `Dear Team,\n\nWe are a seed-stage studio building tools for small farms, and I want to help with our sales operations this summer.\n\nSincerely,\nAnn`;
    expect(closestLetter(unrelated, others(null), ["Acme"])).toBeNull();
    expect(closestLetter(letter("Acme"), [{ job_id: "d", company: "Umbrella", title: "Intern", cover_letter: "Dear X,\n\nWords here.\n\nSincerely,\nAnn" }], ["Acme"])).toBeNull();
  });

  it("skips empty and null letters", () => {
    const found = closestLetter(letter("Acme"), others(null), ["Acme"]);
    expect(found).toBeNull();
    const blank = closestLetter(letter("Acme"), [{ job_id: "e", company: "Hooli", title: "Intern", cover_letter: "   " }], ["Acme"]);
    expect(blank).toBeNull();
  });
});

describe("sign-off stripping", () => {
  it("keeps a closing paragraph that starts with a sign-off word", () => {
    const closing = "Thank you for reading about the pipeline work and the conveyor sensors I described above in detail.";
    const a = `Dear Team,\n\n${OTHER_BODY}\n\n${closing}\n\nBest regards, Ann`;
    const b = `Dear Team,\n\n${BODY}\n\n${closing}\n\nBest regards, Ann`;
    const withoutClosing = letterSimilarity(`${OTHER_BODY}`, `${BODY}`, []);
    expect(letterSimilarity(a, b, [])).toBeGreaterThan(withoutClosing);
  });
});
