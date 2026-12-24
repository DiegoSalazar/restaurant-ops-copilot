import { cn } from 'cn'
import { ChevronsUpDownIcon } from 'lucide-react'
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
import { RestaurantIcon } from './restaurant-icon'
import opsLogo from './ops-logo.svg'
import sauceLogo from './sauce-logo.svg'

type Props = { restaurant: Restaurant; restaurants: Restaurant[]; connected: boolean }

export function Header({ restaurant, restaurants, connected }: Props) {
  return (
    <header className="border-b-2 border-sauce bg-card shadow-lg shadow-black/40">
      <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center gap-x-5 gap-y-3 px-4 py-4">
        {/* Plain img tags, because next/image does nothing useful for SVGs this small. */}
        <img src={sauceLogo.src} alt="Sauce" className="h-7 w-auto" />
        <h1 className="border-l pl-5">
          <img src={opsLogo.src} alt="Restaurant Ops Copilot" className="h-12 w-auto" />
        </h1>
        <div className="flex items-center gap-4 sm:ml-auto">
          <span role="status" className="flex items-center gap-2 text-sm">
            <span aria-hidden className={cn('size-2 rounded-full', connected ? 'bg-mint' : 'animate-pulse bg-gold')} />
            {connected ? 'Live' : 'Connecting…'}
          </span>
          <RestaurantPicker restaurant={restaurant} restaurants={restaurants} />
        </div>
      </div>
    </header>
  )
}

function RestaurantPicker({ restaurant, restaurants }: Omit<Props, 'connected'>) {
  const router = useRouter()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={`Restaurant: ${restaurant.name}`} className="h-12 gap-3 px-2.5">
          <RestaurantIcon restaurantId={restaurant.id} />
          <span className="font-semibold">{restaurant.name}</span>
          <ChevronsUpDownIcon className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-64">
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
