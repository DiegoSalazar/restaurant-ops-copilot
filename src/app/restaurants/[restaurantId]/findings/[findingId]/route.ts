import { notFound } from '@/server/http'
import { getFinding } from '@/server/views'

type Context = { params: Promise<{ restaurantId: string; findingId: string }> }

export async function GET(_request: Request, { params }: Context) {
  const { restaurantId, findingId } = await params
  const finding = await getFinding(restaurantId, findingId)
  return finding ? Response.json(finding) : notFound()
}
