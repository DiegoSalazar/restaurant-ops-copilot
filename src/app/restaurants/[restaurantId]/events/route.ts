import { ingestEvent } from '@/server/ingest'
import { webBoss } from '@/server/queue'

type Context = { params: Promise<{ restaurantId: string }> }

export async function POST(request: Request, { params }: Context) {
  const { restaurantId } = await params
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json(
      { status: 'invalid', errors: [{ field: 'body', message: 'must be valid JSON' }] },
      { status: 400 },
    )
  }

  const result = await ingestEvent(await webBoss(), restaurantId, body)
  switch (result.status) {
    case 'accepted':
      return Response.json({ event_id: result.eventId, status: 'accepted' }, { status: 202 })
    case 'duplicate':
      return Response.json({ event_id: result.eventId, status: 'duplicate' }, { status: 200 })
    case 'conflict':
      return Response.json(
        {
          event_id: result.eventId,
          status: 'conflict',
          message: 'This event_id was already used for different content. The original was kept.',
        },
        { status: 409 },
      )
    case 'busy':
      return Response.json(
        { status: 'busy', message: 'Too many events are waiting. Send this one again later.' },
        { status: 429, headers: { 'retry-after': '10' } },
      )
    case 'invalid':
      return Response.json(result, { status: 400 })
    case 'unknown_restaurant':
      return Response.json({ status: 'not_found', message: 'Unknown restaurant' }, { status: 404 })
  }
}
