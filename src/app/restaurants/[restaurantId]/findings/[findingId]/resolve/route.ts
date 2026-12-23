import { saved } from '@/server/http'
import { resolveFinding } from '@/server/operator'

type Context = { params: Promise<{ restaurantId: string; findingId: string }> }

export async function POST(_request: Request, { params }: Context) {
  return saved(await resolveFinding(await params))
}
