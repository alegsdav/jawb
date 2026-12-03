const ALLOWED = [/^\s*eslint-(disable|enable)/, /^\s*@ts-expect-error\s+\S/, /^\/\s*<reference\s/];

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
          if (ALLOWED.some((re) => re.test(comment.value))) continue;
          context.report({ loc: comment.loc, messageId: "noComment" });
        }
      },
    };
  },
};

const plugin = { rules: { "no-comments": noComments } };

export default plugin;
