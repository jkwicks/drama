"use client"

import * as React from "react"
import { Button } from "@/components/ui/button"
import { errorMessage } from "@/lib/action-result"

/**
 * Shows why a change failed, with a Retry button. Pass the caught error to
 * `fail`: messages returned by server actions (via `unwrap`) are shown as they
 * are; anything else means the app couldn't be reached.
 */
export function useMutationFeedback() {
  const [failure, setFailure] = React.useState<{ message: string; retry: () => void } | null>(null)
  return {
    clear: () => setFailure(null),
    fail: (retry: () => void, error?: unknown) => setFailure({ message: errorMessage(error), retry }),
    message: failure ? (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        {failure.message}
        <Button size="sm" variant="outline" onClick={failure.retry}>Retry</Button>
      </div>
    ) : null,
  }
}
