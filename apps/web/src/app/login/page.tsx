"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Hammer, ShieldCheck } from "lucide-react";
import { signIn } from "@/lib/auth-client";
import { apiFetch } from "@/lib/csrf-client";

type RegistrationMode = "loading" | "bootstrap-admin" | "invite";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const inviteFromUrl = params.get("invite") ?? "";

  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [regMode, setRegMode] = useState<RegistrationMode>("loading");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteToken, setInviteToken] = useState(inviteFromUrl);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/setup-status", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { registrationMode?: RegistrationMode }) => {
        if (!active) return;
        const nextMode = data.registrationMode === "bootstrap-admin" ? "bootstrap-admin" : "invite";
        setRegMode(nextMode);
        if (nextMode === "bootstrap-admin" || inviteFromUrl) {
          setMode("register");
        }
      })
      .catch(() => {
        if (active) setRegMode("invite");
      });
    return () => {
      active = false;
    };
  }, [inviteFromUrl]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);

    try {
      if (mode === "signin") {
        const res = await signIn.email({ email, password });
        if (res.error) {
          setError(res.error.message ?? "Invalid email or password");
          setBusy(false);
          return;
        }
        router.push("/projects");
        router.refresh();
        return;
      }

      const regRes = await apiFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          ...(regMode === "invite" ? { inviteToken } : {}),
        }),
      });
      const regJson = (await regRes.json()) as { error?: string };
      if (!regRes.ok) {
        setError(regJson.error ?? "Registration failed");
        setBusy(false);
        return;
      }

      const loginRes = await signIn.email({ email, password });
      if (loginRes.error) {
        setError("Account created, please sign in.");
        setMode("signin");
        setBusy(false);
        return;
      }
      router.push(regMode === "bootstrap-admin" ? "/settings" : "/projects");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
      setBusy(false);
    }
  }

  const canRegister = regMode === "bootstrap-admin" || inviteFromUrl.length > 0 || mode === "register";

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <Hammer className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg font-semibold text-[var(--text-primary)]">LocalForge</h1>
            <p className="text-xs text-[var(--text-muted)]">Self-hosted web app builder</p>
          </div>
        </div>

        {regMode === "bootstrap-admin" ? (
          <div className="mb-5 flex items-start gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
            <p>
              First-run setup: the first account created becomes the <strong>admin</strong>. Open registration closes immediately afterward.
            </p>
          </div>
        ) : null}

        <div className="mb-5 grid grid-cols-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-canvas)] p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("signin");
              setError(null);
            }}
            className={`rounded-md py-1.5 transition ${
              mode === "signin"
                ? "bg-[var(--surface-card)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            disabled={!canRegister && regMode !== "invite"}
            onClick={() => {
              setMode("register");
              setError(null);
            }}
            className={`rounded-md py-1.5 transition ${
              mode === "register"
                ? "bg-[var(--surface-card)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {regMode === "bootstrap-admin" ? "Create admin" : "Use invite"}
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {mode === "register" ? (
            <div>
              <label htmlFor="name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Name
              </label>
              <input
                id="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
                placeholder="Alex Rivera"
              />
            </div>
          ) : null}

          <div>
            <label htmlFor="email" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={mode === "register" ? 10 : 1}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
              placeholder={mode === "register" ? "At least 10 characters" : "••••••••••"}
            />
          </div>

          {mode === "register" && regMode === "invite" ? (
            <div>
              <label htmlFor="invite" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Invite token
              </label>
              <input
                id="invite"
                type="text"
                required
                value={inviteToken}
                onChange={(e) => setInviteToken(e.target.value)}
                className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
                placeholder="Paste invite token"
              />
            </div>
          ) : null}

          {error ? (
            <p className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy || regMode === "loading"}
            className="w-full rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            {busy
              ? "Please wait..."
              : mode === "signin"
                ? "Sign in"
                : regMode === "bootstrap-admin"
                  ? "Create admin account"
                  : "Create account"}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-[var(--text-muted)]">
          <a href="/status" className="hover:text-[var(--text-primary)]">
            System status
          </a>
        </p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-sm text-[var(--text-muted)]">Loading...</div>}>
      <LoginForm />
    </Suspense>
  );
}
