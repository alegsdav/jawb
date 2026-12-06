import { describe, expect, it } from "vitest";
import { resumeToPromptText } from "@/lib/resume";
import { tutorResumeText } from "@/lib/tutor/prompt";
import type { Resume } from "@/lib/types";

const FIXTURE = {
  header: { name: "Ada Lovelace", contact: "London • ada@example.com" },
  sections: [
    {
      id: "secedu",
      title: "EDUCATION",
      items: [{ id: "entedu", title: "University of London", subtitle: "BSc Mathematics", location: "London", dates: "2024", bullets: [] }],
    },
    {
      id: "secexp",
      title: "EXPERIENCE",
      items: [
        {
          id: "entexp",
          title: "Analytical Engine Co",
          subtitle: "Engineer",
          location: "Remote",
          dates: "2023-2024",
          bullets: [
            { id: "bul1", text: "Built a note-taking tool for 40 users" },
            { id: "bulblank", text: "   " },
            { id: "bul2", text: "Wrote the test harness" },
          ],
        },
      ],
    },
    {
      id: "secskill",
      title: "SKILLS",
      items: [{ id: "entskill", title: "Languages", subtitle: "Python, SQL", location: "", dates: "", bullets: [] }],
    },
    {
      id: "secother",
      title: "OTHER",
      items: [
        { id: "entblank", title: "", subtitle: "", location: "", dates: "", bullets: [] },
        { id: "entnohead", title: "", subtitle: "", location: "", dates: "", bullets: [{ id: "bul3", text: "Ran the chess club" }] },
      ],
    },
    { id: "secawards", title: "AWARDS", items: [] },
  ],
} as unknown as Resume;

const PLAIN = [
  "Ada Lovelace",
  "London • ada@example.com",
  "",
  "## EDUCATION",
  "- University of London | BSc Mathematics | London | 2024",
  "",
  "## EXPERIENCE",
  "- Analytical Engine Co | Engineer | Remote | 2023-2024",
  "    [b:bul1] Built a note-taking tool for 40 users",
  "    [b:bul2] Wrote the test harness",
  "",
  "## SKILLS",
  "- Languages: Python, SQL",
  "",
  "## OTHER",
  "- (untitled entry)",
  "    [b:bul3] Ran the chess club",
  "",
  "## AWARDS",
  "",
].join("\n");

const TAGGED = [
  "Ada Lovelace",
  "London • ada@example.com",
  "",
  "## EDUCATION [s:secedu]",
  "- [e:entedu] University of London | BSc Mathematics | London | 2024",
  "",
  "## EXPERIENCE [s:secexp]",
  "- [e:entexp] Analytical Engine Co | Engineer | Remote | 2023-2024",
  "    [b:bul1] Built a note-taking tool for 40 users",
  "    [b:bul2] Wrote the test harness",
  "",
  "## SKILLS [s:secskill]",
  "- [e:entskill] Languages: Python, SQL",
  "",
  "## OTHER [s:secother]",
  "- [e:entblank] (untitled entry)",
  "- [e:entnohead] (untitled entry)",
  "    [b:bul3] Ran the chess club",
  "",
  "## AWARDS [s:secawards]",
  "",
].join("\n");

describe("the one resume-to-prompt renderer", () => {
  it("renders the plain text the job flow and the master review see, with no ids", () => {
    expect(resumeToPromptText(FIXTURE)).toBe(PLAIN);
  });

  it("renders the tagged text the tutor sees, with section, entry and bullet ids", () => {
    expect(tutorResumeText(FIXTURE)).toBe(TAGGED);
  });

  it("keeps an untitled entry's bullets out of the entry above it in the plain text", () => {
    const resume = {
      header: { name: "Ada Lovelace", contact: "" },
      sections: [
        {
          id: "secexp",
          title: "EXPERIENCE",
          items: [
            {
              id: "entacme",
              title: "Acme",
              subtitle: "Engineer",
              location: "",
              dates: "",
              bullets: [
                { id: "bula", text: "A" },
                { id: "bulb", text: "B" },
              ],
            },
            { id: "entuntitled", title: "", subtitle: "", location: "", dates: "", bullets: [{ id: "bulc", text: "C" }] },
            { id: "entblanks", title: "", subtitle: "", location: "", dates: "", bullets: [{ id: "bulsp", text: "  " }] },
          ],
        },
      ],
    } as unknown as Resume;
    expect(resumeToPromptText(resume)).toBe(
      [
        "Ada Lovelace",
        "",
        "",
        "## EXPERIENCE",
        "- Acme | Engineer",
        "    [b:bula] A",
        "    [b:bulb] B",
        "- (untitled entry)",
        "    [b:bulc] C",
        "",
      ].join("\n"),
    );
  });
});
