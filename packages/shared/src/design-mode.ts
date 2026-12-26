import { z } from "zod";

const SAFE_TAILWIND_CLASS_REGEX = /^[a-z0-9:/[\]#.,%-]+$/i;

export const safeTailwindTokenSchema = z
  .string()
  .trim()
  .max(64)
  .refine((v) => v === "" || SAFE_TAILWIND_CLASS_REGEX.test(v), {
    message: "Invalid Tailwind utility class",
  });

export const designEditChangesSchema = z.object({
  text: z.string().max(1000).optional(),
  textColor: safeTailwindTokenSchema.optional(),
  bgColor: safeTailwindTokenSchema.optional(),
  fontSize: safeTailwindTokenSchema.optional(),
  fontWeight: safeTailwindTokenSchema.optional(),
  padding: safeTailwindTokenSchema.optional(),
  margin: safeTailwindTokenSchema.optional(),
  borderWidth: safeTailwindTokenSchema.optional(),
  borderColor: safeTailwindTokenSchema.optional(),
  borderRadius: safeTailwindTokenSchema.optional(),
  extraClasses: z.string().trim().max(240).optional(),
});
export type DesignEditChanges = z.infer<typeof designEditChangesSchema>;

export const applyDesignEditInputSchema = z.object({
  path: z.string().min(1).max(400),
  line: z.number().int().positive(),
  column: z.number().int().positive().optional(),
  changes: designEditChangesSchema,
  commit: z.boolean().default(true),
  expectedHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
export type ApplyDesignEditInput = z.infer<typeof applyDesignEditInputSchema>;

export interface ApplyDesignEditResult {
  applied: boolean;
  source: string;
  changed: boolean;
  tagName: string | null;
  updatedClasses: string | null;
  warnings: string[];
  error?: string;
}

const FONT_SIZE_RE = /^text-(?:xs|sm|base|lg|xl|[2-9]xl)$/;
const FONT_WEIGHT_RE = /^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/;
const TEXT_COLOR_RE = /^text-(?:transparent|current|inherit|white|black|[a-z]+-\d{2,3}(?:\/\d{1,3})?|\[#[0-9a-fA-F]{3,8}\])$/;
const BG_COLOR_RE = /^bg-(?:transparent|current|inherit|white|black|[a-z]+-\d{2,3}(?:\/\d{1,3})?|\[#[0-9a-fA-F]{3,8}\])$/;
const PADDING_ALL_RE = /^p-(?:\d+(?:\.\d+)?|px|auto)$/;
const PADDING_X_RE = /^px-(?:\d+(?:\.\d+)?|px|auto)$/;
const PADDING_Y_RE = /^py-(?:\d+(?:\.\d+)?|px|auto)$/;
const MARGIN_ALL_RE = /^m-(?:\d+(?:\.\d+)?|px|auto)$/;
const MARGIN_X_RE = /^mx-(?:\d+(?:\.\d+)?|px|auto)$/;
const MARGIN_Y_RE = /^my-(?:\d+(?:\.\d+)?|px|auto)$/;
const BORDER_WIDTH_RE = /^border(?:-(?:0|2|4|8))?$/;
const BORDER_COLOR_RE = /^border-(?:transparent|current|inherit|white|black|[a-z]+-\d{2,3}(?:\/\d{1,3})?|\[#[0-9a-fA-F]{3,8}\])$/;
const BORDER_RADIUS_RE = /^rounded(?:-(?:none|xs|sm|md|lg|xl|2xl|3xl|full))?$/;

function splitClasses(raw: string): string[] {
  return raw.split(/\s+/).filter(Boolean);
}

function replaceByMatcher(tokens: string[], matcher: RegExp, nextToken: string): string[] {
  const filtered = tokens.filter((t) => !matcher.test(t));
  if (nextToken) filtered.push(nextToken);
  return filtered;
}

export function mergeTailwindClasses(existing: string, changes: DesignEditChanges): string {
  let tokens = splitClasses(existing);

  if (changes.textColor !== undefined) {
    tokens = replaceByMatcher(tokens, TEXT_COLOR_RE, changes.textColor);
  }
  if (changes.bgColor !== undefined) {
    tokens = replaceByMatcher(tokens, BG_COLOR_RE, changes.bgColor);
  }
  if (changes.fontSize !== undefined) {
    tokens = replaceByMatcher(tokens, FONT_SIZE_RE, changes.fontSize);
  }
  if (changes.fontWeight !== undefined) {
    tokens = replaceByMatcher(tokens, FONT_WEIGHT_RE, changes.fontWeight);
  }
  if (changes.padding !== undefined) {
    if (changes.padding === "" || PADDING_ALL_RE.test(changes.padding)) {
      tokens = replaceByMatcher(tokens, PADDING_ALL_RE, changes.padding);
    } else if (PADDING_X_RE.test(changes.padding)) {
      tokens = replaceByMatcher(tokens, PADDING_X_RE, changes.padding);
    } else if (PADDING_Y_RE.test(changes.padding)) {
      tokens = replaceByMatcher(tokens, PADDING_Y_RE, changes.padding);
    } else {
      tokens.push(changes.padding);
    }
  }
  if (changes.margin !== undefined) {
    if (changes.margin === "" || MARGIN_ALL_RE.test(changes.margin)) {
      tokens = replaceByMatcher(tokens, MARGIN_ALL_RE, changes.margin);
    } else if (MARGIN_X_RE.test(changes.margin)) {
      tokens = replaceByMatcher(tokens, MARGIN_X_RE, changes.margin);
    } else if (MARGIN_Y_RE.test(changes.margin)) {
      tokens = replaceByMatcher(tokens, MARGIN_Y_RE, changes.margin);
    } else {
      tokens.push(changes.margin);
    }
  }
  if (changes.borderWidth !== undefined) {
    tokens = replaceByMatcher(tokens, BORDER_WIDTH_RE, changes.borderWidth);
  }
  if (changes.borderColor !== undefined) {
    tokens = replaceByMatcher(tokens, BORDER_COLOR_RE, changes.borderColor);
  }
  if (changes.borderRadius !== undefined) {
    tokens = replaceByMatcher(tokens, BORDER_RADIUS_RE, changes.borderRadius);
  }
  if (changes.extraClasses) {
    for (const extra of splitClasses(changes.extraClasses)) {
      if (SAFE_TAILWIND_CLASS_REGEX.test(extra) && !tokens.includes(extra)) {
        tokens.push(extra);
      }
    }
  }

  return tokens.join(" ");
}

function getLineOffsets(source: string): number[] {
  const offsets = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") offsets.push(i + 1);
  }
  return offsets;
}

/**
 * Finds the start (`<`) and end (index right after `>` or `/>`) of the JSX opening tag
 * on the given 1-indexed line (and optional 1-indexed column).
 */
function findOpeningTagBounds(
  source: string,
  line: number,
  column?: number,
): { start: number; end: number; tagName: string; selfClosing: boolean } | null {
  const offsets = getLineOffsets(source);
  if (line < 1 || line > offsets.length) return null;
  const lineStart = offsets[line - 1] ?? 0;
  const lineEnd = line < offsets.length ? (offsets[line] ?? source.length) - 1 : source.length;

  let start = -1;
  if (column && column >= 1) {
    const colIdx = Math.min(source.length - 1, lineStart + column - 1);
    if (source[colIdx] === "<") {
      start = colIdx;
    } else {
      // Search backward on same line first, then forward on same line
      const back = source.lastIndexOf("<", colIdx);
      if (back >= lineStart && source[back + 1] !== "/") {
        start = back;
      } else {
        const fwd = source.indexOf("<", lineStart);
        if (fwd !== -1 && fwd <= lineEnd && source[fwd + 1] !== "/") {
          start = fwd;
        }
      }
    }
  } else {
    let cursor = lineStart;
    while (cursor < lineEnd) {
      const idx = source.indexOf("<", cursor);
      if (idx === -1 || idx >= lineEnd) break;
      const nextCh = source[idx + 1] ?? "";
      if (/[a-zA-Z]/.test(nextCh)) {
        start = idx;
        break;
      }
      cursor = idx + 1;
    }
  }

  if (start === -1) return null;
  const nameMatch = /^<([a-zA-Z][a-zA-Z0-9._-]*)/.exec(source.slice(start));
  if (!nameMatch) return null;
  const tagName = nameMatch[1] ?? "";

  let i = start + 1 + tagName.length;
  let braceDepth = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const ch = source[i] ?? "";
    const prev = source[i - 1] ?? "";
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
      const selfClosing = prev === "/";
      return { start, end: i + 1, tagName, selfClosing };
    }
    i++;
  }
  return null;
}

function escapeJsxText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

function findMatchingClosingTag(source: string, fromOffset: number, tagName: string): number {
  const openRe = new RegExp(`<${tagName}(?=[\\s/>])`, "g");
  const closeRe = new RegExp(`</${tagName}\\s*>`, "g");
  let depth = 1;
  let pos = fromOffset;

  while (pos < source.length) {
    openRe.lastIndex = pos;
    closeRe.lastIndex = pos;
    const nextOpen = openRe.exec(source);
    const nextClose = closeRe.exec(source);
    if (!nextClose) return -1;
    if (nextOpen && nextOpen.index < nextClose.index) {
      // Check if self-closing
      const gt = source.indexOf(">", nextOpen.index);
      if (gt !== -1 && source[gt - 1] === "/") {
        pos = gt + 1;
      } else {
        depth++;
        pos = nextOpen.index + 1;
      }
    } else {
      depth--;
      if (depth === 0) return nextClose.index;
      pos = nextClose.index + nextClose[0].length;
    }
  }
  return -1;
}

function hasStyleChange(changes: DesignEditChanges): boolean {
  return (
    changes.textColor !== undefined ||
    changes.bgColor !== undefined ||
    changes.fontSize !== undefined ||
    changes.fontWeight !== undefined ||
    changes.padding !== undefined ||
    changes.margin !== undefined ||
    changes.borderWidth !== undefined ||
    changes.borderColor !== undefined ||
    changes.borderRadius !== undefined ||
    Boolean(changes.extraClasses)
  );
}

/**
 * Applies deterministic visual edits (Tailwind class updates and/or static text)
 * directly to JSX/TSX source code without invoking an AI model.
 */
export function applyDesignEditToSource(
  source: string,
  line: number,
  changes: DesignEditChanges,
  column?: number,
): ApplyDesignEditResult {
  const warnings: string[] = [];
  const bounds = findOpeningTagBounds(source, line, column);
  if (!bounds) {
    return {
      applied: false,
      source,
      changed: false,
      tagName: null,
      updatedClasses: null,
      warnings,
      error: `Could not locate a JSX opening tag at line ${line}${column ? `:${column}` : ""}.`,
    };
  }

  let nextSource = source;
  let updatedTag = source.slice(bounds.start, bounds.end);
  let updatedClasses: string | null = null;

  if (hasStyleChange(changes)) {
    const doubleQuoteRe = /\bclassName\s*=\s*"([^"]*)"/;
    const singleQuoteRe = /\bclassName\s*=\s*'([^']*)'/;
    const bracedStrRe = /\bclassName\s*=\s*\{\s*(["'])((?:\\.|(?!\1).)*)\1\s*\}/;
    const bracedTplRe = /\bclassName\s*=\s*\{\s*`([^`]*)`\s*\}/;

    const dq = doubleQuoteRe.exec(updatedTag);
    const sq = singleQuoteRe.exec(updatedTag);
    const bs = bracedStrRe.exec(updatedTag);
    const bt = bracedTplRe.exec(updatedTag);

    if (dq) {
      updatedClasses = mergeTailwindClasses(dq[1] ?? "", changes);
      updatedTag = updatedTag.replace(doubleQuoteRe, `className="${updatedClasses}"`);
    } else if (sq) {
      updatedClasses = mergeTailwindClasses(sq[1] ?? "", changes);
      updatedTag = updatedTag.replace(singleQuoteRe, `className="${updatedClasses}"`);
    } else if (bs) {
      updatedClasses = mergeTailwindClasses(bs[2] ?? "", changes);
      updatedTag = updatedTag.replace(bracedStrRe, `className="${updatedClasses}"`);
    } else if (bt) {
      const inner = bt[1] ?? "";
      if (inner.includes("${")) {
        warnings.push("Element uses a dynamic className template expression; appended static classes only.");
        const staticPart = inner.replace(/\$\{[^}]*\}/g, " ");
        const merged = mergeTailwindClasses(staticPart, changes);
        const expressions = inner.match(/\$\{[^}]*\}/g) ?? [];
        updatedClasses = [...expressions, merged].filter(Boolean).join(" ");
        updatedTag = updatedTag.replace(bracedTplRe, `className={\`${updatedClasses}\`}`);
      } else {
        updatedClasses = mergeTailwindClasses(inner, changes);
        updatedTag = updatedTag.replace(bracedTplRe, `className="${updatedClasses}"`);
      }
    } else if (/\bclassName\s*=/.test(updatedTag)) {
      warnings.push("Element uses a complex className expression that could not be edited automatically. Use Ask AI.");
    } else {
      updatedClasses = mergeTailwindClasses("", changes);
      if (updatedClasses) {
        const insertAt = bounds.selfClosing ? updatedTag.length - 2 : updatedTag.length - 1;
        updatedTag =
          updatedTag.slice(0, insertAt) +
          ` className="${updatedClasses}"` +
          updatedTag.slice(insertAt);
      }
    }

    nextSource = source.slice(0, bounds.start) + updatedTag + source.slice(bounds.end);
  }

  if (changes.text !== undefined) {
    const newEnd = bounds.start + updatedTag.length;
    if (bounds.selfClosing) {
      warnings.push("Self-closing elements cannot contain text content.");
    } else {
      const closeStart = findMatchingClosingTag(nextSource, newEnd, bounds.tagName);
      if (closeStart === -1) {
        warnings.push(`Could not find closing </${bounds.tagName}> tag for text edit.`);
      } else {
        const inner = nextSource.slice(newEnd, closeStart);
        if (inner.includes("<") || inner.includes("{")) {
          warnings.push("Element contains nested tags or JSX expressions; text was not auto-replaced. Use Ask AI.");
        } else {
          const leading = /^\s*/.exec(inner)?.[0] ?? "";
          const trailing = /\s*$/.exec(inner)?.[0] ?? "";
          nextSource =
            nextSource.slice(0, newEnd) +
            leading +
            escapeJsxText(changes.text) +
            trailing +
            nextSource.slice(closeStart);
        }
      }
    }
  }

  return {
    applied: true,
    source: nextSource,
    changed: nextSource !== source,
    tagName: bounds.tagName,
    updatedClasses,
    warnings,
  };
}
