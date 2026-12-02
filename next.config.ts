import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // A 10 MB JSON backup is encoded as an action argument; allow encoding overhead.
    serverActions: { bodySizeLimit: "24mb" },
  },
  // Phones/tablets hit the dev server at its LAN IP, which Next treats as a
  // cross-origin request and blocks for /_next assets. Without this the page
  // server-renders but never hydrates, so nothing is clickable.
  allowedDevOrigins: ["192.168.86.123", "192.168.86.*"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "image.tmdb.org",
        pathname: "/t/p/**",
      },
    ],
  },
};

export default nextConfig;
