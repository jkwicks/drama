"use client"
import * as React from "react"
import { usePathname, useSearchParams } from "next/navigation"

export function useUrlState<T extends string>(key: string, fallback: T, allowed?: readonly T[]): [T, (value: T | ((previous: T) => T)) => void] {
  const params = useSearchParams()
  const pathname = usePathname()
  React.useEffect(() => {
    try { sessionStorage.setItem(`drama-url:${pathname}`, `${pathname}${params.size ? `?${params}` : ""}`) } catch { /* Storage may be unavailable. */ }
  }, [pathname, params])
  const raw = params.get(key)
  const value = raw !== null && (!allowed || allowed.includes(raw as T)) ? raw as T : fallback
  const setValue = React.useCallback((next: T | ((previous: T) => T)) => {
    const query = new URLSearchParams(window.location.search)
    const current = query.get(key) ?? fallback
    const resolved = typeof next === "function" ? next(current as T) : next
    if (resolved === fallback) query.delete(key); else query.set(key, resolved)
    window.history.replaceState(null, "", `${pathname}${query.size ? `?${query}` : ""}`)
  }, [key, fallback, pathname])
  return [value, setValue]
}
export function useUrlPage(): [number, (value: number | ((previous: number) => number)) => void] {
  const [raw, setRaw] = useUrlState<string>("page", "1")
  const page = /^\d+$/.test(raw) ? Math.min(500, Math.max(1, Number(raw))) : 1
  const setPage = React.useCallback((next: number | ((previous: number) => number)) => {
    setRaw(previous => String(typeof next === "function" ? next(Math.min(500, Math.max(1, Number(previous) || 1))) : next))
  }, [setRaw])
  return [page, setPage]
}
