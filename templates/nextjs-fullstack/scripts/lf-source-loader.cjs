const path = require("node:path");

const HTML_TAGS = new Set([
  "a",
  "article",
  "aside",
  "blockquote",
  "button",
  "code",
  "div",
  "em",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "img",
  "input",
  "label",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "select",
  "small",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "textarea",
  "th",
  "thead",
  "tr",
  "ul",
]);

const JSX_KEYWORDS = new Set(["return", "yield", "await", "case", "else"]);

function isValidJsxPrefix(source, idx) {
  let j = idx - 1;
  while (j >= 0 && /\s/.test(source[j])) j--;
  if (j < 0) return true;
  const ch = source[j];
  if ("({[:,?;=>&|".includes(ch)) return true;
  // Check keyword right before `<`, e.g. `return <h1>...</h1>`
  if (/[a-z]/.test(ch)) {
    let k = j;
    while (k >= 0 && /[a-zA-Z0-9_$]/.test(source[k])) k--;
    const word = source.slice(k + 1, j + 1);
    return JSX_KEYWORDS.has(word);
  }
  return false;
}

function findTagEnd(source, start) {
  let i = start + 1;
  let braceDepth = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const prev = source[i - 1];
    if (quote) {
      if (ch === quote && prev !== "\\") quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "{") {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      i++;
      continue;
    }
    if (braceDepth === 0 && ch === ">") {
      return i;
    }
    i++;
  }
  return -1;
}

/**
 * Development-only Turbopack/webpack loader that injects `data-lf-source="path:line:col"`
 * on intrinsic HTML JSX elements so LocalForge Design Mode can map clicked elements
 * directly back to source code.
 */
module.exports = function lfSourceLoader(source) {
  if (process.env.NODE_ENV === "production") {
    return source;
  }

  const rootDir = this.rootContext || process.cwd();
  const relPath = path.relative(rootDir, this.resourcePath).replace(/\\/g, "/");
  if (
    !relPath.startsWith("src/") ||
    relPath.endsWith("lf-inspector.tsx") ||
    relPath.endsWith(".d.ts")
  ) {
    return source;
  }

  let out = "";
  let line = 1;
  let col = 1;
  let i = 0;
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;

  const advance = (from, to) => {
    for (let k = from; k < to; k++) {
      if (source[k] === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
    }
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      out += ch;
      advance(i, i + 1);
      i++;
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      advance(i, i + 1);
      i++;
      if (ch === "*" && next === "/") {
        out += "/";
        advance(i, i + 1);
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (quote) {
      out += ch;
      advance(i, i + 1);
      if (ch === quote && source[i - 1] !== "\\") quote = null;
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      out += "//";
      advance(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      out += "/*";
      advance(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      advance(i, i + 1);
      i++;
      continue;
    }

    if (ch === "<" && isValidJsxPrefix(source, i)) {
      const m = /^<([a-z][a-z0-9]*)(?=[\s/>])/.exec(source.slice(i));
      if (m && HTML_TAGS.has(m[1])) {
        const tagEnd = findTagEnd(source, i);
        if (tagEnd !== -1) {
          const openTag = source.slice(i, tagEnd + 1);
          if (!openTag.includes("data-lf-source=")) {
            const tagName = m[1];
            const insertPos = tagName.length + 1;
            const attr = ` data-lf-source="${relPath}:${line}:${col}"`;
            out += openTag.slice(0, insertPos) + attr + openTag.slice(insertPos);
            advance(i, tagEnd + 1);
            i = tagEnd + 1;
            continue;
          }
        }
      }
    }

    out += ch;
    advance(i, i + 1);
    i++;
  }

  return out;
};
