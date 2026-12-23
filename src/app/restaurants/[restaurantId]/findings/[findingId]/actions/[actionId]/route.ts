import { z } from 'zod'
import { invalid, readBody, saved } from '@/server/http'
import { updateAction } from '@/server/operator'

type Context = { params: Promise<{ restaurantId: string; findingId: string; actionId: string }> }

const bodySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('todo') }),
  z.object({ status: z.literal('done') }),
  z.object({ status: z.literal('dismissed'), reason: z.enum(['not_accurate', 'not_useful', 'already_handled']) }),
])

export async function PATCH(request: Request, { params }: Context) {
  const { actionId, ...target } = await params
  const body = await readBody(request, bodySchema)
  if (!body || !/^\d{1,18}$/.test(actionId)) return invalid()
  return saved(await updateAction(target, actionId, body.status, body.status === 'dismissed' ? body.reason : null))
}
