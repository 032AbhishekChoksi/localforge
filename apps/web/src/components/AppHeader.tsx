"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, FolderKanban, LogOut, Palette, Settings, Hammer } from "lucide-react";
import { signOut } from "@/lib/auth-client";
import type { UserRole } from "@localforge/shared";

interface AppHeaderProps {
  user: {
    name: string;
    email: string;
    role: UserRole;
  };
}

export function AppHeader({ user }: AppHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleSignOut() {
    await signOut();
    router.push("/login");
    router.refresh();
  }

  const navItems = [
    { href: "/projects", label: "Projects", icon: FolderKanban },
    { href: "/design-systems", label: "Design Systems", icon: Palette },
    ...(user.role === "admin"
      ? [{ href: "/settings", label: "Admin Settings", icon: Settings }]
      : []),
    { href: "/status", label: "System Status", icon: Activity },
  ];

  return (
    <header className="border-b border-[var(--surface-border)] bg-[var(--surface-card)]">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/projects" className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-sky-500/15 text-sky-400">
              <Hammer className="h-4 w-4" />
            </span>
            <span>LocalForge</span>
          </Link>
          <nav className="flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${
                    active
                      ? "bg-sky-500/15 text-sky-300"
                      : "text-[var(--text-muted)] hover:bg-slate-800/70 hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden text-right sm:block">
            <p className="text-xs font-medium text-[var(--text-primary)]">{user.name}</p>
            <p className="font-mono text-[11px] text-[var(--text-muted)]">{user.role}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="flex items-center gap-1.5 rounded-md border border-[var(--surface-border)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] transition hover:border-slate-500 hover:text-[var(--text-primary)]"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
