import { SiteHeader } from "@/components/shell/site-header";
import { TabBar } from "@/components/shell/tab-bar";
import { SiteFooter } from "@/components/shell/credits";
import { Toaster } from "@/components/toast";
import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Barlow_Condensed, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Display face for titles over artwork (Phase 4.1). Self-hosted by next/font.
const displayFace = Barlow_Condensed({
  variable: "--font-display-face",
  subsets: ["latin"],
  weight: ["600", "700"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "My Dramas",
  description: "Track and rate the K-dramas and C-dramas you're watching.",
  // Full-screen when opened from an iPhone home screen.
  appleWebApp: { capable: true, title: "My Dramas", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the tab bar sit above the home indicator when added to the home screen.
  viewportFit: "cover",
  themeColor: "#0c1324",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Every page reads the library at request time. Without this Next.js would
  // prerender pages at build time (better-sqlite3 queries are synchronous).
  await connection();
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} ${displayFace.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <SiteHeader />
        <main className="flex flex-1 flex-col">{children}</main>
        <SiteFooter />
        <TabBar />
        <Toaster />
      </body>
    </html>
  );
}
