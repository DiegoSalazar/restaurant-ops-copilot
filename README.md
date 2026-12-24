# Restaurant Ops Copilot

Turns a restaurant's events into a ranked list of findings, with a next step for each and every claim linked to its evidence.

**[View the slides](https://docs.google.com/presentation/d/1HeYphqCwXMNgSmeck_HECXH3BR09jKupfCJUNj4-5XE/edit?usp=sharing)**

![Timeline of December 23, 2026, Eastern time. Planning, 2 h: questions, design decisions, written plan. Build 1, 2.5 h: event API, queue, worker, dashboard, simulator, claim checks, real AI model, crash recovery. Break, 30 min. Build 2, 1 h: clearer next steps, Sauce branding, edge-case samples. Break, 30 min. Build 3, 30 min: 100,000-event results, AI rewrites, crash button. Dinner, 1.5 h. Build 4, 1 h: second claim check, shared AI limits, faster large findings. Done at 11:30 PM after about 5 h of building, with all seven event types working and 112 tests passing. Times are approximate.](docs/build-timeline.svg)

## Run it

You need Docker. No API key is required.

```sh
docker compose up --build
```

Wait for `[worker] ready`, then open http://localhost:3000. Port taken? Put `PORT=3001` in front. `docker compose down -v` stops the app and clears its data.

Without a key, a scripted AI answers, labeled "Simulated". For a real model, put one of these in `.env` and start again:

```sh
# Claude
ANTHROPIC_API_KEY=your-key

# Or any server that speaks OpenAI's chat format, such as NVIDIA's
AI_BASE_URL=https://integrate.api.nvidia.com/v1
AI_API_KEY=your-key
AI_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
# Optional: a stronger model for the second claim check
AI_JUDGE_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
AI_REQUEST_OPTIONS='{"chat_template_kwargs":{"enable_thinking":false}}'
```

`AI_ENV_FILE=none docker compose up --build` ignores `.env`. `npm run dev:docker` runs with hot reload.

## Try it

Open the simulator with the light square button at the bottom right. Start with an empty database, because new events can join open findings.

| Do this | You should see |
| --- | --- |
| **Assignment sample** | One High finding. Click a number in the summary to see its event |
| Set **Simulate the AI** to **Unsupported claims**, then **Assignment sample** | The rejected claims and the reasons, under **How this was made** |
| **Same event 5 times** | One `202` and four `200`, "Already received, no change" |
| **Send an event twice, then crash the worker** | The finding completes within about 30 seconds. Not available with hot reload |
| Set **Simulate the AI** to **Timeout** or **Malformed output**, then send an event | Retries, then **Failed**, with the evidence kept and a **Retry analysis** button |

Other buttons send shuffled events, a conflicting ID, an invalid event, prompt injection and a 1,000-event burst.

## Architecture

```mermaid
flowchart LR
  subgraph browser["Browser (frontend)"]
    UI["Dashboard and simulator"]
  end
  subgraph web["web container"]
    API["Next.js API"]
    SSE["Live update stream"]
  end
  subgraph postgres["postgres container"]
    DB[("Tables: events, findings, analyses, actions")]
    Q[["pg-boss queue: group, analyze, dead letter"]]
  end
  subgraph worker["worker container"]
    G["Group: attach the event to a finding"]
    A["Analyze: build facts, ask, check, save"]
  end
  subgraph boundary["AI boundary: text in, untrusted JSON out"]
    AI["Claude, an OpenAI-style server, or the scripted AI"]
  end

  UI -->|"POST event"| API
  API -->|"event"| DB
  API -->|"job, same transaction"| Q
  Q -->|"group job"| G
  G -->|"customer text"| AI
  G -->|"evidence and priority"| DB
  G -->|"analyze job, 3 seconds later"| Q
  Q --> A
  A -->|"facts, events, unknowns"| AI
  A -->|"checked result"| DB
  DB -.->|"NOTIFY: which IDs changed"| SSE
  SSE -.->|"server-sent event"| UI
  UI -->|"fetch the current data"| API
```

- **Frontend** (Next.js, React): the ranked list, detail panel and simulator. One hook keeps the data current.
- **API** (Next.js): validates and saves events, serves findings, saves actions. Never calls the AI.
- **Database** (Postgres): the only permanent record.
- **Queue** (pg-boss, same Postgres): holds jobs, notices dead workers, keeps failed jobs.
- **Worker** (separate process): grouping, priority, AI calls, claim checks and retries.
- **AI provider**: untrusted until code has checked its answer.
- **Live updates**: Postgres `NOTIFY` and server-sent events carry only IDs, and the browser fetches current data, so a lost or repeated one does no harm.

`POST /restaurants/:id/events` returns `202` new, `200` duplicate, `409` reused ID with different content, `400` invalid, `404` unknown restaurant, or `429` queue full.

## What the AI does and what code does

| Code | AI |
| --- | --- |
| Validates events and removes duplicates | Names the problems in customer text |
| Groups events and sets the priority | Writes the title and summary |
| Checks every claim the AI makes | Suggests next steps |
| Limits AI calls | Checks the title and summary a second time |

**Grouping:** an event joins an open finding if they share an order, or a problem less than 4 hours apart.

**Priority:** High is a 40+ minute delay, two customer reports of one problem, or a closed store. Medium is a 20+ minute delay, one customer report, a cancellation or a refund.

**Claim checks:** every sentence must cite its events.

1. **Code** rejects a sentence that cites an event outside the finding, uses a number its events don't contain, or claims something they don't show.
2. **A second AI call** looks for what code can't see, such as "42 orders" for a 42-minute delay. It must quote the unsupported words, code ignores a quote that isn't there, and it can only remove claims. If it fails, the code checks stand and the page says so.

The AI gets one rewrite, with the reasons. Whatever fails again is removed.

I tested the checks on 26 statements that Claude wrote and labeled, half of them unsupported. Code alone caught 1 of 13. With the 120B model it was 13 of 13, the same in three runs. Both wrongly rejected 1 of the 13 supported ones. The smaller 30B model caught 12 but wrongly rejected 4. The set is small and the prompt was tuned on it, so expect lower scores on real findings. To repeat it with whichever model is set up: `docker compose exec worker node_modules/.bin/tsx scripts/evaluate.ts`.

**Prompt injection:** customer text is sent as data, and the AI has no tools. At worst, a hostile review mislabels its own problem or plants a sentence, which still has to pass the checks.

## Reliability

### Duplicates

Restaurant ID plus event ID is the primary key, so Postgres keeps one copy and the rest create no job. Jobs are safe to repeat: an event belongs to one finding, and a unique index allows one saved analysis per version of its evidence. The simulator shows "Already received, no change".

### Out-of-order events

Events are grouped by their own times, so the sample gives the same finding in all six orders. Later evidence changes the priority at once and the summary after a 3-second wait, so related events share one AI call. Until then the dashboard shows **Updating** with the old summary. Steps marked Done or Dismissed stay. If the finding was already resolved, a new one starts and links to it.

### Partial failure

- **Crash after saving, before queuing:** can't happen. Both are one transaction, so no outbox is needed.
- **Worker dies mid-job:** its heartbeat stops, and a running worker gets the job after about 15 seconds.
- **Worker dies after finishing, before telling the queue:** the job runs again, sees the saved analysis, and changes nothing.
- **AI times out, fails or returns the wrong shape:** three attempts, then the dead letter queue and a visible **Failed** state. Complaints fall back to keyword matching for grouping.

### Traffic spike

- **Burst:** the API only saves and queues. Workers scale separately, with `--scale worker=4`.
- **AI cost:** at most one waiting analysis per finding, 60 AI calls a minute across all workers, and 1,000 a day per restaurant. Over the minute limit, summaries wait and complaints are read by keywords.
- **Tenant isolation:** at most 2 analyses at a time per restaurant, each with its own daily budget.
- **Backpressure:** with 100,000 events waiting, the API answers `429` with a `Retry-After` header.
- **UI:** it reads saved findings, and says "Processing is behind" when jobs wait more than 10 seconds.

Measured with 100,000 events in 10 minutes, 4 workers, 200 restaurants and the scripted AI, on a MacBook (M2, 16 GB):

| | Result |
| --- | --- |
| Accepted | 100,000 of 100,000 |
| Response time, median / 95th percentile | 14 ms / 53 ms |
| All grouped / all analyzed | 1.5 s / 106 s after the last event |
| Analyses | 7,781, about 1 per 13 events |

Postgres was the bottleneck, at about 5 of 8 cores. This was before I added the AI limits, the `429` check and the second claim check. The scripted AI skips the AI limits, and a real model would hit its provider's rate limit first.

To repeat it, start with `--scale worker=4`, then run `docker compose exec web node_modules/.bin/tsx scripts/burst.ts --events 100000 --restaurants 200`.

### Concurrency

Grouping takes a Postgres lock per restaurant, never held during an AI call. An older analysis never replaces a newer one. If events arrive during the AI call, the finding stays on **Updating** until the next summary.

### If Redis is lost

Nothing breaks and nothing is lost, because Redis isn't used. The queue, locks and notifications are in Postgres. If Postgres is down, the app can't accept events, and senders have to retry.

## Tests

You need Node 22 and Postgres:

```sh
npm ci
docker run -d --name copilot-test-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
npm test
```

The tests use real Postgres and the real queue, with only the AI scripted. Failure tests cover a worker killed mid-analysis, duplicates sent at once, every arrival order, AI timeouts and malformed output, evidence arriving during an AI call, AI limits, a full queue, and prompt injection.

## Key decisions

- **Postgres for everything.** Less to run, and an event and its job share a transaction.
- **Code checks claims before a second AI does.** Code gives a reason to show. The AI covers what rules can't.
- **Code sets the priority.** Managers have to trust the order, so it follows rules they can read.
- **Plain SQL.** The locks and transactions are the hard part, and an ORM would hide them.

## Known limitations

- **Some false claims can still get through.** The second check makes mistakes both ways, and doesn't read the suggested next steps.
- **A summary covers a finding's newest 40 events.** The priority counts them all, and the page says when some are left out.
- **Grouping is broad.** In a busy few hours, unrelated late orders share one finding.
- **The Claude provider is tested only with a stubbed client.** The real model I used was NVIDIA's.
- **English only, and no login.** Anyone who can open the app can see every restaurant.

## Product answers

- **Primary user:** the manager on shift at one restaurant.
- **Decision:** what do I deal with right now, and what's the first step?
- **Assumptions:** event IDs are stable, times are correct, the same problem within 4 hours is probably related, and the priority thresholds match what managers find urgent.
- **Left out:** login, text alerts, a view across locations, real integrations, and contacting customers.
- **Smallest release:** one restaurant, all seven event types, a ranked list with evidence, and Done and Dismiss.
- **First metric:** the share of high-priority findings with an action marked Done within 30 minutes.
- **Largest risk:** a few bad findings, and the manager stops looking.
- **Validate with five operators:** show them findings from their own last week. Did you know this? Would you have acted? Is anything wrong?
- **Stop if:** after a month, most findings are things managers already knew.
- **Build next:** text alerts, then an owner's view across locations.
- **How feedback improves it:** each "Not accurate" dismissal becomes a test case for the prompts and checks.
- **Beyond the assignment:** claim checking, a way to score it, and "What we can't confirm".

## What I would do with one more day

- Label real findings with operators, to replace my small test set.
- Score more models on it, including the real Claude API.
- Host it at a public URL.

## What I would change before production

- **Access:** login, separate data per restaurant, signed event requests, no simulator.
- **Load:** a queue outside Postgres, with an outbox table, and AI budgets in money instead of calls.
- **Monitoring:** alerts on queue age, dead letters, AI failures and rejected claims.
- **Customer data:** a retention policy, and personal details removed before text reaches the AI.

## How AI was used

Claude interviewed me about the design, and I made the decisions. Claude wrote most of the code in stages, and I ran, reviewed and tested each one. For example, it suggested a smallest release with only late deliveries and missing items, and I widened that to all seven event types.

**Credits:** Sauce's logo, favicon and colors come from getsauce.com and are used only for this assignment. The restaurant logos are made up. The lettering is drawn from [Alfa Slab One](https://fonts.google.com/specimen/Alfa+Slab+One), an open-licensed font.
