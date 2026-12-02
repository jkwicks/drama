"use client"

import * as React from "react"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

export interface ToastOptions {
  message: string
  action?: { label: string; run: () => Promise<void> | void }
  /** Milliseconds before it closes by itself. Default 6 s. */
  duration?: number
}

const EVENT = "drama-toast"

/** Shows a message at the bottom of the screen, above the phone tab bar. One at a time; a new one replaces the old. */
export function showToast(options: ToastOptions) {
  window.dispatchEvent(new CustomEvent<ToastOptions>(EVENT, { detail: options }))
}

/** Rendered once in the root layout. Phase 5 uses it for "Marked S2 E8 · Undo". */
export function Toaster() {
  const [toast, setToast] = React.useState<(ToastOptions & { id: number }) | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    let id = 0
    const listener = (event: Event) => { setFailed(false); setToast({ ...(event as CustomEvent<ToastOptions>).detail, id: ++id }) }
    window.addEventListener(EVENT, listener)
    return () => window.removeEventListener(EVENT, listener)
  }, [])
  React.useEffect(() => {
    if (!toast || busy || failed) return
    const timer = setTimeout(() => setToast(current => current?.id === toast.id ? null : current), toast.duration ?? 6000)
    return () => clearTimeout(timer)
  }, [toast, busy, failed])

  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tab-bar)+env(safe-area-inset-bottom)+0.75rem)] z-50 flex justify-center px-(--gutter) md:bottom-6">
      {toast && (
        <div role="status" className="pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-xl bg-surface-3 py-1 pr-1 pl-4 text-sm shadow-lg ring-1 ring-white/10 animate-in fade-in-0 slide-in-from-bottom-2">
          <span className="flex-1">{failed ? `${toast.action?.label ?? "That"} didn’t work. Try again.` : toast.message}</span>
          {toast.action && (
            <Button variant="ghost" className="text-primary" disabled={busy} onClick={async () => {
              setBusy(true)
              try { await toast.action!.run(); setToast(null) } catch { setFailed(true) } finally { setBusy(false) }
            }}>{toast.action.label}</Button>
          )}
          <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setToast(null)}><XIcon /></Button>
        </div>
      )}
    </div>
  )
}
