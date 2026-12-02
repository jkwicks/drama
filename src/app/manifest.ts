import type { MetadataRoute } from "next"

/** Lets the app be added to a phone's home screen and open full-screen (Phase 4.2). No service worker. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "My Dramas",
    short_name: "My Dramas",
    description: "Track the K-dramas and C-dramas you're watching.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0c1324",
    theme_color: "#0c1324",
    icons: [
      { src: "/app-icon/192", sizes: "192x192", type: "image/png" },
      { src: "/app-icon/512", sizes: "512x512", type: "image/png" },
      { src: "/app-icon/maskable-512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  }
}
