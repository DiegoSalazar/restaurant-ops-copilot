import type { OpsEvent } from './events'
import type { Problem } from './problems'

/** An event plus what we learned about it. This is what findings are built from. */
export type Evidence = { event: OpsEvent; problems: Problem[] }
