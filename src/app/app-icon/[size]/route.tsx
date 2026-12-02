import { ImageResponse } from "next/og"
import { AppIconArt } from "@/lib/app-icon"

const SIZES: Record<string, { size: number; maskable: boolean }> = {
  "192": { size: 192, maskable: false },
  "512": { size: 512, maskable: false },
  "maskable-512": { size: 512, maskable: true },
}

/** PNG icons for the web app manifest (Phase 4.2). */
export async function GET(_request: Request, { params }: RouteContext<"/app-icon/[size]">) {
  const icon = SIZES[(await params).size]
  if (!icon) return new Response("Not found", { status: 404 })
  return new ImageResponse(<AppIconArt size={icon.size} maskable={icon.maskable} />, {
    width: icon.size, height: icon.size,
    headers: { "Cache-Control": "public, max-age=86400" },
  })
}
