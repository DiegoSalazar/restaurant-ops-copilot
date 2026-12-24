import { cn } from 'cn'
import { PizzaIcon, SoupIcon, StoreIcon, SunIcon, type LucideIcon } from 'lucide-react'

/** Made-up logos for the demo restaurants. Real ones would come from the restaurant's profile. */
const LOGOS: Record<string, { Icon: LucideIcon; color: string }> = {
  rest_123: { Icon: PizzaIcon, color: 'bg-sauce text-white' },
  rest_456: { Icon: SoupIcon, color: 'bg-gold text-ink' },
  rest_789: { Icon: SunIcon, color: 'bg-mint text-ink' },
}
const DEFAULT_LOGO = { Icon: StoreIcon, color: 'bg-secondary text-foreground' }

export function RestaurantIcon({ restaurantId }: { restaurantId: string }) {
  const { Icon, color } = LOGOS[restaurantId] ?? DEFAULT_LOGO
  return (
    <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', color)}>
      <Icon className="size-5" />
    </span>
  )
}
