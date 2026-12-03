import { RuleTester, type Rule } from "eslint";
import { describe, it } from "vitest";
import plugin from "../eslint-rules/no-comments.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run("jawb/no-comments", plugin.rules["no-comments"] as unknown as Rule.RuleModule, {
  valid: [
    "const a = 1;",
    'const url = "https://example.com";',
    "const re = /\\/\\//;",
    "// eslint-disable-next-line no-console\nconsole.log(1);",
    "/* eslint-disable no-console */\nconsole.log(1);",
    "// @ts-expect-error the type is wrong on purpose\nconst b = 1;",
    '/// <reference types="node" />\nconst c = 1;',
    "const el = <div>// not a comment</div>;",
    "#!/usr/bin/env node\nconst a = 1;",
    "// @ts-expect-error: the type is wrong on purpose\nconst b = 1;",
    "// @ts-expect-error - the type is wrong on purpose\nconst b = 1;",
    "const a = /* @__PURE__ */ f();",
    "const a = /* #__NO_SIDE_EFFECTS__ */ f();",
    'import(/* webpackChunkName: "x" */ "./x");',
    "// eslint-disable-next-line no-console -- the CLI prints\nconsole.log(1);",
    "// @vitest-environment node\nconst a = 1;",
    "/** @vitest-environment node */\nconst a = 1;",
    "/** @jsxImportSource preact */\nconst a = 1;",
    "/**\n * @vitest-environment node\n */\nconst a = 1;",
  ],
  invalid: [
    { code: "// a line comment\nconst a = 1;", errors: [{ messageId: "noComment" }] },
    { code: "/** jsdoc */\nfunction f() {}", errors: [{ messageId: "noComment" }] },
    { code: "const a = 1; // trailing", errors: [{ messageId: "noComment" }] },
    { code: "const el = <div>{/* jsx */}</div>;", errors: [{ messageId: "noComment" }] },
    { code: "// @ts-expect-error\nconst b = 1;", errors: [{ messageId: "noComment" }] },
    { code: "// @ts-ignore\nconst b = 1;", errors: [{ messageId: "noComment" }] },
    { code: "/* @__PURE__ because it is pure */\nconst a = f();", errors: [{ messageId: "noComment" }] },
    { code: "// eslint-disabled because the API is flaky\nconst a = 1;", errors: [{ messageId: "noComment" }] },
    { code: "// eslint-enabled later, TODO\nconst a = 1;", errors: [{ messageId: "noComment" }] },
    { code: "/* webpackHack: copied from utils for now */\nconst a = 1;", errors: [{ messageId: "noComment" }] },
    { code: "/// <reference to the old design doc>\nconst a = 1;", errors: [{ messageId: "noComment" }] },
    { code: "// @vitest-environment node because the old one broke\nconst a = 1;", errors: [{ messageId: "noComment" }] },
  ],
});
