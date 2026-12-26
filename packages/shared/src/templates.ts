import { z } from "zod";

export const templateDefinitionSchema = z.object({
  category: z.enum(["blank", "dashboard", "crud", "landing", "custom"]),
  files: z.record(z.string(), z.string()),
});
export type TemplateDefinition = z.infer<typeof templateDefinitionSchema>;

export interface BuiltinTemplate {
  id: string;
  name: string;
  description: string;
  builtin: true;
  definition: TemplateDefinition;
}

const SHARED_HEALTH_ROUTE = `import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({ status: "ok", timestamp: new Date().toISOString() });
}
`;

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: "tpl-blank",
    name: "Blank App",
    description: "Minimal responsive Next.js App Router starter with strict TypeScript, Tailwind CSS 4, and health check.",
    builtin: true,
    definition: {
      category: "blank",
      files: {
        "src/app/api/health/route.ts": SHARED_HEALTH_ROUTE,
        "src/app/page.tsx": `export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="text-4xl font-bold tracking-tight">Ready to build</h1>
      <p className="mt-3 text-base opacity-75">
        Start describing your web application in chat, or switch to Code or Design mode to edit directly.
      </p>
    </main>
  );
}
`,
      },
    },
  },
  {
    id: "tpl-dashboard-auth",
    name: "Dashboard with Login",
    description: "Responsive sidebar dashboard with summary metrics and a validated email/password sign-in flow.",
    builtin: true,
    definition: {
      category: "dashboard",
      files: {
        "src/app/api/health/route.ts": SHARED_HEALTH_ROUTE,
        "src/app/api/auth/session/route.ts": `import { NextResponse } from "next/server";
import { z } from "zod";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export async function POST(req: Request) {
  const parsed = loginSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid email and 8+ character password." }, { status: 400 });
  }
  const res = NextResponse.json({ user: { email: parsed.data.email } });
  res.cookies.set("demo_user", parsed.data.email, { httpOnly: true, sameSite: "lax", path: "/" });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete("demo_user");
  return res;
}
`,
        "src/app/login/page.tsx": `"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Sign in failed");
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-xl border p-6 shadow-sm">
        <h1 className="text-xl font-semibold">Sign in</h1>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-md border px-3 py-2" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Password</span>
          <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-md border px-3 py-2" />
        </label>
        {error ? <p className="text-sm text-rose-600">{error}</p> : null}
        <button type="submit" disabled={loading} className="w-full rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {loading ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}
`,
        "src/app/page.tsx": `import Link from "next/link";

const METRICS = [
  { label: "Active Projects", value: "12" },
  { label: "Open Tasks", value: "34" },
  { label: "Completed This Week", value: "19" },
  { label: "Uptime", value: "99.9%" },
];

export default function DashboardPage() {
  return (
    <div className="min-h-screen md:grid md:grid-cols-[220px_1fr]">
      <aside className="border-b p-5 md:border-b-0 md:border-r">
        <h2 className="text-lg font-bold">Workspace</h2>
        <nav className="mt-4 flex gap-3 text-sm md:flex-col md:gap-2">
          <Link href="/" className="font-medium text-sky-600">Overview</Link>
          <Link href="/login" className="opacity-75 hover:opacity-100">Sign in</Link>
        </nav>
      </aside>
      <main className="p-6">
        <h1 className="text-2xl font-semibold">Dashboard Overview</h1>
        <p className="mt-1 text-sm opacity-75">Connect Better Auth and PostgreSQL via chat to replace demo metrics with live data.</p>
        <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {METRICS.map((m) => (
            <div key={m.label} className="rounded-lg border p-4">
              <p className="text-xs uppercase tracking-wider opacity-65">{m.label}</p>
              <p className="mt-2 text-2xl font-bold">{m.value}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
`,
      },
    },
  },
  {
    id: "tpl-crud-admin",
    name: "CRUD Admin Panel",
    description: "Responsive records table with search filter, inline create/delete, and Zod-validated API route handlers.",
    builtin: true,
    definition: {
      category: "crud",
      files: {
        "src/app/api/health/route.ts": SHARED_HEALTH_ROUTE,
        "src/app/api/items/route.ts": `import { NextResponse } from "next/server";
import { z } from "zod";

interface Item { id: string; title: string; status: "active" | "archived"; }
const store: Item[] = [
  { id: "1", title: "Starter record", status: "active" },
  { id: "2", title: "Archive candidate", status: "archived" },
];

const createSchema = z.object({
  title: z.string().trim().min(1).max(120),
  status: z.enum(["active", "archived"]).default("active"),
});

export async function GET() {
  return NextResponse.json({ items: store });
}

export async function POST(req: Request) {
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid item payload" }, { status: 400 });
  }
  const item: Item = { id: crypto.randomUUID(), ...parsed.data };
  store.unshift(item);
  return NextResponse.json({ item }, { status: 201 });
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  const idx = store.findIndex((i) => i.id === id);
  if (idx === -1) return NextResponse.json({ error: "Not found" }, { status: 404 });
  store.splice(idx, 1);
  return NextResponse.json({ ok: true });
}
`,
        "src/app/page.tsx": `"use client";

import { useEffect, useState } from "react";

interface Item { id: string; title: string; status: "active" | "archived"; }

export default function AdminPanelPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/items");
    const data = (await res.json()) as { items?: Item[] };
    setItems(data.items ?? []);
  }

  useEffect(() => { void load(); }, []);

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    const res = await fetch("/api/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: title.trim() }),
    });
    if (!res.ok) { setError("Failed to add record"); return; }
    setTitle("");
    await load();
  }

  async function removeItem(id: string) {
    await fetch("/api/items?id=" + encodeURIComponent(id), { method: "DELETE" });
    await load();
  }

  const filtered = items.filter((i) => i.title.toLowerCase().includes(query.toLowerCase()));

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="text-2xl font-bold">Admin Records</h1>
      <p className="mt-1 text-sm opacity-75">Ask the agent to persist this table to PostgreSQL with Drizzle.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter records..." className="rounded-md border px-3 py-2 text-sm" />
        <form onSubmit={addItem} className="flex flex-1 gap-2">
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New record title" className="min-w-0 flex-1 rounded-md border px-3 py-2 text-sm" />
          <button type="submit" className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white">Add</button>
        </form>
      </div>
      {error ? <p className="mt-2 text-sm text-rose-600">{error}</p> : null}
      <div className="mt-6 overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="border-b">
            <tr><th className="p-3">Title</th><th className="p-3">Status</th><th className="p-3 text-right">Action</th></tr>
          </thead>
          <tbody className="divide-y">
            {filtered.map((item) => (
              <tr key={item.id}>
                <td className="p-3 font-medium">{item.title}</td>
                <td className="p-3"><span className="rounded border px-2 py-0.5 text-xs">{item.status}</span></td>
                <td className="p-3 text-right">
                  <button type="button" onClick={() => void removeItem(item.id)} className="text-xs text-rose-600 hover:underline">Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
`,
      },
    },
  },
  {
    id: "tpl-landing-contact",
    name: "Landing Page with Contact Form",
    description: "Responsive marketing landing page with hero, features grid, and validated contact submission route.",
    builtin: true,
    definition: {
      category: "landing",
      files: {
        "src/app/api/health/route.ts": SHARED_HEALTH_ROUTE,
        "src/app/api/contact/route.ts": `import { NextResponse } from "next/server";
import { z } from "zod";

const contactSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(255),
  message: z.string().trim().min(10).max(2000),
});

export async function POST(req: Request) {
  const parsed = contactSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid message" }, { status: 400 });
  }
  return NextResponse.json({ received: true, name: parsed.data.name }, { status: 201 });
}
`,
        "src/app/page.tsx": `"use client";

import { useState } from "react";

export default function LandingPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    setError(null);
    const res = await fetch("/api/contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, email, message }),
    });
    const data = (await res.json()) as { error?: string; name?: string };
    if (!res.ok) {
      setError(data.error ?? "Failed to send message");
      return;
    }
    setStatus("Thanks, " + (data.name ?? "") + "! We received your message.");
    setName("");
    setEmail("");
    setMessage("");
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-16">
      <section className="text-center">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Build faster with calm, reliable tools</h1>
        <p className="mx-auto mt-4 max-w-2xl text-base opacity-75">
          A clean, responsive starting layout ready for your brand, product story, and customer inquiries.
        </p>
      </section>
      <section className="mt-16 grid gap-6 sm:grid-cols-3">
        {["Fast setup", "Responsive design", "Server validated"].map((title) => (
          <div key={title} className="rounded-xl border p-5">
            <h2 className="font-semibold">{title}</h2>
            <p className="mt-2 text-sm opacity-75">Customize this feature card directly in Design mode or via chat.</p>
          </div>
        ))}
      </section>
      <section className="mx-auto mt-16 max-w-lg rounded-xl border p-6">
        <h2 className="text-xl font-semibold">Contact us</h2>
        <form onSubmit={onSubmit} className="mt-4 space-y-3">
          <input type="text" required placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-md border px-3 py-2 text-sm" />
          <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-md border px-3 py-2 text-sm" />
          <textarea required rows={4} minLength={10} placeholder="How can we help?" value={message} onChange={(e) => setMessage(e.target.value)} className="w-full rounded-md border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white">Send message</button>
          {status ? <p className="text-sm text-emerald-600">{status}</p> : null}
          {error ? <p className="text-sm text-rose-600">{error}</p> : null}
        </form>
      </section>
    </main>
  );
}
`,
      },
    },
  },
];
