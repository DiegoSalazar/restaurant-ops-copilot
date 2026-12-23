import { saved } from '@/server/http'
import { retryAnalysis } from '@/server/operator'
import { webBoss } from '@/server/queue'

type Context = { params: Promise<{ restaurantId: string; findingId: string }> }

export async function POST(_request: Request, { params }: Context) {
  return saved(await retryAnalysis(await webBoss(), await params))
}
