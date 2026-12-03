"use client"
import * as React from "react"
import { exportLibrary, importLibrary } from "@/app/actions/backup"
import { getRemovedDramas, restoreDrama } from "@/app/actions/library"
import { ActionError, errorMessage, unwrap } from "@/lib/action-result"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function LibraryTools() {
  const [open, setOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState("")
  const [backup, setBackup] = React.useState("")
  const [mode, setMode] = React.useState<"skip" | "replace">("skip")
  const [removed, setRemoved] = React.useState<{id: string; title: string}[]>([])
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage("")
    try { await action() } catch (error) { setMessage(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <Dialog open={open} onOpenChange={setOpen}>
    <Button variant="outline" onClick={() => { setOpen(true); void run(async () => setRemoved(unwrap(await getRemovedDramas()))) }}>Backup & recovery</Button>
    <DialogContent className="max-h-[85vh] overflow-y-auto" showCloseButton>
      <DialogHeader><DialogTitle>Backup & recovery</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">Export before importing. Skip keeps existing titles; replace restores saved data for matching IDs or TMDB matches. Invalid imports leave the library unchanged. Removed titles are included in backups.</p>
      <fieldset disabled={busy} className="flex flex-col gap-3">
        <Button onClick={() => void run(async () => {
          const url = URL.createObjectURL(new Blob([unwrap(await exportLibrary())], { type: "application/json" }))
          const link = document.createElement("a"); link.href = url; link.download = `drama-library-${new Date().toISOString().slice(0,10)}.json`
          // Revoking straight after click() can cancel the download (Safari, and Chromium in tests).
          document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
        })}>Export library</Button>
        <label className="text-sm">Choose backup<input type="file" accept=".json,application/json" className="block min-h-11 w-full" onChange={e => void run(async () => { const file = e.target.files?.[0]; if (!file) return; if (file.size > 10_000_000) throw new ActionError("The backup is larger than 10 MB."); setBackup(await file.text()) })} /></label>
        <label className="text-sm">Duplicates<select className="ml-2 min-h-11 rounded bg-muted px-2" value={mode} onChange={e => setMode(e.target.value as typeof mode)}><option value="skip">Skip existing titles</option><option value="replace">Replace existing titles</option></select></label>
        <Button disabled={!backup} onClick={() => void run(async () => { const result = unwrap(await importLibrary(backup, mode)); setMessage(`Imported ${result.imported}; skipped ${result.skipped}.`); setBackup(""); setRemoved(unwrap(await getRemovedDramas())) })}>Import backup</Button>
        <h3 className="font-medium">Removed titles</h3>
        {!removed.length && <p className="text-sm text-muted-foreground">No removed titles.</p>}
        {removed.map(drama => <div key={drama.id} className="flex items-center justify-between gap-2"><span>{drama.title}</span><Button variant="outline" onClick={() => void run(async () => { unwrap(await restoreDrama(drama.id)); setRemoved(unwrap(await getRemovedDramas())) })}>Restore</Button></div>)}
      </fieldset>
      <p role="status" className="text-sm">{busy ? "Working…" : message}</p>
    </DialogContent>
  </Dialog>
}
