import { redirect } from 'next/navigation'
import { listRestaurants } from '@/server/views'

// Without this, Next.js would query the database once, during the build.
export const dynamic = 'force-dynamic'

/** There's no login yet, so start with the first restaurant. */
export default async function Page() {
  const [first] = await listRestaurants()
  if (!first) return <p className="p-8">No restaurants yet.</p>
  redirect(`/restaurants/${first.id}`)
}
