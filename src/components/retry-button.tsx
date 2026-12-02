"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"

/** Re-renders the current page on the server, e.g. after a TMDB request failed. */
export function RetryButton({ label = "Retry" }: { label?: string }) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  return <Button variant="outline" size="sm" disabled={pending} onClick={() => startTransition(() => router.refresh())}>{pending ? "Retrying…" : label}</Button>
}
