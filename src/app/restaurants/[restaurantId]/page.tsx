import { notFound } from 'next/navigation'
import { Dashboard } from '@/components/dashboard'
import { listRestaurants } from '@/server/views'

type Props = { params: Promise<{ restaurantId: string }> }

export default async function Page({ params }: Props) {
  const { restaurantId } = await params
  const restaurants = await listRestaurants()
  const restaurant = restaurants.find((r) => r.id === restaurantId)
  if (!restaurant) notFound()
  // The key gives each restaurant fresh state, so nothing leaks from one to the next.
  return <Dashboard key={restaurant.id} restaurant={restaurant} restaurants={restaurants} />
}
