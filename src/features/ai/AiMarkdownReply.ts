import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { h, type VNodeChild } from "vue";
import AiCodeBlock from "./AiCodeBlock.vue";

const markdown = new MarkdownIt({ html: false, linkify: false });
const allowed = new Set([
  "p",
  "ul",
  "ol",
  "li",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "em",
  "s",
]);

// Build a small, inert tree. Code controls keep their own Vue state across stream
// fragments, including inside lists. No provider attributes or URLs are mounted.
function renderTokens(tokens: Token[], streaming: boolean): VNodeChild[] {
  const root: VNodeChild[] = [];
  const parents = [root];
  for (const token of tokens) {
    if (token.hidden) continue;
    const children = parents[parents.length - 1]!;
    if (token.type === "fence" || token.type === "code_block") {
      children.push(
        h(AiCodeBlock, {
          code: token.content,
          language: token.info.trim().split(/\s+/, 1)[0] || "",
          streaming,
        }),
      );
    } else if (token.type === "inline") {
      children.push(...renderTokens(token.children || [], streaming));
    } else if (token.type === "code_inline") {
      children.push(h("code", token.content));
    } else if (token.type === "hardbreak" || token.type === "hr") {
      children.push(h(token.tag));
    } else if (token.type === "softbreak") {
      children.push("\n");
    } else if (token.type === "text" || token.type === "image") {
      children.push(token.content);
    } else if (allowed.has(token.tag)) {
      if (token.nesting === 1) {
        const nested: VNodeChild[] = [];
        const start = token.tag === "ol" ? token.attrGet("start") : null;
        children.push(
          h(token.tag, start ? { start: Number(start) } : null, nested),
        );
        parents.push(nested);
      } else if (token.nesting === -1) parents.pop();
    }
  }
  return root;
}

export default function AiMarkdownReply({
  body,
  streaming,
}: {
  body: string;
  streaming: boolean;
}) {
  return h(
    "div",
    { class: "ai-draft-body ai-markdown-body" },
    renderTokens(markdown.parse(body, {}), streaming),
  );
}
