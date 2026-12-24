import { cn } from 'cn'
import { ChevronsUpDownIcon, ListTodoIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Restaurant } from '@/server/views'
import { plural } from './format'
import { RestaurantIcon } from './restaurant-icon'
import opsLogo from './ops-logo.svg'
import sauceLogo from './sauce-logo.svg'

type Props = {
  restaurant: Restaurant
  restaurants: Restaurant[]
  connected: boolean
  /** Open findings with a current analysis and a step left to do. Null while loading. */
  actionable: number | null
}

export function Header({ restaurant, restaurants, connected, actionable }: Props) {
  return (
    <header className="border-b-2 border-sauce bg-card shadow-lg shadow-black/40">
      <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center gap-x-5 gap-y-3 px-4 py-4">
        {/* Plain img tags, because next/image does nothing useful for SVGs this small. */}
        <img src={sauceLogo.src} alt="Sauce" className="h-7 w-auto" />
        <h1 className="border-l pl-5">
          <img src={opsLogo.src} alt="Restaurant Ops Copilot" className="h-12 w-auto" />
        </h1>
        <RestaurantPicker restaurant={restaurant} restaurants={restaurants} />
        <div className="flex items-center gap-5 text-sm sm:ml-auto">
          {actionable !== null && (
            <span className="flex items-center gap-1.5" title="Open findings with a step to do. Every step was checked against the events.">
              <ListTodoIcon aria-hidden className="size-5 text-mint" />
              {plural(actionable, 'actionable')}
            </span>
          )}
          <span role="status" className="flex items-center gap-2">
            <span aria-hidden className={cn('size-2 rounded-full', connected ? 'bg-mint' : 'animate-pulse bg-gold')} />
            {connected ? 'Live' : 'Connecting…'}
          </span>
        </div>
      </div>
    </header>
  )
}

function RestaurantPicker({ restaurant, restaurants }: Pick<Props, 'restaurant' | 'restaurants'>) {
  const router = useRouter()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={`Restaurant: ${restaurant.name}`} className="h-14 gap-3 px-3">
          <RestaurantIcon restaurantId={restaurant.id} />
          <span className="text-lg font-semibold">{restaurant.name}</span>
          <ChevronsUpDownIcon className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        <DropdownMenuRadioGroup
          value={restaurant.id}
          onValueChange={(id) => router.push(`/restaurants/${id}`)}
        >
          {restaurants.map((r) => (
            <DropdownMenuRadioItem key={r.id} value={r.id} className="gap-3 py-2">
              <RestaurantIcon restaurantId={r.id} />
              {r.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
