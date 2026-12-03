"use client"

import * as React from "react"
import { XIcon } from "lucide-react"
import { errorMessage } from "@/lib/action-result"
import { Button } from "@/components/ui/button"

export interface ToastAction { label: string; run: () => Promise<void> | void }

export interface ToastOptions {
  message: string
  /** One button, e.g. Undo. */
  action?: ToastAction
  /** Several buttons, e.g. Undo and "Start Season 3". Shown after `action`. */
  actions?: ToastAction[]
  /** Milliseconds before it closes by itself. Default 6 s. */
  duration?: number
}

const EVENT = "drama-toast"

/** Shows a message at the bottom of the screen, above the phone tab bar. One at a time; a new one replaces the old. */
export function showToast(options: ToastOptions) {
  window.dispatchEvent(new CustomEvent<ToastOptions>(EVENT, { detail: options }))
}

/**
 * Rendered once in the root layout. Used for "Marked S2 E8 · Undo",
 * "Removed … · Undo" and action errors. While an action runs or after one
 * fails, it stays open; a failure shows the error in place of the message.
 */
export function Toaster() {
  const [toast, setToast] = React.useState<(ToastOptions & { id: number }) | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [failure, setFailure] = React.useState<string | null>(null)
  React.useEffect(() => {
    let id = 0
    const listener = (event: Event) => { setFailure(null); setToast({ ...(event as CustomEvent<ToastOptions>).detail, id: ++id }) }
    window.addEventListener(EVENT, listener)
    return () => window.removeEventListener(EVENT, listener)
  }, [])
  React.useEffect(() => {
    if (!toast || busy || failure) return
    const timer = setTimeout(() => setToast(current => current?.id === toast.id ? null : current), toast.duration ?? 6000)
    return () => clearTimeout(timer)
  }, [toast, busy, failure])

  const actions = toast ? [...(toast.action ? [toast.action] : []), ...(toast.actions ?? [])] : []
  async function run(action: ToastAction) {
    const id = toast?.id
    setBusy(true)
    try {
      await action.run()
      // Close only this toast: the action may have shown a new one.
      setToast(current => current?.id === id ? null : current)
    } catch (error) {
      setFailure(`${action.label} didn’t work: ${errorMessage(error)}`)
    } finally { setBusy(false) }
  }

  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tab-bar)+env(safe-area-inset-bottom)+0.75rem)] z-50 flex justify-center px-(--gutter) md:bottom-6">
      {toast && (
        <div role="status" className="pointer-events-auto flex w-full max-w-md items-center gap-1 rounded-xl bg-surface-3 py-1 pr-1 pl-4 text-sm shadow-lg ring-1 ring-white/10 animate-in fade-in-0 slide-in-from-bottom-2">
          <span className="flex-1 py-2">{failure ?? toast.message}</span>
          {actions.map(action => (
            <Button key={action.label} variant="ghost" className="min-h-11 shrink-0 px-3 text-primary" disabled={busy} onClick={() => void run(action)}>{action.label}</Button>
          ))}
          <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label="Dismiss" onClick={() => setToast(null)}><XIcon /></Button>
        </div>
      )}
    </div>
  )
}
