"use client"

import { useRouter } from "next/navigation"
import type { RegionOption } from "@/lib/streaming-options"

/** Picks another watch region: My services then lists that region's services until you save. */
export function RegionSelect({ regions, region }: { regions: RegionOption[]; region: string }) {
  const router = useRouter()
  return (
    <label className="flex max-w-sm flex-col gap-1.5 text-sm">
      Watch region
      <select value={region} onChange={event => router.replace(`/settings?region=${event.target.value}#services`)}
        className="min-h-11 rounded-lg bg-surface-2 px-3 ring-1 ring-white/10">
        {!regions.some(r => r.code === region) && <option value={region}>{region}</option>}
        {regions.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}
      </select>
    </label>
  )
}
