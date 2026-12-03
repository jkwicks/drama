"use client"
import * as React from "react"
import { refreshLibrary, getRefreshTitles } from "@/app/actions/sync"
import { errorMessage, unwrap } from "@/lib/action-result"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function RefreshLibraryDialog() {
  const [open, setOpen] = React.useState(false)
  const [running, setRunning] = React.useState(false)
  const [progress, setProgress] = React.useState({ done: 0, total: 0, updated: 0 })
  const [failures, setFailures] = React.useState<{ id: string; title: string }[]>([])
  const [message, setMessage] = React.useState("")
  const runningRef = React.useRef(false)
  const mounted = React.useRef(true)
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  async function run(retry = false) {
    if (runningRef.current) return
    runningRef.current = true; setRunning(true); setMessage("")
    try {
      const titles = retry ? failures : unwrap(await getRefreshTitles())
      setProgress({ done: 0, total: titles.length, updated: 0 }); setFailures([])
      const failed: typeof failures = []
      let updated = 0
      for (let i = 0; i < titles.length; i++) {
        if (!mounted.current) break
        const title = titles[i]
        setMessage(`Refreshing ${title.title}…`)
        try { const result = unwrap(await refreshLibrary([title.id])); updated += result.updated; failed.push(...result.failures) }
        catch { failed.push(title) }
        setFailures([...failed]); setProgress({ done: i + 1, total: titles.length, updated })
      }
      setMessage(`Refreshed ${updated} of ${titles.length} titles. ${failed.length ? "Failed titles retained their previous data." : "Refresh complete."}`)
    } catch (error) { setMessage(errorMessage(error)) }
    finally { runningRef.current = false; setRunning(false) }
  }
  return <Dialog open={open} onOpenChange={setOpen}>
    <Button variant="outline" onClick={() => setOpen(true)}>Refresh library</Button>
    <DialogContent className="max-h-[85vh] overflow-y-auto" showCloseButton>
      <DialogHeader><DialogTitle>Refresh library</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">Refresh metadata, streaming availability and airing information. Closing this dialog leaves the refresh running.</p>
      <progress className="w-full" value={progress.done} max={progress.total || 1} aria-label="Library refresh progress" />
      <p role="status" className="text-sm">{progress.done} / {progress.total} · {message}</p>
      {failures.length > 0 && <><h3 className="font-medium">Failed titles</h3><ul className="list-inside list-disc text-sm">{failures.map(title => <li key={title.id}>{title.title}</li>)}</ul><Button disabled={running} onClick={() => void run(true)}>Retry failed titles</Button></>}
      <Button disabled={running} onClick={() => void run()}>{running ? "Refreshing…" : "Refresh all titles"}</Button>
    </DialogContent>
  </Dialog>
}
