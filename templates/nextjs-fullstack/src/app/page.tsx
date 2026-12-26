export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="rounded-full border border-slate-300 bg-white px-3 py-1 font-mono text-xs uppercase tracking-widest text-slate-600">
        LocalForge Preview
      </p>
      <h1 className="mt-6 text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">
        Your full-stack web app is live
      </h1>
      <p className="mt-4 max-w-xl text-base text-slate-600">
        This starter runs inside an isolated Docker sandbox with Next.js App Router, strict TypeScript, Tailwind CSS 4, Drizzle ORM, and hot reload enabled.
      </p>
      <div className="mt-8 grid w-full max-w-md grid-cols-1 gap-3 text-left sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="font-mono text-xs font-medium text-slate-500">Health check</p>
          <a href="/api/health" className="mt-1 block font-mono text-sm text-sky-600 hover:underline">
            GET /api/health
          </a>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="font-mono text-xs font-medium text-slate-500">Stack</p>
          <p className="mt-1 text-sm font-medium text-slate-900">Next.js 16 · PG 18</p>
        </div>
      </div>
    </main>
  );
}
