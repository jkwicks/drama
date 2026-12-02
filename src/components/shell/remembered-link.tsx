"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"

/**
 * A navigation link that returns to the filters you last used on that page
 * (remembered by useUrlState in sessionStorage). Modified clicks behave normally.
 */
export function RememberedLink({ href, ...props }: React.ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter()
  return <Link href={href} {...props} onClick={event => {
    props.onClick?.(event)
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    try {
      const remembered = sessionStorage.getItem(`drama-url:${href}`)
      if (remembered && remembered !== href && remembered.startsWith(`${href}?`)) { event.preventDefault(); router.push(remembered) }
    } catch { /* Follow the regular link if storage is unavailable. */ }
  }} />
}
