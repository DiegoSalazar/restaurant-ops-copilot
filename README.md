# Restaurant Ops Copilot

A shift manager opens one screen, sees the most urgent problem first, knows what to do next, and can check every claim against the events behind it.

The main idea: **the AI writes, and code checks what it wrote.** The assignment's own sample finding mentions "multiple customers" and the "evening shift", but its three events support neither. This app rejects both claims and keeps the rest.

## Run it

You need Docker. No API key is required.

```sh
docker compose up --build
```

Wait for `[worker] ready`, then open http://localhost:3000. If the port is taken, put `PORT=3001` in front of the command. `docker compose down -v` stops the app and clears its data.

Without a key, a scripted stand-in plays the AI and its output is labeled "Simulated". To use a real model, put one of these in `.env` and start again:

```sh
# Claude
ANTHROPIC_API_KEY=your-key

# Or any server that speaks OpenAI's chat format, such as NVIDIA's
AI_BASE_URL=https://integrate.api.nvidia.com/v1
AI_API_KEY=your-key
AI_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
AI_REQUEST_OPTIONS='{"chat_template_kwargs":{"enable_thinking":false}}'
```

`AI_ENV_FILE=none docker compose up --build` ignores `.env`. `npm run dev:docker` runs with hot reload.

## Try it

Open the simulator with the round button at the bottom right. Start with an empty database, because new events can join findings that are already open.

| Do this | You should see |
| --- | --- |
| **Assignment sample** | Three events become one High finding, without a refresh. Click a number in the summary to see its event |
| Set **Simulate the AI** to **Unsupported claims**, then **Assignment sample** | The AI writes the assignment's finding word for word. **How this was made** lists the two rejected claims and why |
| **Same event 5 times** | One `202` and four `200`, "Already received, no change" |
| **Send an event twice, then crash the worker** | The worker dies mid-analysis, Docker restarts it, and the finding completes within about 30 seconds. Not available with hot reload |
| Set **Simulate the AI** to **Timeout** or **Malformed output**, then send an event | Visible retries, then **Failed**, with the evidence kept and a **Retry analysis** button |

There are also buttons for shuffled events, a conflicting ID, an invalid event, prompt injection and a 1,000-event burst.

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

- **Frontend** (Next.js, React): a ranked list, a detail panel and the simulator. One hook keeps the data current.
- **API** (Next.js routes): validates and saves events, returns findings, and saves the manager's actions. It never calls the AI.
- **Database** (Postgres): the only permanent record.
- **Queue** (pg-boss, in the same Postgres): holds jobs, notices dead workers, and keeps jobs that failed for good.
- **Worker** (separate process): grouping, priority, AI calls, claim checks and retries.
- **AI provider**: its answer is untrusted until code has checked its shape and claims.
- **Live updates**: Postgres `NOTIFY` and server-sent events carry only IDs, and the browser fetches the current data. A lost or repeated message can't show anything wrong.

`POST /restaurants/:id/events` returns `202` for a new event, `200` for a duplicate, `409` for a reused ID with different content, `400` for an invalid event and `404` for an unknown restaurant.

## What the AI does and what code does

| Code | AI |
| --- | --- |
| Validates events and removes duplicates | Names the problems in customer text |
| Groups events and sets the priority | Writes the title and summary |
| Checks every claim the AI makes | Suggests next steps |

**Grouping:** an event joins an open finding if they share an order, or a problem less than 4 hours apart.

**Priority:** High is a delay of 40+ minutes, two customer reports of one problem, or a closed store. Medium is a delay of 20+ minutes, one customer report, a cancellation or a refund.

**Claim checks:** every sentence must cite its events. Code rejects one that cites an event outside the finding, uses a number its events don't support, or claims something they don't show, such as "multiple customers". The AI gets one rewrite, with the reasons. Whatever fails again is removed.

**Prompt injection:** customer text is sent as data, and the AI has no tools. A hostile review can at worst mislabel its own problem or plant a sentence, which still has to pass the checks.

## Reliability

### Duplicates

The restaurant ID and event ID are the primary key, so Postgres picks one winner and the rest create no job. Jobs are safe to repeat: an event belongs to one finding, and each version of the evidence gets one saved analysis. The simulator shows "Already received, no change".

### Out-of-order events

Grouping uses the times in the events, not arrival times. The sample gives the same finding in all six orders. Later evidence updates the same finding: the priority changes at once, and the summary is written again after a 3-second wait that lets related events share one AI call. Meanwhile the dashboard shows **Updating** and keeps the previous summary. Steps marked Done or Dismissed stay. If the finding was already resolved, a new one starts and links to it.

### Partial failure

- **Crash after saving the event, before queuing it:** can't happen. The event and its job are saved in one transaction, so no outbox is needed.
- **Worker dies mid-job:** its heartbeat stops, and a running worker gets the job after about 15 seconds.
- **Worker finishes, then dies before telling the queue:** the job runs again, sees that the evidence is already analyzed, and changes nothing.
- **AI times out, fails or answers in the wrong shape:** three attempts, then the dead letter queue and a visible **Failed** state. If the AI can't read a complaint, keyword matching groups it.

### Traffic spike

I ran the full 100,000 events in 10 minutes: 4 workers, 200 restaurants and the scripted AI, on a MacBook (M2, 16 GB).

| | Result |
| --- | --- |
| Accepted | 100,000 of 100,000 |
| Response time, median / 95th percentile | 14 ms / 53 ms |
| All grouped | 1.5 s after the last event |
| All analyzed | 106 s after the last event |
| Analyses | 7,781, about 1 per 13 events |

- **Burst:** the API only saves and queues. Workers scale separately, with `--scale worker=4`.
- **AI cost:** each finding has at most one waiting analysis, however many events arrive. Each worker runs 4 at once.
- **Fairness:** one restaurant gets at most 2 analyses at a time.
- **Backpressure:** the queue absorbs it. Senders aren't slowed down yet.
- **UI:** it reads saved findings, and says "Processing is behind" when jobs wait more than 10 seconds.
- **Limits:** Postgres was the bottleneck, at about 5 of 8 cores. A real model hits its provider's rate limit first.

To repeat it, start with `--scale worker=4`, then run `docker compose exec web node_modules/.bin/tsx scripts/burst.ts --events 100000 --restaurants 200`.

### Concurrency

Grouping takes a Postgres lock per restaurant, never held during an AI call. An analysis is saved only if the evidence is still the version the AI saw. A unique index backs that up.

### If Redis is lost

Nothing breaks, because Redis isn't used. The queue, locks and notifications are in Postgres, next to the data they protect. If Postgres is down, the app can't accept events, and senders have to retry.

## Tests

You need Node 22 and Postgres:

```sh
npm ci
docker run -d --name copilot-test-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
npm test
```

They run the real queue on real Postgres, with only the AI scripted. The failure tests cover a worker killed mid-analysis, the same event five times at once, every arrival order, AI timeouts and malformed output, evidence arriving during an AI call, and prompt injection.

## Key decisions

- **Postgres for everything.** Less to run, and an event and its job can share a transaction.
- **Code checks claims, not a second AI.** The same sentence always gets the same answer, with a reason to show.
- **Code sets the priority.** Managers have to trust the order, so it follows rules they can read.
- **Plain SQL.** The locks and transactions are the hard part, and an ORM would hide them.

## Known limitations

- **The claim checker catches specific mistakes. It doesn't understand sentences.** It wrongly accepts "Items were missing from 42 orders" (42 is the delay in minutes), "Several people reported missing items" and "The kitchen was understaffed". Tests record all three.
- **A finding that never stops getting events** keeps its old summary until there's a pause.
- **Findings with thousands of events get slow,** because each new event reloads all the evidence.
- **Grouping is broad.** In a busy few hours, unrelated late orders share one finding.
- **The Claude provider is tested only with a stubbed client.** The real model I used was NVIDIA's.
- **English only**, and no login.

## Product answers

- **Primary user:** the manager on shift at one restaurant.
- **Decision:** what do I deal with right now, and what's the first step?
- **Assumptions:** event IDs are stable and times are correct; the same problem within 4 hours is probably related; the priority thresholds match what managers find urgent.
- **Left out:** login, text alerts, a view across locations, real integrations, and contacting customers.
- **Smallest release:** one restaurant, the sample's three event types, a ranked list with evidence, and Done and Dismiss.
- **First metric:** the share of high-priority findings with an action marked Done within 30 minutes.
- **Largest risk:** after a few wrong or obvious findings, the manager stops looking.
- **Validate with five operators:** show them findings from their own last week. Did you know this already? Would you have acted? Is anything wrong?
- **Stop if:** after a month, most findings are things managers already knew.
- **Build next:** text alerts, then an owner's view across locations.
- **How feedback improves it:** each "Not accurate" dismissal becomes a test case for the prompts and the checks.
- **Beyond the assignment:** claim checking, "What we can't confirm", and catching the two unsupported claims in the sample.

## What I would do with one more day

- Add a second AI call that judges whether the events support each claim, to cover the checker's limits.
- Compare models on a fixed set of findings, including the real Claude API.
- Host it at a public URL.

## What I would change before production

- **Access:** login, separate data per restaurant, signed event requests, and no simulator.
- **Load:** answer `429` when the queue is too long, share one AI limit between workers, and set a daily AI budget per restaurant.
- **Monitoring:** alerts on queue age, dead letters, AI failures and rejected claims.
- **Customer data:** a retention policy, and personal details removed before text reaches the AI.

## How AI was used

Claude interviewed me about the design, and I made the decisions. Claude wrote most of the code in stages, and I ran, reviewed and tested each one. I overruled it on scope, for example by supporting every event type the assignment lists instead of the sample's three.

**Build time:** about 5 hours, not counting breaks. Planning took about 20 more minutes.

**Credits:** Sauce's logo, favicon and colors come from getsauce.com and are used only for this assignment. The restaurant logos are made up. The Ops Copilot lettering is drawn from [Alfa Slab One](https://fonts.google.com/specimen/Alfa+Slab+One), an open-licensed font.
