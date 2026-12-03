const ALLOWED = [
  /^\s*eslint-(disable|enable)(-line|-next-line)?(\s|$)/,
  /^\s*@ts-expect-error[\s:-]+\S/,
  /^\/\s*<reference\s+(path|types|lib|no-default-lib)=/,
  /^\s*[@#]__(PURE|NO_SIDE_EFFECTS)__\s*$/,
  /^\s*(webpack(ChunkName|Mode|Prefetch|Preload|Include|Exclude|Exports|Ignore|FetchPriority)|turbopack(Ignore|Optional))\s*:/,
  /^[\s*]*@(vitest-environment|jsxImportSource)\s+\S+[\s*]*$/,
];

export function isAllowedComment(value) {
  return ALLOWED.some((re) => re.test(value));
}

const noComments = {
  meta: {
    type: "suggestion",
    docs: { description: "Disallow comments. Record decisions in docs/adr/ instead." },
    messages: {
      noComment:
        "Comments are not allowed. Delete it, or record the decision behind it in docs/adr/ (see /delete-comment).",
    },
    schema: [],
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === "Shebang" || isAllowedComment(comment.value)) continue;
          context.report({ loc: comment.loc, messageId: "noComment" });
        }
      },
    };
  },
};

const PROTECTED = new Set(["jawb/no-comments", "jawb/no-comments-disable"]);

export function disabledRules(value) {
  const head = value.split(/\s-{2,}\s/)[0].trim();
  const m = /^eslint-disable(?:-line|-next-line)?(?:\s+([\s\S]*))?$/.exec(head);
  if (!m) return null;
  return (m[1] ?? "").split(/[\s,]+/).filter(Boolean);
}

const noCommentsDisable = {
  meta: {
    type: "problem",
    docs: { description: "Disallow eslint-disable directives that switch off jawb/no-comments, including ones that name no rule." },
    messages: {
      noDisable: "Don't disable jawb/no-comments. Name the rules this directive is for (ADR 0001).",
    },
    schema: [],
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const rules = disabledRules(comment.value);
          if (rules && (rules.length === 0 || rules.some((r) => PROTECTED.has(r)))) {
            context.report({ loc: comment.loc, messageId: "noDisable" });
          }
        }
      },
    };
  },
};

const plugin = { rules: { "no-comments": noComments, "no-comments-disable": noCommentsDisable } };

export default plugin;
