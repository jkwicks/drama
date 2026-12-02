"use client"

import * as React from "react"
import { Button } from "@/components/ui/button"

export function useMutationFeedback() {
  const [retry, setRetry] = React.useState<(() => void) | null>(null)
  return {
    clear: () => setRetry(null),
    fail: (action: () => void) => setRetry(() => action),
    message: retry ? (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        Couldn’t save the change. Your previous state is restored.
        <Button size="sm" variant="outline" onClick={retry}>Retry</Button>
      </div>
    ) : null,
  }
}
