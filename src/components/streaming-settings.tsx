"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { saveStreamingPreferences } from "@/app/actions"
import { errorMessage, unwrap } from "@/lib/action-result"
import { groupStreamingProviders, subscriptionProviderIds } from "@/lib/services"
import type { StreamingPreferences } from "@/lib/streaming-preferences"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"

interface Provider { provider_id: number; provider_name: string; providerIds: number[] }
interface Region { iso_3166_1: string; english_name: string }

export function StreamingSettings({ preferences }: { preferences: StreamingPreferences }) {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [region, setRegion] = React.useState(preferences.region)
  const [ids, setIds] = React.useState(preferences.providerIds)
  const [regions, setRegions] = React.useState<Region[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  const [loading, setLoading] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let active = true
    const timer = setTimeout(() => {
      setLoading(true)
      setError(null)
      fetch(`/api/streaming?region=${region}`, { signal: controller.signal })
        .then(res => { if (!res.ok) throw new Error(); return res.json() })
        .then((data: { regions: Region[]; providers: Provider[] }) => {
          if (!active) return
          setRegions(data.regions)
          setProviders(groupStreamingProviders(data.providers.map(p => ({ id: p.provider_id, name: p.provider_name }))).map(p => ({ provider_id: p.id, provider_name: p.name, providerIds: p.providerIds })).sort((a, b) => a.provider_name.localeCompare(b.provider_name)))
        })
        .catch(() => { if (active) setError("Couldn’t load services. Retry to keep your selections.") })
        .finally(() => { if (active) setLoading(false) })
    }, 0)
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [open, region, attempt])

  async function save() {
    setSaving(true)
    setError(null)
    try {
      unwrap(await saveStreamingPreferences({ region, providerIds: ids }))
      setOpen(false)
      router.refresh()
      window.dispatchEvent(new Event("streaming-preferences-changed"))
    } catch (error) { setError(`${errorMessage(error)} Your selections are kept; retry Save.`) }
    finally { setSaving(false) }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl items-center justify-end gap-2 px-3 pt-2 text-xs text-muted-foreground sm:px-6">
      <span>Streaming region: {preferences.region}</span>
      <Dialog open={open} onOpenChange={setOpen}>
        <Button size="sm" variant="ghost" onClick={() => {
          setRegion(preferences.region); setIds(preferences.providerIds); setError(null); setOpen(true)
        }}>Streaming preferences</Button>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md" showCloseButton>
          <DialogHeader>
            <DialogTitle>Streaming preferences</DialogTitle>
            <DialogDescription>Choose your country and subscriptions. Saved once for all your devices. Availability is provided by JustWatch via TMDB.</DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1 text-sm">
            Country
            <select className="min-h-11 rounded border bg-background p-2" value={region} disabled={saving} onChange={e => {
              setRegion(e.target.value); setIds([]); setProviders([]); setLoading(true)
            }}>
              {!regions.some(r => r.iso_3166_1 === region) && <option value={region}>{region}</option>}
              {regions.map(r => <option key={r.iso_3166_1} value={r.iso_3166_1}>{r.english_name}</option>)}
            </select>
          </label>
          {loading && <p role="status" className="text-sm">Loading services…</p>}
          {error && <div role="alert" className="text-sm text-destructive">{error} <Button size="sm" variant="outline" onClick={() => setAttempt(a => a + 1)}>Retry loading</Button></div>}
          <fieldset disabled={saving || loading} className="flex max-h-64 flex-col gap-2 overflow-y-auto">
            <legend className="mb-2 text-sm font-medium">Your subscriptions</legend>
            {providers.map(p => <label key={p.provider_id} className="flex min-h-11 items-center gap-2 py-1 text-sm">
              <input type="checkbox" checked={p.providerIds.some(id => subscriptionProviderIds(ids).includes(id))} onChange={e => setIds(current => e.target.checked ? [...new Set([...current, ...p.providerIds])] : current.filter(id => !subscriptionProviderIds([id]).some(variant => p.providerIds.includes(variant))))} />
              {p.provider_name}
            </label>)}
          </fieldset>
          <p className="text-xs text-muted-foreground">No subscriptions selected means “Available to Me” is empty. After changing region, your library’s availability updates over the next few visits, or straight away with Library tools → Refresh Library → “Refresh all titles”.</p>
          <Button disabled={saving || loading || providers.length === 0} onClick={save}>{saving ? "Saving…" : "Save"}</Button>
        </DialogContent>
      </Dialog>
    </div>
  )
}
