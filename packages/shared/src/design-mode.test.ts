import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { applyDesignEditToSource, mergeTailwindClasses } from "./design-mode.js";

describe("design-mode Tailwind & JSX updater", () => {
  it("merges Tailwind classes cleanly without dropping unrelated utilities", () => {
    const merged = mergeTailwindClasses("text-lg font-medium text-slate-200 p-4 rounded-md border", {
      textColor: "text-sky-400",
      bgColor: "bg-slate-900",
      fontWeight: "font-bold",
      borderRadius: "rounded-xl",
      padding: "p-6",
    });
    expect(merged).toContain("text-lg");
    expect(merged).toContain("text-sky-400");
    expect(merged).not.toContain("text-slate-200");
    expect(merged).toContain("bg-slate-900");
    expect(merged).toContain("font-bold");
    expect(merged).not.toContain("font-medium");
    expect(merged).toContain("rounded-xl");
    expect(merged).not.toContain("rounded-md");
    expect(merged).toContain("p-6");
    expect(merged).not.toContain("p-4");
  });

  it("updates existing className and static text at a given JSX line", () => {
    const source = [
      "export default function Page() {",
      "  return (",
      "    <main className=\"p-4\">",
      "      <h1 className=\"text-2xl font-semibold text-white\">Hello world</h1>",
      "    </main>",
      "  );",
      "}",
    ].join("\n");

    const res = applyDesignEditToSource(source, 4, {
      text: "Welcome to LocalForge",
      textColor: "text-sky-300",
      fontSize: "text-4xl",
    });
    expect(res.applied).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.tagName).toBe("h1");
    expect(res.source).toContain("Welcome to LocalForge");
    expect(res.source).toContain("text-4xl");
    expect(res.source).toContain("text-sky-300");
    expect(res.source).not.toContain("text-2xl");
    expect(res.source).not.toContain("text-white");
  });

  it("inserts className when missing and skips replacing nested JSX text", () => {
    const source = [
      "export function Card() {",
      "  return (",
      "    <div>",
      "      <span>Nested</span>",
      "    </div>",
      "  );",
      "}",
    ].join("\n");

    const res = applyDesignEditToSource(source, 3, {
      bgColor: "bg-slate-800",
      text: "Should not clobber nested",
    });
    expect(res.applied).toBe(true);
    expect(res.source).toContain('<div className="bg-slate-800">');
    expect(res.source).toContain("<span>Nested</span>");
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it("escapes JSX special characters in replacement text", () => {
    const source = `<button className="px-4 py-2">Save</button>\n`;
    const res = applyDesignEditToSource(source, 1, { text: "A < B {ok}" });
    expect(res.source).toContain("A &lt; B &#123;ok&#125;");
  });

  it("injects data-lf-source in dev mode and skips production in lf-source-loader", () => {
    const require = createRequire(import.meta.url);
    const loaderPath = path.resolve(
      import.meta.dirname,
      "../../../templates/nextjs-fullstack/scripts/lf-source-loader.cjs",
    );
    expect(fs.existsSync(loaderPath)).toBe(true);
    const loader = require(loaderPath) as (this: { rootContext: string; resourcePath: string }, src: string) => string;
    const sample = `export function Hero() {\n  const [x] = useState<string>("");\n  return <h1 className="text-xl">Hi</h1>;\n}\n`;
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "development";
      const devOut = loader.call(
        {
          rootContext: "/app",
          resourcePath: "/app/src/components/hero.tsx",
        },
        sample,
      );
      expect(devOut).toContain('<h1 data-lf-source="src/components/hero.tsx:3:10" className="text-xl">');
      expect(devOut).toContain("useState<string>");

      process.env.NODE_ENV = "production";
      const prodOut = loader.call(
        {
          rootContext: "/app",
          resourcePath: "/app/src/components/hero.tsx",
        },
        sample,
      );
      expect(prodOut).toBe(sample);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });
});
