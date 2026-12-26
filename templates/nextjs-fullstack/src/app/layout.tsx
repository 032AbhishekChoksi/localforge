import type { Metadata } from "next";
import { LocalForgeInspector } from "@/components/lf-inspector";
import "./globals.css";

export const metadata: Metadata = {
  title: "LocalForge Starter App",
  description: "Responsive full-stack Next.js starter generated inside LocalForge.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        {children}
        {process.env.NODE_ENV === "development" ? <LocalForgeInspector /> : null}
      </body>
    </html>
  );
}
