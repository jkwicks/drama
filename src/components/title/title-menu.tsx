"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Menu } from "@base-ui/react/menu"
import { EllipsisIcon } from "lucide-react"
import { removeDrama, restoreDrama } from "@/app/actions"
import { errorMessage, unwrap } from "@/lib/action-result"
import type { WatchStatus } from "@/generated/prisma/enums"
import { EditDramaDialog } from "@/components/edit-drama-dialog"
import { showToast } from "@/components/toast"

const itemClass = "flex min-h-11 cursor-default items-center rounded-lg px-3 text-sm outline-none select-none data-highlighted:bg-surface-3"

/** The hero's "⋯" menu for library titles: Edit / replace match, and Remove with Undo (Phase 4.3). */
export function TitleMenu({ drama }: { drama: { id: string; title: string; status: WatchStatus; lastWatched: Date | null } }) {
  const router = useRouter()
  const [editing, setEditing] = React.useState(false)

  async function remove() {
    try {
      unwrap(await removeDrama(drama.id))
      router.refresh()
      showToast({ message: `Removed “${drama.title}” from your library.`, action: { label: "Undo", run: async () => { unwrap(await restoreDrama(drama.id)); router.refresh() } } })
    } catch (error) {
      showToast({ message: errorMessage(error), action: { label: "Retry", run: remove } })
    }
  }

  return (
    <>
      <Menu.Root>
        <Menu.Trigger aria-label="More actions" className="flex size-11 items-center justify-center rounded-full bg-surface-0/70 text-foreground ring-1 ring-white/15 backdrop-blur-md hover:bg-surface-2 data-popup-open:bg-surface-2">
          <EllipsisIcon className="size-5" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={6} align="end" className="z-50 outline-none">
            <Menu.Popup className="min-w-52 origin-(--transform-origin) rounded-xl bg-surface-2 p-1 shadow-lg ring-1 ring-white/10 outline-none transition-[scale,opacity] duration-(--dur-fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
              <Menu.Item className={itemClass} onClick={() => setEditing(true)}>Edit / replace match</Menu.Item>
              <Menu.Separator className="mx-2 my-1 h-px bg-white/10" />
              <Menu.Item className={`${itemClass} text-destructive`} onClick={() => void remove()}>Remove from library</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <EditDramaDialog drama={drama} open={editing} onOpenChange={setEditing} showRemove={false}
        onReplaced={tmdbId => { setEditing(false); router.replace(`/title/${tmdbId}`) }} />
    </>
  )
}
