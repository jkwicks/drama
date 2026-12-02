import { NextRequest, NextResponse } from "next/server";
import { tmdb } from "@/lib/tmdb";
import { DEFAULT_STREAMING } from "@/lib/streaming-preferences";

export async function GET(request: NextRequest) {
  const region = request.nextUrl.searchParams.get("region") ?? DEFAULT_STREAMING.region;
  if (!/^[A-Z]{2}$/.test(region)) return NextResponse.json({ error: "Invalid region" }, { status: 400 });
  try {
    const [{ data: regions }, { data: providers }] = await Promise.all([
      tmdb.get("/watch/providers/regions"),
      tmdb.get("/watch/providers/tv", { params: { watch_region: region } }),
    ]);
    return NextResponse.json({ regions: regions.results, providers: providers.results });
  } catch {
    return NextResponse.json({ error: "Couldn’t load streaming services" }, { status: 502 });
  }
}
