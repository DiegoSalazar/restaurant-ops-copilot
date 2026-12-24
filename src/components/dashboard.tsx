'use client'

import { cn } from 'cn'
import { ChevronUpIcon, XIcon } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useDashboard } from '@/hooks/use-dashboard'
import type { Restaurant } from '@/server/views'
import { FindingList } from './finding-list'
import { FindingPanel, type Act } from './finding-panel'
import { plural } from './format'
import { Header } from './header'
import { Simulator } from './simulator'

export function Dashboard({ restaurant, restaurants }: { restaurant: Restaurant; restaurants: Restaurant[] }) {
  const { dashboard, finding, selectedId, connected, open, refresh } = useDashboard(restaurant.id)
  const [simulatorOpen, setSimulatorOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const select = useCallback(
    (id: string | null) => {
      setError(null)
      open(id)
    },
    [open],
  )

  useEffect(() => {
    if (!selectedId) return
    const onKeyDown = (event: KeyboardEvent) => {
      // An open menu or the simulator handles Escape first, and marks the event as used.
      if (event.key === 'Escape' && !event.defaultPrevented) select(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, select])

  const actionable = dashboard && dashboard.open.filter((f) => f.processing === 'ready' && f.topAction).length

  const act: Act = async (path, method, body) => {
    setError(null)
    try {
      const response = await fetch(`/restaurants/${restaurant.id}/findings/${selectedId}/${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      if (!response.ok) setError(((await response.json()) as { message: string }).message)
    } catch {
      setError('Could not save. Check your connection and try again.')
    }
    await refresh()
  }

  return (
    // The space at the bottom keeps the simulator and its button from covering anything.
    <div className={simulatorOpen ? 'pb-[calc(60vh+2rem)]' : 'pb-20'}>
      <Header restaurant={restaurant} restaurants={restaurants} connected={connected} actionable={actionable} />
      <div className="mx-auto max-w-screen-2xl p-4 pt-6">
        {dashboard?.backlog && (
          <p role="status" className="mb-4 rounded-lg border border-amber-500 p-3 text-sm text-amber-300">
            Processing is behind: {plural(dashboard.backlog.waiting, 'update')} waiting, the oldest for{' '}
            {plural(dashboard.backlog.oldestSeconds, 'second')}. Every event is saved, but findings may be out of date.
          </p>
        )}
        {dashboard?.aiFailure && (
          <p className="mb-4 rounded-lg border border-amber-500 p-3 text-sm text-amber-300">
            {dashboard.aiFailure === 'unsupported_claims'
              ? 'The simulator is writing every AI summary, with unsupported claims for our checks to catch.'
              : `The simulator is making every AI summary fail (${dashboard.aiFailure}).`}{' '}
            Turn it off in the simulator.
          </p>
        )}
        {error && (
          <p role="alert" className="mb-4 rounded-lg border border-red-500 p-3 text-sm text-red-300">
            {error}
          </p>
        )}

        {/* On a phone, the panel replaces the list. On a wider screen, the list narrows to make room for it. */}
        <main className="lg:flex lg:gap-6">
          <div
            className={cn(
              'min-w-0 transition-[width] duration-200 ease-out motion-reduce:transition-none',
              selectedId ? 'hidden lg:block lg:w-96' : 'w-full',
            )}
          >
            {dashboard ? (
              <FindingList
                dashboard={dashboard}
                timezone={restaurant.timezone}
                selectedId={selectedId}
                onSelect={(id) => select(id === selectedId ? null : id)}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Loading…</p>
            )}
          </div>
          {selectedId && (
            // Lighter than the page and raised above it, so the open finding is the focus.
            <div className="min-w-0 flex-1 animate-in self-start rounded-xl border bg-card p-4 shadow-2xl shadow-black/60 duration-200 fade-in-0 motion-reduce:animate-none lg:p-6">
              <Button size="sm" variant="ghost" className="mb-2 lg:hidden" onClick={() => select(null)}>
                Back to the list
              </Button>
              {/* Stays in the corner while the page scrolls. It has no height, so it takes no space. */}
              <div className="sticky top-4 z-10 -mt-2 -mr-2 mb-2 hidden h-0 justify-end lg:flex">
                <Button
                  size="icon"
                  variant="ghost"
                  className="bg-card"
                  aria-label="Close finding"
                  title="Close (Esc)"
                  onClick={() => select(null)}
                >
                  <XIcon />
                </Button>
              </div>
              {finding ? (
                <FindingPanel key={finding.id} finding={finding} timezone={restaurant.timezone} act={act} />
              ) : (
                <p className="text-sm text-muted-foreground">Loading…</p>
              )}
            </div>
          )}
        </main>
      </div>

      {!simulatorOpen && (
        <Button
          size="icon"
          variant="outline"
          className="simulator fixed right-4 bottom-4 z-40 border-2 border-foreground shadow-lg shadow-black"
          aria-label="Simulator"
          title="Simulator"
          onClick={() => setSimulatorOpen(true)}
        >
          <ChevronUpIcon />
        </Button>
      )}
      <Simulator
        restaurantId={restaurant.id}
        finding={finding}
        aiFailure={dashboard?.aiFailure ?? null}
        open={simulatorOpen}
        onOpenChange={setSimulatorOpen}
        onAiFailureChange={() => void refresh()}
      />
    </div>
  )
}
