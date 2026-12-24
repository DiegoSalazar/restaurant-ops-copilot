# Restaurant Ops Copilot

A shift manager opens one screen, sees the most urgent problem first, knows what to do next, and can check every claim against the events behind it.

The main idea: **the AI writes, and code checks what it wrote.** The assignment's own sample finding mentions "multiple customers" and the "evening shift", but its three events support neither. This app rejects both claims and keeps the rest.

```mermaid
%%{init: {"flowchart": {"rankSpacing": 22, "wrappingWidth": 600}}}%%
flowchart TB
    plan["<b>Planning: about 2 h</b><br/>Questions, design decisions, written plan"]
    b1["<b>Build 1: about 2.5 h</b><br/>Event API, queue, worker, dashboard, simulator,<br/>claim checks, real AI model, crash recovery"]
    br1(["Break: 30 min"])
    b2["<b>Build 2: about 1 h</b><br/>Clearer next steps, Sauce branding, edge-case samples"]
    br2(["Break: 30 min"])
    b3["<b>Build 3: about 30 min</b><br/>100,000-event results, better AI rewrites, worker crash button"]
    di(["Dinner: 1.5 h"])
    b4["<b>Build 4: about 1 h</b><br/>Second claim check, shared AI limits, faster large findings"]
    done["<b>Done: about 5 h of building</b><br/>All seven event types work, 112 tests pass"]
    plan --> b1 --> br1 --> b2 --> br2 --> b3 --> di --> b4 --> done
```

*December 23, 2026. Building ran from about 4 PM to 11:30 PM Eastern, including 2.5 hours of breaks. Times are approximate.*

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
# Optional: a stronger model for the second claim check
AI_JUDGE_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
AI_REQUEST_OPTIONS='{"chat_template_kwargs":{"enable_thinking":false}}'
```

`AI_ENV_FILE=none docker compose up --build` ignores `.env`. `npm run dev:docker` runs with hot reload.

## Try it

Open the simulator with the light square button at the bottom right. Start with an empty database, because new events can join findings that are already open.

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
| Limits how many AI calls are made | Gives the title and summary a second check |

**Grouping:** an event joins an open finding if they share an order, or a problem less than 4 hours apart.

**Priority:** High is a delay of 40+ minutes, two customer reports of one problem, or a closed store. Medium is a delay of 20+ minutes, one customer report, a cancellation or a refund.

**Claim checks:** every sentence must cite its events, and gets checked twice.

1. **Code** rejects a sentence that cites an event outside the finding, uses a number its events don't contain, or claims something they don't show, such as "multiple customers".
2. **A second AI call** reads the title and summary for what code can't see, such as a delay of 42 minutes described as 42 orders. It has to quote the unsupported words, and code ignores an objection to words that aren't there. It can only remove claims. If it fails, the code checks stand and the page says so.

The AI gets one rewrite, with the reasons. Whatever fails again is removed.

Scores on 26 statements that Claude wrote and labeled:

| | Code alone | Code and the 120B model |
| --- | --- | --- |
| Unsupported statements caught | 1 of 13 | 13 of 13 |
| Supported statements wrongly rejected | 1 of 13 | 1 of 13 |

The result was the same in three runs. It's a small set of mostly hard cases, and the prompt was tuned on it, so expect lower scores on real findings. The smaller 30B model caught 12 but wrongly rejected 4. `docker compose exec worker node_modules/.bin/tsx scripts/evaluate.ts` repeats the test with whichever model is set up.

**Prompt injection:** customer text is sent as data, and the AI has no tools. A hostile review can at worst mislabel its own problem or plant a sentence, which still has to pass the checks.

## Reliability

### Duplicates

The restaurant ID and event ID are the primary key, so Postgres picks one winner and the rest create no job. Jobs are safe to repeat: an event belongs to one finding, and each version of the evidence gets at most one saved analysis. The simulator shows "Already received, no change".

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
- **AI cost:** each finding has at most one waiting analysis, however many events arrive. All workers share a limit of 60 AI calls a minute, and each restaurant gets 1,000 a day. Over the minute limit, summaries wait and complaints are read by keywords.
- **Fairness:** one restaurant gets at most 2 analyses at a time, and can't spend another's daily budget.
- **Backpressure:** the queue can hold the whole spike. With 100,000 events waiting, the API answers `429` and asks the sender to try again later.
- **UI:** it reads saved findings, and says "Processing is behind" when jobs wait more than 10 seconds.
- **Limits:** Postgres was the bottleneck, at about 5 of 8 cores. A real model hits its provider's rate limit first.

I measured this before adding the AI limits, the `429` check and the second claim check. The scripted AI doesn't use the AI limits.

To repeat it, start with `--scale worker=4`, then run `docker compose exec web node_modules/.bin/tsx scripts/burst.ts --events 100000 --restaurants 200`.

### Concurrency

Grouping takes a Postgres lock per restaurant, never held during an AI call. An analysis never replaces a newer one, and a unique index allows one per version of the evidence. If events arrive during the AI call, the summary is saved, but the finding stays on **Updating** until the next one.

### If Redis is lost

Nothing breaks and nothing is lost, because Redis isn't used. The queue, locks and notifications are in Postgres, next to the data they protect. If Postgres is down, the app can't accept events, and senders have to retry.

## Tests

You need Node 22 and Postgres:

```sh
npm ci
docker run -d --name copilot-test-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
npm test
```

They run the real queue on real Postgres, with only the AI scripted. The failure tests cover a worker killed mid-analysis, the same event five times at once, every arrival order, AI timeouts and malformed output, evidence arriving during an AI call, AI limits running out, a full queue, and prompt injection.

## Key decisions

- **Postgres for everything.** Less to run, and an event and its job can share a transaction.
- **Code checks claims first, and a second AI only adds to that.** Code gives the same answer every time, with a reason to show. The AI covers what rules can't.
- **Code sets the priority.** Managers have to trust the order, so it follows rules they can read.
- **Plain SQL.** The locks and transactions are the hard part, and an ORM would hide them.

## Known limitations

- **Some false claims can still get through.** The second check is an AI, so it makes mistakes in both directions, and it doesn't read the suggested next steps.
- **A summary covers the newest 40 events of a finding.** The priority counts them all, and the page says when some are left out.
- **Grouping is broad.** In a busy few hours, unrelated late orders share one finding.
- **The Claude provider is tested only with a stubbed client.** The real model I used was NVIDIA's.
- **English only.**
- **No login,** because the assignment doesn't ask for one. Anyone who can open the app can see every restaurant.

## Product answers

- **Primary user:** the manager on shift at one restaurant.
- **Decision:** what do I deal with right now, and what's the first step?
- **Assumptions:** event IDs are stable and times are correct; the same problem within 4 hours is probably related; the priority thresholds match what managers find urgent.
- **Left out:** login, text alerts, a view across locations, real integrations, and contacting customers.
- **Smallest release:** one restaurant, all seven event types the assignment lists, a ranked list with evidence, and Done and Dismiss.
- **First metric:** the share of high-priority findings with an action marked Done within 30 minutes.
- **Largest risk:** after a few wrong or obvious findings, the manager stops looking.
- **Validate with five operators:** show them findings from their own last week. Did you know this already? Would you have acted? Is anything wrong?
- **Stop if:** after a month, most findings are things managers already knew.
- **Build next:** text alerts, then an owner's view across locations.
- **How feedback improves it:** each "Not accurate" dismissal becomes a test case for the prompts and the checks.
- **Beyond the assignment:** claim checking, a way to score it, "What we can't confirm", and catching the two unsupported claims in the sample.

## What I would do with one more day

- Label real findings with operators, to replace my small test set.
- Score more models on it, including the real Claude API.
- Host it at a public URL.

## What I would change before production

- **Access:** login, separate data per restaurant, signed event requests, and no simulator.
- **Load:** move the queue out of Postgres, with an outbox table to keep events and jobs together, and set AI budgets in money instead of calls.
- **Monitoring:** alerts on queue age, dead letters, AI failures and rejected claims.
- **Customer data:** a retention policy, and personal details removed before text reaches the AI.

## How AI was used

Claude interviewed me about the design, and I made the decisions. Claude wrote most of the code in stages, and I ran, reviewed and tested each one. I changed its direction in places. For example, it suggested a smallest release with only late deliveries and missing items, and I widened that to all seven event types.

**Build time:** about 5 hours, not counting breaks. Planning took about 2 more hours, including gaps between messages.

**Credits:** Sauce's logo, favicon and colors come from getsauce.com and are used only for this assignment. The restaurant logos are made up. The Ops Copilot lettering is drawn from [Alfa Slab One](https://fonts.google.com/specimen/Alfa+Slab+One), an open-licensed font.
