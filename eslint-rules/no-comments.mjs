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

const plugin = { rules: { "no-comments": noComments } };

export default plugin;
