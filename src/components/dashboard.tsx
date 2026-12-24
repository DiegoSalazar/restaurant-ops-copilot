'use client'

import { cn } from 'cn'
import { ChevronUpIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useDashboard } from '@/hooks/use-dashboard'
import type { Restaurant } from '@/server/views'
import { FindingList } from './finding-list'
import { FindingPanel, type Act } from './finding-panel'
import { plural } from './format'
import { Simulator } from './simulator'

export function Dashboard({ restaurant, restaurants }: { restaurant: Restaurant; restaurants: Restaurant[] }) {
  const router = useRouter()
  const { dashboard, finding, selectedId, connected, open, refresh } = useDashboard(restaurant.id)
  const [simulatorOpen, setSimulatorOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
    <div className={cn('mx-auto max-w-7xl p-4', simulatorOpen ? 'pb-[50vh]' : 'pb-20')}>
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Restaurant Ops Copilot</h1>
        <select
          aria-label="Restaurant"
          className="rounded-md border px-2 py-1 text-sm"
          value={restaurant.id}
          onChange={(event) => router.push(`/restaurants/${event.target.value}`)}
        >
          {restaurants.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <span role="status" className="text-sm text-muted-foreground">
          {connected ? 'Live' : 'Connecting…'}
        </span>
      </header>

      {dashboard?.backlog && (
        <p role="status" className="mb-4 rounded-lg border border-amber-500 p-3 text-sm text-amber-300">
          Processing is behind: {plural(dashboard.backlog.waiting, 'update')} waiting, the oldest for{' '}
          {plural(dashboard.backlog.oldestSeconds, 'second')}. Every event is saved, but findings may be out of date.
        </p>
      )}
      {dashboard?.aiFailure && (
        <p className="mb-4 rounded-lg border border-amber-500 p-3 text-sm text-amber-300">
          The simulator is making every AI summary fail ({dashboard.aiFailure}). Turn it off in the simulator.
        </p>
      )}
      {error && (
        <p role="alert" className="mb-4 rounded-lg border border-red-500 p-3 text-sm text-red-300">
          {error}
        </p>
      )}

      {/* On a phone, the panel replaces the list. On a wider screen, they sit side by side. */}
      <main className="grid gap-6 lg:grid-cols-[24rem_1fr]">
        <div className={cn(selectedId && 'hidden lg:block')}>
          {dashboard ? (
            <FindingList
              dashboard={dashboard}
              timezone={restaurant.timezone}
              selectedId={selectedId}
              onSelect={(id) => {
                setError(null)
                open(id)
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
        </div>
        <div
          className={cn(
            'self-start',
            // Lighter than the page and raised above it, so the open finding is the focus.
            selectedId ? 'rounded-xl border bg-card p-4 shadow-2xl shadow-black/60 lg:p-6' : 'hidden lg:block lg:p-6',
          )}
        >
          {selectedId && (
            <Button size="sm" variant="ghost" className="mb-2 lg:hidden" onClick={() => open(null)}>
              Back to the list
            </Button>
          )}
          {finding ? (
            <FindingPanel key={finding.id} finding={finding} timezone={restaurant.timezone} act={act} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {selectedId ? 'Loading…' : 'Select a finding to see its evidence and what to do next.'}
            </p>
          )}
        </div>
      </main>

      {!simulatorOpen && (
        <Button
          size="icon"
          variant="secondary"
          className="fixed right-4 bottom-4 z-40 rounded-full shadow-lg"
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
