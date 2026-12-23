import { z } from 'zod'
import { invalid, readBody, saved } from '@/server/http'
import { markReviewed } from '@/server/operator'

type Context = { params: Promise<{ restaurantId: string; findingId: string }> }

const bodySchema = z.object({ evidenceVersion: z.number().int() })

export async function POST(request: Request, { params }: Context) {
  const body = await readBody(request, bodySchema)
  if (!body) return invalid()
  return saved(await markReviewed(await params, body.evidenceVersion))
}
