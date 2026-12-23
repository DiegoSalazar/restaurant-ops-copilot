import { useCallback, useEffect, useRef, useState } from 'react'
import type { DashboardView, FindingDetail } from '@/server/views'

const RECONNECT_MS = 2000
const REFRESH_MS = 10_000

async function getJson<T>(url: string): Promise<T | null> {
  const response = await fetch(url, { cache: 'no-store' })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${url} returned ${response.status}`)
  return response.json() as Promise<T>
}

/**
 * Keeps the list and the selected finding current. Live messages only say that something changed.
 * The data always comes from a normal fetch, so a missed or repeated message does no harm.
 */
export function useDashboard(restaurantId: string) {
  const [dashboard, setDashboard] = useState<DashboardView | null>(null)
  const [finding, setFinding] = useState<FindingDetail | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [connected, setConnected] = useState(false)

  const selected = useRef<string | null>(null)
  const running = useRef(false)
  const again = useRef(false)

  const select = useCallback((id: string | null) => {
    selected.current = id
    setSelectedId(id)
  }, [])

  // One fetch at a time. Changes that arrive meanwhile share a single follow-up, so a burst of
  // events can't flood the server, and an old response can't overwrite a newer one.
  const refresh = useCallback(async () => {
    again.current = true
    if (running.current) return
    running.current = true
    while (again.current) {
      again.current = false
      const id = selected.current
      try {
        const [list, detail] = await Promise.all([
          getJson<DashboardView>(`/restaurants/${restaurantId}/findings`),
          id ? getJson<FindingDetail>(`/restaurants/${restaurantId}/findings/${id}`) : null,
        ])
        setDashboard(list)
        if (id !== selected.current) continue
        if (detail?.mergedInto) {
          // The finding on screen joined another one, so follow it there.
          select(detail.mergedInto)
          again.current = true
        } else {
          setFinding(detail)
        }
      } catch (error) {
        console.error('Could not load the dashboard:', error)
      }
    }
    running.current = false
  }, [restaurantId, select])

  useEffect(() => {
    let source: EventSource
    let timer: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      source = new EventSource(`/restaurants/${restaurantId}/stream`)
      // Also runs after a reconnect, when we may have missed changes.
      source.onopen = () => {
        setConnected(true)
        void refresh()
      }
      source.onmessage = () => void refresh()
      source.onerror = () => {
        setConnected(false)
        // Browsers reconnect by themselves, except after an error response.
        if (source.readyState === EventSource.CLOSED) timer = setTimeout(connect, RECONNECT_MS)
      }
    }
    connect()
    // If the worker stops, nothing changes, so no message arrives. Only asking again reveals it.
    const interval = setInterval(() => void refresh(), REFRESH_MS)
    return () => {
      clearInterval(interval)
      clearTimeout(timer)
      source.close()
    }
  }, [restaurantId, refresh])

  const open = useCallback(
    (id: string | null) => {
      select(id)
      void refresh()
    },
    [select, refresh],
  )

  return {
    dashboard,
    // Never show one finding's details under another one's selection.
    finding: finding?.id === selectedId ? finding : null,
    selectedId,
    connected,
    open,
    refresh,
  }
}
