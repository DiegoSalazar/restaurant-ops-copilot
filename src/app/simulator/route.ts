import { z } from 'zod'
import { invalid, readBody } from '@/server/http'
import { setAiFailure } from '@/server/simulator'

const bodySchema = z.object({ aiFailure: z.enum(['timeout', 'malformed', 'unsupported_claims']).nullable() })

export async function PUT(request: Request) {
  const body = await readBody(request, bodySchema)
  if (!body) return invalid()
  await setAiFailure(body.aiFailure)
  return Response.json(body)
}
