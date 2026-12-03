import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { ESLint, Linter } from "eslint";
import { describe, expect, it } from "vitest";
import plugin from "../eslint-rules/no-comments.mjs";

const RULE = "jawb/no-comments-disable";

function check(code: string) {
  const linter = new Linter();
  return linter
    .verify(code, [
      {
        linterOptions: { noInlineConfig: true },
        plugins: { jawb: plugin as unknown as ESLint.Plugin },
        rules: { [RULE]: "error" },
      },
    ])
    .filter((m) => m.ruleId === RULE).length;
}

describe(RULE, () => {
  it.each([
    "/* eslint-disable jawb/no-comments */\nconst a = 1;",
    "/* eslint-disable */\nconst a = 1;",
    "// eslint-disable-next-line jawb/no-comments\nconst a = 1;",
    "const a = 1; // eslint-disable-line no-console, jawb/no-comments -- reason",
    "/* eslint-disable jawb/no-comments-disable */\nconst a = 1;",
  ])("reports %j", (code) => {
    expect(check(code)).toBe(1);
  });

  it.each([
    "// eslint-disable-next-line no-console\nconsole.log(1);",
    "// eslint-disable-next-line no-console -- jawb/no-comments is fine to mention here\nconsole.log(1);",
    "/* eslint-enable */\nconst a = 1;",
    "// eslint-disabled because of jawb/no-comments\nconst a = 1;",
  ])("allows %j", (code) => {
    expect(check(code)).toBe(0);
  });

  it("no file in the repository disables it", async () => {
    const files = execFileSync("git", ["ls-files", "*.ts", "*.tsx", "*.js", "*.jsx", "*.mjs", "*.cjs"], { encoding: "utf8" })
      .split("\n")
      .filter((f) => f && !f.startsWith(".claude/") && readFileSync(f, "utf8").includes("eslint-disable"));
    const eslint = new ESLint({
      overrideConfig: { linterOptions: { noInlineConfig: true } },
      ruleFilter: ({ ruleId }) => ruleId === RULE,
    });
    const results = await eslint.lintFiles(files);
    const found = results.flatMap((r) => r.messages.filter((m) => m.ruleId === RULE).map((m) => `${r.filePath}:${m.line}`));
    expect(found).toEqual([]);
  }, 60_000);
});
