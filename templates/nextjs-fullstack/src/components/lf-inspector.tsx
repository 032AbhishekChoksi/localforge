"use client";

import { useEffect } from "react";

const ALLOWED_PARENT_ORIGIN =
  process.env.NEXT_PUBLIC_LOCALFORGE_ORIGIN ?? "http://app.localhost:8080";

interface ParsedSource {
  sourceFile: string;
  sourceLine: number;
  sourceColumn?: number;
}

function parseDataSource(raw: string | null): ParsedSource | null {
  if (!raw) return null;
  const parts = raw.split(":");
  if (parts.length < 2) return null;
  const maybeCol = parts.length >= 3 ? Number(parts[parts.length - 1]) : NaN;
  const maybeLine =
    parts.length >= 3 ? Number(parts[parts.length - 2]) : Number(parts[parts.length - 1]);
  const fileParts = parts.length >= 3 ? parts.slice(0, -2) : parts.slice(0, -1);
  const sourceFile = fileParts.join(":");
  if (!sourceFile || !Number.isInteger(maybeLine) || maybeLine < 1) return null;
  return {
    sourceFile,
    sourceLine: maybeLine,
    sourceColumn: Number.isInteger(maybeCol) && maybeCol >= 1 ? maybeCol : undefined,
  };
}

function getDirectText(el: HTMLElement): string | null {
  if (el.children.length > 0) return null;
  const txt = (el.textContent ?? "").trim();
  return txt.slice(0, 1000);
}

export function LocalForgeInspector() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    if (typeof window === "undefined" || window.parent === window) return;

    let enabled = false;
    let overlay: HTMLDivElement | null = null;
    let selectedEl: HTMLElement | null = null;

    const ensureOverlay = () => {
      if (overlay) return overlay;
      const box = document.createElement("div");
      box.setAttribute("data-lf-overlay", "true");
      box.style.position = "fixed";
      box.style.pointerEvents = "none";
      box.style.zIndex = "2147483647";
      box.style.border = "2px solid #38bdf8";
      box.style.background = "rgba(56, 189, 248, 0.12)";
      box.style.borderRadius = "3px";
      box.style.display = "none";
      box.style.boxSizing = "border-box";
      document.body.appendChild(box);
      overlay = box;
      return box;
    };

    const highlight = (el: HTMLElement | null) => {
      const box = ensureOverlay();
      if (!el || !enabled) {
        box.style.display = "none";
        return;
      }
      const rect = el.getBoundingClientRect();
      box.style.display = "block";
      box.style.top = `${rect.top}px`;
      box.style.left = `${rect.left}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
    };

    const postToParent = (payload: Record<string, unknown>) => {
      window.parent.postMessage(payload, ALLOWED_PARENT_ORIGIN);
    };

    const onMessage = (event: MessageEvent) => {
      // Exact origin check required by section 8.5
      if (event.origin !== ALLOWED_PARENT_ORIGIN) return;
      if (event.source !== window.parent) return;
      const data = event.data as { type?: string; enabled?: boolean } | null;
      if (!data || typeof data.type !== "string") return;

      if (data.type === "lf:design:toggle") {
        enabled = Boolean(data.enabled);
        document.body.style.cursor = enabled ? "crosshair" : "";
        if (!enabled) {
          selectedEl = null;
          highlight(null);
        }
      } else if (data.type === "lf:design:clear") {
        selectedEl = null;
        highlight(null);
      }
    };

    const findTaggedElement = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof HTMLElement)) return null;
      if (target.hasAttribute("data-lf-overlay")) return null;
      return target.closest<HTMLElement>("[data-lf-source]");
    };

    const onMouseMove = (event: MouseEvent) => {
      if (!enabled) return;
      const el = findTaggedElement(event.target);
      highlight(el);
    };

    const onClick = (event: MouseEvent) => {
      if (!enabled) return;
      const el = findTaggedElement(event.target);
      if (!el) return;
      event.preventDefault();
      event.stopPropagation();
      const parsed = parseDataSource(el.getAttribute("data-lf-source"));
      if (!parsed) return;
      selectedEl = el;
      highlight(el);
      const cs = window.getComputedStyle(el);
      postToParent({
        type: "lf:design:selected",
        element: {
          tagName: el.tagName.toLowerCase(),
          sourceFile: parsed.sourceFile,
          sourceLine: parsed.sourceLine,
          sourceColumn: parsed.sourceColumn,
          text: getDirectText(el),
          className: typeof el.className === "string" ? el.className : "",
          computed: {
            color: cs.color,
            backgroundColor: cs.backgroundColor,
            fontSize: cs.fontSize,
            fontWeight: cs.fontWeight,
            padding: cs.padding,
            margin: cs.margin,
            borderRadius: cs.borderRadius,
            borderWidth: cs.borderWidth,
            borderColor: cs.borderColor,
          },
        },
      });
    };

    const onScroll = () => {
      if (enabled && selectedEl) highlight(selectedEl);
    };

    const onWindowError = (event: ErrorEvent) => {
      postToParent({
        type: "lf:preview:error",
        message: `${event.message}${event.filename ? ` (${event.filename}:${event.lineno})` : ""}`.slice(0, 1000),
      });
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const msg =
        event.reason instanceof Error ? event.reason.message : String(event.reason ?? "Unhandled rejection");
      postToParent({
        type: "lf:preview:error",
        message: `UnhandledRejection: ${msg}`.slice(0, 1000),
      });
    };

    window.addEventListener("message", onMessage);
    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("click", onClick, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);

    postToParent({ type: "lf:preview:ready" });

    return () => {
      document.body.style.cursor = "";
      window.removeEventListener("message", onMessage);
      document.removeEventListener("mousemove", onMouseMove, true);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
      if (overlay) {
        overlay.remove();
        overlay = null;
      }
    };
  }, []);

  return null;
}
