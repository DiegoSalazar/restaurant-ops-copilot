import pg from 'pg'
import { config } from '@/config'
import { CHANGES_CHANNEL, type Change } from './notify'

/** 'reload' means we may have missed something, so the browser should fetch everything again. */
type Subscriber = (change: Change | 'reload') => void

const RECONNECT_MS = 1000

// One listening connection per web process, however many browsers are open.
const store = globalThis as { __subscribers?: Set<Subscriber> }

export function subscribe(subscriber: Subscriber): () => void {
  if (!store.__subscribers) {
    store.__subscribers = new Set()
    void listen(store.__subscribers)
  }
  const subscribers = store.__subscribers
  subscribers.add(subscriber)
  return () => subscribers.delete(subscriber)
}

async function listen(subscribers: Set<Subscriber>) {
  const publish = (change: Change | 'reload') => subscribers.forEach((send) => send(change))
  const client = new pg.Client({ connectionString: config.databaseUrl, keepAlive: true })

  let stopped = false
  const reconnect = () => {
    if (stopped) return
    stopped = true
    client.end().catch(() => {})
    setTimeout(() => void listen(subscribers), RECONNECT_MS)
  }
  client.on('error', (error) => {
    console.error('[changes] connection lost, reconnecting:', error.message)
    reconnect()
  })
  client.on('end', reconnect)
  client.on('notification', (message) => {
    if (message.payload) publish(JSON.parse(message.payload) as Change)
  })

  try {
    await client.connect()
    await client.query(`listen ${CHANGES_CHANNEL}`)
    // Anything that changed before LISTEN took effect was missed.
    publish('reload')
  } catch (error) {
    console.error('[changes] could not listen, retrying:', (error as Error).message)
    reconnect()
  }
}
