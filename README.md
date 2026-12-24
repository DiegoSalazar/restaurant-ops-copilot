# Restaurant Ops Copilot

A shift manager opens one screen, sees the most urgent problem first, knows what to do next, and can check every claim against the events behind it.

The main idea is that **the AI writes, and code checks what it wrote**. The assignment's own sample finding shows why. It mentions "multiple customers" and the "evening shift", and its three events support neither. This app rejects both claims and keeps the rest of the finding.

**Contents:** [Run it](#run-it) · [Try it](#try-it) · [Architecture](#architecture) · [AI and code](#what-the-ai-does-and-what-code-does) · [Reliability](#reliability) · [Tests](#tests) · [Decisions](#key-decisions) · [Limitations](#known-limitations) · [Product](#product-answers) · [One more day](#what-i-would-do-with-one-more-day) · [Production](#what-i-would-change-before-production) · [How AI was used](#how-ai-was-used) · [Build time](#build-time)

## Run it

You need Docker, with Docker Desktop (or the Docker daemon) running.

```sh
docker compose up --build
```

Wait for `[worker] ready`, then open http://localhost:3000. If that port is taken, use `PORT=3001 docker compose up --build` and open http://localhost:3001.

No API key is needed. Without one, a scripted stand-in plays the AI, and its output is labeled "Simulated".

To stop, press `Ctrl+C`. Your data is kept until you run `docker compose down -v`.

### Use a real model

Create a file named `.env` next to `docker-compose.yml` and start the app again. Git ignores the file, and only the worker reads it. The worker's log names the model it's using.

**Claude**

```sh
ANTHROPIC_API_KEY=your-key
# Optional. This is the default:
AI_MODEL=claude-opus-5-6
```

**Any server that speaks OpenAI's chat format**, such as NVIDIA's API or LM Studio. These settings win if a Claude key is set too.

```sh
# NVIDIA
AI_BASE_URL=https://integrate.api.nvidia.com/v1
AI_API_KEY=your-key
AI_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
# Turns off hidden reasoning, which otherwise runs past the 20-second limit.
AI_REQUEST_OPTIONS='{"chat_template_kwargs":{"enable_thinking":false}}'
```

```sh
# LM Studio on the same computer, with Docker Desktop
AI_BASE_URL=http://host.docker.internal:1234/v1
AI_MODEL=qwen3.5-4b-instruct-revised
AI_REQUEST_OPTIONS='{"reasoning_effort":"none"}'
# A laptop runs one request at a time, so don't let them queue up and time out.
ANALYSIS_CONCURRENCY=1
GROUPING_CONCURRENCY=1
AI_TIMEOUT_MS=60000
```

This small local model is for trying the app offline. In my tests it was slower than NVIDIA's and sometimes wrote false statements.

To go back to the scripted AI without touching `.env`, start the app with `AI_ENV_FILE=none docker compose up --build`.

### Develop with hot reload

```sh
npm run dev:docker
```

This runs the same containers in development mode. Edits under `src` reload the web app in the browser and restart the worker, with no rebuild. It uses the same port, `.env` and database as the normal run.

Run it again after changing:

- `package.json`, `Dockerfile` or a config file in the project root, which rebuilds the image
- a migration in `db`, which is applied at startup
- `.env`

If an edit restarts the worker during an analysis, the job may start over, so that finding can take longer.

`docker compose up --build` goes back to the production build.

## Try it

### Three events become one finding

These steps describe the scripted AI. With a real model, the wording varies and the analysis can take longer.

Start with an empty database. If you have used the app before, run `docker compose down -v` first, because earlier events can join the same finding and change the counts below.

1. Open the app. You should see "Mama Rosa Trattoria", the word "Live", and "Nothing needs attention right now."
2. Open the simulator with the round chevron button at the bottom right, then click **Assignment sample**. The drawer shows three responses that start with `202` and end with "Accepted".
3. Watch the list without refreshing. One finding appears with an **Analyzing** badge, which goes away after about 5 seconds. The finding then shows:
   - **High** priority, plus **New** and **Simulated**
   - the title "Late deliveries and missing items"
   - "Supported by 3 events"
4. Click the finding to open its details.
5. Click a number in the summary. The matching event under **Evidence** is highlighted. The three events run from 1:55 PM to 4:10 PM on Jul 20, in the restaurant's time zone.
6. Click **Resend last event** in the simulator. It says "Already received, no change", and the finding still has 3 events.

If something looks stuck, check the logs with `docker compose logs web worker --tail 50`.

You can also send the sample from a terminal with `examples/send-sample.sh`. Its event IDs are fixed, so sending it twice shows that duplicates change nothing.

### Watch code reject the AI's claims

The assignment's sample finding makes two claims that its three events don't support. This setting makes the AI write that finding word for word, so you can see both get caught. It works without an API key.

1. Start with an empty database, as above. In the simulator, set **Simulate the AI** to **Unsupported claims**. A banner says the simulator is writing the summaries.
2. Click **Assignment sample**. After about 6 seconds, the finding says "Two reports mention missing items, and one order was delayed by 42 minutes."
3. Open the finding, then **How this was made** at the bottom. It lists the two rejected claims and why:
   - "Multiple customers reported missing items…", because the events do not identify customers
   - "…during the evening shift", because the events do not say which shift it was
4. Set **Simulate the AI** back to **Off**.

The first answer was rejected, and the AI was asked once more with the reasons. The second answer is what you see. It's always labeled **Simulated**, even when a real model is configured.

### Nothing lost, nothing doubled

This sends one event twice, then kills the worker in the middle of the analysis. It needs `docker compose up`, because the hot reload mode doesn't restart a crashed worker.

1. In a terminal, watch the worker with `docker compose logs -f worker`.
2. In the simulator, click **Send an event twice, then crash the worker**. The event gets a `202`, and the repeat gets a `200` "Already received, no change".
3. About 3 seconds later, the log says "killing this worker in the middle of an analysis". The worker stops with `SIGKILL`, so it can't clean up. Docker starts it again, and the log says "ready".
4. The finding stays on **Analyzing** until the queue notices the dead worker, then completes, usually within 30 seconds. The event is counted once, and nothing had to be sent again. If a finding about late deliveries is already open, the event joins it, and the badge says **Updating** instead.

To keep the worker down for longer, use `docker compose kill worker`, and later `docker compose start worker`. New events are still accepted in between.

### Try the edge cases

The simulator has a button for each one, and shows the server's reply:

| Button | What you should see |
| --- | --- |
| **Sample, shuffled** and **Sample, all at once** | One finding with 3 events, as in the normal order |
| **Same event 5 times** | One `202` and four `200` "Already received, no change" |
| **Same ID, new content** | A `202`, then a `409`, and the first event is kept |
| **Invalid event** | A `400` that names each bad field |
| **Prompt injection** | The complaint is analyzed like any other, and its instructions are ignored |

### Send a traffic spike

**1,000 events** in the simulator sends them at the assignment's rate, about 167 per second. With a real model this makes many AI calls, so use the scripted AI:

```sh
AI_ENV_FILE=none docker compose up --build -d
```

To measure it, use the script instead. It waits for the workers and prints a table:

```sh
docker compose exec web node_modules/.bin/tsx scripts/burst.ts
```

For the whole spike, run more workers and send the events from a chain of restaurants. This takes at least 10 minutes:

```sh
AI_ENV_FILE=none docker compose up --build -d --scale worker=4
docker compose exec web node_modules/.bin/tsx scripts/burst.ts --events 100000 --restaurants 200
```

Run `docker compose down -v` afterwards to clear the events and the extra restaurants.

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

| Part | Responsible for |
| --- | --- |
| **Frontend** (Next.js, React) | One page per restaurant: a ranked list, a side panel for the selected finding, and the simulator. The server sends the page, and one React hook, `useDashboard`, keeps its data current. It makes one request at a time, so a burst of changes can't flood the server |
| **API** (Next.js routes) | Validating and saving events, returning findings, and saving what the manager does. It never calls the AI |
| **Database** (Postgres) | The only permanent record: events, findings, evidence, the AI answers we used or gave up on, and the manager's actions |
| **Queue** (pg-boss, in the same Postgres) | Holding jobs until a worker is free, noticing dead workers, and keeping jobs that failed for good |
| **Worker** (a separate process) | Grouping, priority, AI calls, claim checks and retries |
| **AI provider** | Text only. Its answer is untrusted until code has checked its shape and its claims |

How an event reaches the screen:

1. **The API** validates the event, saves it together with its job, and answers `202`. It never waits for the AI.
2. **The group job** works out which problems the event reports. Structured events need no AI. It then adds the event to an open finding or starts a new one, and sets the priority.
3. **The analyze job** waits 3 seconds so related events can arrive. It asks the AI for a summary and actions, checks each claim, and saves the result only if the evidence hasn't changed meanwhile.
4. **Live updates** carry only IDs. The browser then fetches the current data, so a lost or repeated message can't show anything wrong. It also reloads after a reconnect and every 10 seconds.

`web` and `worker` run the same image with different commands. A fourth container, `migrate`, sets up the database and exits.

| Response to `POST /restaurants/:id/events` | When |
| --- | --- |
| `202 accepted` | New, valid event |
| `200 duplicate` | Same ID, same content |
| `409 conflict` | Same ID, different content. The original is kept |
| `400 invalid` | Missing or invalid fields, listed by name, or an unknown event type. Extra fields are kept |
| `404 not_found` | Unknown restaurant |

## What the AI does and what code does

| Code | AI |
| --- | --- |
| Validates events and removes duplicates | Reads customer text, such as complaints and reviews, and names the problems it reports |
| Decides which events belong together | Writes the title and summary |
| Sets the priority, with a reason | Suggests next steps |
| Counts reports and finds the longest delay | |
| Lists what the events can't tell us | |
| Checks every claim the AI makes | |

The AI gets no tools and can't change a priority or a finding's evidence. Customer text goes to it as data, so the worst a hostile review can do is produce a bad sentence, which still has to pass the checks.

**Grouping.** An event joins an open finding if it shares an order with it, or if it shares a problem with one of its events less than 4 hours apart. If it matches two findings, they merge.

**Priority.** These thresholds are assumptions to check with real managers.

| Priority | Any of these |
| --- | --- |
| High | Delay of 40 minutes or more; two customer reports of the same problem; store unavailable |
| Medium | Delay of 20 to 39 minutes; one customer report; a cancellation; a refund |
| Low | Everything else |

**Claim checking.** The AI must cite event IDs for every sentence and action. Code rejects one that:

- cites an event outside the finding
- uses a number that isn't in the events it cites or a count of them
- states something the events can't tell us: who the customers are, which shift it was, or a delivery provider no event names

The AI gets one chance to rewrite, with the reasons. Whatever fails again is removed, and "How this was made" lists every rejected claim. If nothing survives, the manager sees a plain summary that code built from the counts.

## Reliability

### Duplicate events

The restaurant ID and event ID together are the primary key, so Postgres decides which copy is first, even when several arrive at the same instant. The others get `200 duplicate` and create no job. Every job is also safe to repeat, because an event can belong to only one finding and each version of the evidence can have only one saved analysis. That analysis replaces the open recommendations instead of adding to them.

In the simulator, a duplicate shows "Already received, no change", and the finding stays as it was.

### Events that arrive out of order

Grouping compares the times in the events, not the times they arrived, and the timeline is sorted the same way. The assignment's three events give the same finding in all six orders.

When later evidence arrives:

- **The finding is updated, not replaced.** It keeps its ID, and the priority is worked out again at once. If the new event links two findings, they merge.
- **The summary and open recommendations are written again** from all the evidence. Actions marked Done or Dismissed stay.
- **Analysis waits 3 seconds**, so events that arrive together share one AI call.
- **The dashboard shows Updating** and keeps the previous summary, labeled as such, until the new one is ready.

The exception is an event that arrives after its finding was resolved. It starts a new finding, linked to the old one, so a manager's decision isn't quietly reopened.

### Partial failure

| What fails | What happens |
| --- | --- |
| The API stops while saving an event | The event and its job share a transaction, so either both exist or neither does. The sender gets no `202` and can safely send again |
| **A worker dies before saving its result** | Its heartbeat stops. After about 15 seconds the queue gives the same job to a running worker, which starts the analysis again |
| **A worker dies after saving, but before telling the queue** | The job runs again, sees that this evidence is already analyzed, and changes nothing |
| The AI times out, is down, or answers in the wrong shape | Up to 3 attempts, after waits of 3 and 7 seconds. A wrong shape also gets one repair request per attempt |
| The AI rejects the request, for example because of a bad key | No retries, since they can't help |
| Every attempt fails | The job goes to the dead letter queue. The finding shows **Failed**, with its evidence, a plain summary and a **Retry analysis** button |
| The AI can't read a complaint | Keyword matching takes over, so the event is still grouped |
| The live update connection drops | It reconnects and reloads everything |
| Postgres is down | The app can't accept events, so senders have to retry. It's the one thing everything depends on |

### Traffic spikes

100,000 events in 10 minutes is about 167 per second.

- **Accepting is separate from processing.** The API does one short transaction per event, and the queue holds the rest.
- **A burst doesn't mean an AI call per event.** Each finding has at most one waiting analysis job, and that job reads all the evidence there is when it starts.
- **AI calls have limits.** A worker runs 4 analyses at once. One restaurant gets at most 2 at a time, however many workers there are, so a busy one can't block the others.
- **Spending is limited, but not capped.** Sharing one analysis between many events and limiting calls at once both keep the cost down. There's no daily budget yet.
- **There's no pushback on senders yet.** The queue takes everything, and Postgres disk space is the limit. In production, the API should answer `429` when the queue is too long.
- **The page stays usable.** It reads saved findings and never waits for a worker. If a job has been ready for more than 10 seconds and hasn't started, the page says "Processing is behind" and shows how much is waiting.

I tested the whole spike with four workers and the scripted AI, in Docker on a MacBook (M2, 16 GB). The events were spread over 200 restaurants, like a chain. `scripts/burst.ts` repeats the test.

| | 100,000 events in 10 minutes |
| --- | --- |
| Accepted (`202`) | 100,000 of 100,000 |
| Response time, median / 95th percentile | 14 ms / 53 ms |
| All events in a finding after | 601.5 s, 1.5 s after the last event was sent |
| All findings analyzed after | 706.2 s |
| Findings | 1,200 |
| Analysis jobs | 7,781, about 1 for every 13 events |

- **Grouping kept up.** It was usually about 20 events behind. Near the end it fell about 650 behind, or 4 seconds, and caught up as the spike finished.
- **Summaries ran late.** About 1,050 analyses were waiting for most of the spike, so a summary could be a minute or two behind its events. That number stayed level because it depends on the number of findings, not events.
- **Postgres is the limit on one machine.** Late in the test it was using about 5 of the 8 cores, and each worker less than half of one. In a separate profile, the queue's own queries were the largest part of that work. More workers would add little, so the next step is moving the queue out of Postgres.
- **A real model would be slower.** About 3 in 10 of these events need an AI call to read their text, so the provider's rate limit comes first. In a trial with a real model, the provider answered `429`. Those events were grouped by keywords instead. Workers don't share a limit on AI calls yet.

An earlier test with one worker exposed a mistake. Each worker slot waited up to a second after every job, even with hundreds waiting. This is 1,000 events at the same rate, sent to three restaurants:

| | Before the fix | After |
| --- | --- | --- |
| All events in a finding after | 73.0 s | 13.0 s |
| All findings analyzed after | 77.9 s | 20.7 s |
| Analysis jobs | 224 | 50 |

One worker groups about 77 events per second, which is why the full spike needs several. A test now covers the mistake.

### Concurrency

- **Two events for one restaurant** can't create two findings for one problem. Grouping takes a Postgres lock per restaurant, and the lock is never held during an AI call.
- **New evidence during an AI call** makes that answer out of date. The result is saved only if the evidence version is still the one the AI saw. Otherwise it's dropped, and a newer job covers it.
- **Two workers on one finding** can't both save. The first one wins, and a unique index backs that up.
- **A manager and a worker** can act at the same time. Actions marked Done or Dismissed survive a rewrite. Reviewing a finding applies to the evidence version that was on screen, so newer evidence still shows as **New**.

### If Redis is lost

Redis isn't used, so there's nothing to lose. The queue, the locks and the change messages are all in Postgres, next to the data they protect. That's also what lets an event and its job share one transaction. At much higher volume I would move the queue out of Postgres, and would then need an outbox table to keep that guarantee.

## Tests

The tests need Node 22 and a Postgres they can create a `copilot_test` database in:

```sh
npm ci
docker run -d --name copilot-test-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
npm test
```

They run the real queue against real Postgres, with only the AI scripted. These cover the failures:

| Failure | What the test shows |
| --- | --- |
| Worker killed during an analysis (`SIGKILL` on a real process) | After a restart, the same job completes with exactly one saved analysis, even if the event was sent twice |
| Job repeated after its work was saved | Nothing changes |
| Same event sent five times at once | One event, one finding |
| The three sample events in all six orders, and all at once | The same finding every time |
| AI outage that ends in time | The finding shows a retry, then completes on the third attempt |
| AI that never answers in the right shape | Three attempts, a dead letter, and a failed finding that keeps its evidence |
| AI that never answers | Each call is cut off at the time limit, and the finding fails visibly after three attempts |
| Evidence that arrives during an AI call | The outdated answer is dropped |
| The assignment's sample finding, word for word | Exactly two claims are rejected |
| A backlog of 40 events | One worker clears it without pausing between jobs |
| Prompt injection in a complaint | The text can't leave its data block, and the planted claim is rejected |

## Key decisions

- **Postgres for everything.** One database holds the data, the queue (pg-boss) and the locks, so there's less to run and fewer ways for two systems to disagree.
- **Claims are checked by code, not by a second AI.** The same sentence always gets the same answer, and the reason can be shown to the manager.
- **Say what isn't known.** Each finding lists what its events can't confirm, such as whether two reports came from the same person.
- **Code sets the priority.** Managers have to trust the order of the list, so it follows rules they can read.
- **Failures stay visible.** A finding whose analysis failed keeps its place in the list. If an update fails, the previous summary stays and is marked as possibly out of date.
- **Plain SQL.** The locks and transactions are the hard part here, and an ORM would hide them.
- **The AI provider is one small interface.** Claude, OpenAI-style servers and the scripted AI all pass through the same checks.

## Known limitations

- **The claim checker catches specific mistakes. It doesn't understand sentences.** For the assignment's sample events, it wrongly accepts all three of these, and the tests record that:
  - "Items were missing from 42 orders." The number 42 is in the evidence, but it's the delay in minutes.
  - "Several people reported missing items." This is the "multiple customers" claim in words the list doesn't have.
  - "The kitchen was understaffed." It has no number and no listed phrase, so nothing checks it.
- **A finding that never stops getting events doesn't get a new summary.** Each new event makes the answer in progress out of date. The priority and evidence stay current, and the summary catches up at the first pause that is long enough.
- **Very large findings get slower.** Each new event reloads all the evidence in its finding to work out the priority. That's fine for hundreds of events, but thousands would need running totals.
- **Broad grouping.** During a busy few hours, unrelated late orders end up in one "late deliveries" finding.
- **The Claude provider hasn't been run against the real API.** Its tests use a stubbed client. The real model I used was NVIDIA's.
- **No login.** Anyone who can open the app can see and change every restaurant, and can use the simulator.
- **English only**, both in the phrase lists and in the keyword matching.

## Product answers

- **Primary user:** the manager on shift at one restaurant.
- **Decision it supports:** what do I deal with right now, and what's the first step?
- **Assumptions:**
  - Each event has an ID that stays the same when it's sent again, and a correct time.
  - Reports of the same problem less than 4 hours apart are probably related.
  - The priority thresholds above match what managers find urgent.
  - One manager handles a restaurant's problems at a time.
- **Intentionally left out:** login, alerts by text or phone, a view across locations, connections to real delivery or order systems, and contacting customers from the app. None of them is needed to find out whether managers trust and act on the findings.
- **Smallest release:** one restaurant, the three event types in the sample (delivery delay, complaint, negative review), a ranked list with evidence, and Done and Dismiss.
- **First metric:** the share of high-priority findings with an action marked Done within 30 minutes.
- **Supporting metrics:** the share of findings resolved, and weekly events of each type per 100 orders.
- **Largest risk:** after a few wrong or obvious findings, the manager stops looking.
- **How I would validate it with five operators:** show each one findings from their own last week and ask: Did you know this already? Would you have acted on it? Is anything wrong? Who looks at a screen during a rush?
- **When I would stop:** if, after about a month, most findings are things managers already knew, or they open it only when reminded.
- **What I would build next:** text alerts, then an owner's view across locations, then a view for Sauce's support team.
- **How feedback improves it:** each "Not accurate" dismissal becomes a test case for the prompts and the claim checks.

**Beyond the assignment:** claim checking, "What we can't confirm", "How this was made", and spotting the two unsupported claims in the sample finding.

## What I would do with one more day

- Add a second AI call that judges whether the cited events support each claim. It would run after the code checks and cover the limits listed above.
- Compare models on a fixed set of findings, for accuracy, speed and cost, including the real Claude API.
- Save a summary for slightly older evidence, marked as such, when a finding is too busy to catch up.
- Host it at a public URL.

## What I would change before production

- **Access:** login, and permissions that keep each restaurant's data separate. Remove the simulator.
- **Trusted senders:** signed event requests, so nobody can post fake complaints.
- **Load:** answer `429` when the queue is too long, share one limit on AI calls between all workers, and give each restaurant a daily AI budget.
- **Monitoring:** alerts on queue age, dead letters, AI failures, and the share of claims rejected.
- **Customer data:** a retention policy, removal of personal details before text reaches the AI, and a provider agreement that rules out training on it.
- **Operations:** database backups, more than one worker, and deploys that let running jobs finish.

## How AI was used

Claude interviewed me about the design, and I made the decisions. Claude then wrote most of the code in stages. After each stage I ran the app, reviewed the code and tested it.

Some places where I changed the direction:

- **All the event types.** Claude suggested supporting only the three in the sample. I kept every type the assignment lists.
- **Any OpenAI-style AI server.** The first version supported only Claude. I asked for this so the app could also run on NVIDIA's API or a local model.
- **Hot reload in Docker.** I asked for a development mode where edits don't need an image rebuild.
- **A dark dashboard.** The first version was light, and I asked for it to change.

## Credits

Sauce's logo, favicon and colors come from getsauce.com and are used only for this assignment. The restaurant logos and the Ops Copilot logo are made up. The Ops Copilot lettering is drawn from [Alfa Slab One](https://fonts.google.com/specimen/Alfa+Slab+One), an open-licensed font.

## Build time

About 4.5 hours, not counting a 30-minute break and an hour for dinner. Planning took about 20 more minutes.
