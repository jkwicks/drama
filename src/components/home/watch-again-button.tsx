"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { RotateCcwIcon } from "lucide-react"
import { startViewing } from "@/app/actions/progress"
import { unwrap } from "@/lib/action-result"
import { useMutationFeedback } from "@/components/mutation-feedback"
import { Button } from "@/components/ui/button"
import { showToast } from "@/components/toast"

/** "Watch again" on the Due for a rewatch rail: a new season 1 viewing, kept alongside the first (unchanged from the Rewatch dialog). */
export function WatchAgainButton({ dramaId, title }: { dramaId: string; title: string }) {
  const router = useRouter()
  const feedback = useMutationFeedback()
  const [pending, startTransition] = React.useTransition()
  function start() {
    feedback.clear()
    startTransition(async () => {
      try {
        unwrap(await startViewing(dramaId, 1))
        showToast({ message: `Started a rewatch of “${title}”.` })
        router.refresh()
      } catch (error) { feedback.fail(start, error) }
    })
  }
  return (
    <div className="flex flex-col gap-1">
      <Button variant="outline" className="w-full gap-1.5" disabled={pending} onClick={start}>
        <RotateCcwIcon aria-hidden="true" />{pending ? "Starting…" : "Watch again"}
      </Button>
      {feedback.message}
    </div>
  )
}
