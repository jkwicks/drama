import { SiteNavigation } from "@/components/site-navigation";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { StreamingSettings } from "@/components/streaming-settings";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "My Dramas",
  description: "Track and rate the K-dramas and C-dramas you're watching.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0f172a",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const preferences = await getStreamingPreferences();
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <StreamingSettings preferences={preferences} />
        <SiteNavigation />
        {children}
      </body>
    </html>
  );
}
