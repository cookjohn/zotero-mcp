import { Marked, type TokenizerAndRendererExtension } from "marked";

/** Tags Zotero's note editor reads; anything else in the text is not HTML. */
const NOTE_TAGS = new Set(
  (
    "a b blockquote br code dd del div dl dt em h1 h2 h3 h4 h5 h6 hr i img li " +
    "ol p pre s span strike strong sub sup table tbody td tfoot th thead tr u ul"
  ).split(" "),
);
const BLOCK_TAG =
  /^\s*<\/?(?:p|div|h[1-6]|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|th|td|blockquote|pre|hr)\b/i;
const TAG = /<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Keep the tags a note can hold and show all others, like `<int>`, as text. */
function keepNoteTags(html: string): string {
  let result = "";
  let last = 0;
  for (const match of html.matchAll(TAG)) {
    if (!NOTE_TAGS.has(match[1].toLowerCase())) continue;
    result += html.slice(last, match.index).replace(/</g, "&lt;") + match[0];
    last = match.index + match[0].length;
  }
  return result + html.slice(last).replace(/</g, "&lt;");
}

/**
 * Formulas, taken out before Markdown can read `_` and `*` in them as
 * emphasis. `$` counts only when it touches the formula and no digit follows
 * the closing one, so "costs $5 and $6" stays text.
 */
const BLOCK_MATH =
  /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/;
const INLINE_MATH =
  /^(?:\$\$([^$]+?)\$\$|\$(?![\s$])((?:\\.|[^\\$\n])*?[^\s\\$])\$(?!\d)|\\\(([^\n]+?)\\\))/;

const blockMath: TokenizerAndRendererExtension = {
  name: "blockMath",
  level: "block",
  start: (src) => src.match(/^ {0,3}(?:\$\$|\\\[)/m)?.index,
  tokenizer(src) {
    const match = BLOCK_MATH.exec(src);
    if (!match) return undefined;
    const text = (match[1] ?? match[2]).trim();
    return { type: "blockMath", raw: match[0], text };
  },
  renderer: (token) =>
    `<pre class="math">$$${escapeHtml(token.text)}$$</pre>\n`,
};

const inlineMath: TokenizerAndRendererExtension = {
  name: "inlineMath",
  level: "inline",
  start: (src) => src.match(/\$|\\\(/)?.index,
  tokenizer(src) {
    const match = INLINE_MATH.exec(src);
    if (!match) return undefined;
    const text = (match[1] ?? match[2] ?? match[3]).trim();
    return { type: "inlineMath", raw: match[0], text };
  },
  renderer: (token) => `<span class="math">$${escapeHtml(token.text)}$</span>`,
};

/**
 * `**注意：**后面` is not bold in CommonMark, whose rules expect a space after
 * the punctuation. Chinese and Japanese put none there.
 */
const strong: TokenizerAndRendererExtension = {
  name: "strongAnywhere",
  level: "inline",
  start: (src) => src.match(/\*\*/)?.index,
  tokenizer(src) {
    const match = /^\*\*(?![\s*])([^*\n`$]*[^\s*`$])\*\*(?!\*)/.exec(src);
    if (!match) return undefined;
    return {
      type: "strongAnywhere",
      raw: match[0],
      tokens: this.lexer.inlineTokens(match[1]),
    };
  },
  renderer(token) {
    return `<strong>${this.parser.parseInline(token.tokens ?? [])}</strong>`;
  },
};

const marked = new Marked({
  gfm: true,
  breaks: true,
  extensions: [blockMath, inlineMath, strong],
  renderer: {
    html: ({ text }) => keepNoteTags(text),
    // The editor's code block holds plain text, without a nested <code>
    code: ({ text }) => `<pre>${escapeHtml(text)}</pre>\n`,
    // Notes can only show images stored in Zotero
    image: ({ href, text }) =>
      `<a href="${escapeHtml(href)}">${escapeHtml(text || href)}</a>`,
    checkbox: ({ checked }) => (checked ? "☑ " : "☐ "),
  },
});

/** True when every block is an HTML element, i.e. nothing is left to convert. */
function isNoteHtml(text: string): boolean {
  const outsideCode = text.replace(/<pre\b[\s\S]*?<\/pre>/gi, "<pre>");
  return outsideCode
    .split(/\n\s*\n/)
    .every((block) => !block.trim() || BLOCK_TAG.test(block));
}

/**
 * Convert Markdown to the HTML of a Zotero note. Content that already is note
 * HTML is returned unchanged; HTML inside Markdown is kept.
 */
export function markdownToNoteHtml(markdown: string): string {
  if (!markdown || typeof markdown !== "string") return "";
  if (isNoteHtml(markdown.trim())) return markdown;
  return (marked.parse(markdown, { async: false }) as string).trim();
}
