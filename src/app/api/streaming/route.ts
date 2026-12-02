import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_STREAMING } from "@/lib/streaming-preferences";
import { getStreamingOptions } from "@/lib/streaming-options";

export async function GET(request: NextRequest) {
  const region = request.nextUrl.searchParams.get("region") ?? DEFAULT_STREAMING.region;
  if (!/^[A-Z]{2}$/.test(region)) return NextResponse.json({ error: "Invalid region" }, { status: 400 });
  try {
    return NextResponse.json(await getStreamingOptions(region));
  } catch {
    return NextResponse.json({ error: "Couldn’t load streaming services" }, { status: 502 });
  }
}
