import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LocalForge — Self-Hosted Web App Builder",
  description: "Self-hosted platform for generating, previewing, versioning, and publishing full-stack web applications.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
