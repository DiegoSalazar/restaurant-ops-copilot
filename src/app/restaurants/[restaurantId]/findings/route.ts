import { getDashboard } from '@/server/views'

type Context = { params: Promise<{ restaurantId: string }> }

export async function GET(_request: Request, { params }: Context) {
  return Response.json(await getDashboard((await params).restaurantId))
}
