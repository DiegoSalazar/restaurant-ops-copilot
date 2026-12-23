import { subscribe } from '@/server/changes'

type Context = { params: Promise<{ restaurantId: string }> }

const HEARTBEAT_MS = 15_000

/** Server-sent events: tells the browser which IDs changed. The browser fetches the data itself. */
export async function GET(_request: Request, { params }: Context) {
  const { restaurantId } = await params
  const encoder = new TextEncoder()
  let stop = () => {}

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text))
      // Sends the headers now, so the browser knows it is connected.
      send(': connected\n\n')
      const unsubscribe = subscribe((change) => {
        if (change === 'reload' || change.restaurantId === restaurantId) send(`data: ${JSON.stringify(change)}\n\n`)
      })
      const heartbeat = setInterval(() => send(': still here\n\n'), HEARTBEAT_MS)
      stop = () => {
        clearInterval(heartbeat)
        unsubscribe()
      }
    },
    // Runs when the browser disconnects.
    cancel: () => stop(),
  })

  return new Response(stream, {
    // no-transform stops compression, which would hold messages back.
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform' },
  })
}
