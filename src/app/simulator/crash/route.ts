import { crashNextAnalysis } from '@/server/simulator'

export async function POST() {
  await crashNextAnalysis()
  return Response.json({ status: 'waiting for the next analysis' })
}
