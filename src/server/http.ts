import type { z } from 'zod'

/** Parses a JSON body. Returns undefined when it isn't valid. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T | undefined> {
  const parsed = schema.safeParse(await request.json().catch(() => undefined))
  return parsed.success ? parsed.data : undefined
}

export const invalid = () => Response.json({ message: 'Invalid request' }, { status: 400 })
export const notFound = () => Response.json({ message: 'Not found' }, { status: 404 })

/** Operator actions fail only when the finding changed under the manager. */
export const saved = (ok: boolean) =>
  ok
    ? Response.json({ status: 'saved' })
    : Response.json({ message: 'This finding just changed. Check it and try again.' }, { status: 409 })
