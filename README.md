# Restaurant Ops Copilot

Turns a stream of restaurant events into a short, ranked list of problems, each backed by the events that support it.

> Work in progress. The full README arrives with the last build stage.

## Run it

You need Docker, with Docker Desktop (or the Docker daemon) running.

```sh
docker compose up --build
```

Wait for `[worker] ready`, then open http://localhost:3000. If that port is taken, use `PORT=3001 docker compose up --build` and open http://localhost:3001.

No API key is needed. Without one, a scripted stand-in plays the AI, and its output is labeled "Simulated".

To use a real model, create a file named `.env` next to `docker-compose.yml` and start the app again. Git ignores the file, and only the worker reads it. The worker's log names the model it's using.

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

To stop, press `Ctrl+C`. Your data is kept until you run `docker compose down -v`.

## Develop with hot reload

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

## Quick scenario: three events become one finding

These steps describe the scripted AI. With Claude, the wording varies and the analysis can take longer.

Start with an empty database. If you have used the app before, run `docker compose down -v` first, because earlier events can join the same finding and change the counts below.

1. Open the app. You should see "Mama Rosa Trattoria", the word "Live", and "Nothing needs attention right now."
2. Click **Simulator** at the top right, then **Assignment sample**. The drawer shows three responses that start with `202` and end with "Accepted".
3. Watch the list without refreshing. One finding appears with an **Analyzing** badge, which goes away after about 5 seconds. The finding then shows:
   - **High** priority, plus **New** and **Simulated**
   - the title "Late deliveries and missing items"
   - "Supported by 3 events"
4. Click the finding to open its details.
5. Click a number in the summary. The matching event under **Evidence** is highlighted. The three events run from 1:55 PM to 4:10 PM on Jul 20, in the restaurant's time zone.
6. Click **Resend last event** in the simulator. It says "Already received, no change", and the finding still has 3 events.

If something looks stuck, check the logs with `docker compose logs web worker --tail 50`.

You can also send the sample from a terminal with `examples/send-sample.sh`. Its event IDs are fixed, so sending it twice shows that duplicates change nothing.

## Test it

The tests need Node 22 and a Postgres they can create a `copilot_test` database in:

```sh
npm ci
docker run -d --name copilot-test-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
npm test
```
