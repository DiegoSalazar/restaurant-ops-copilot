# Restaurant Ops Copilot

Turns a stream of restaurant events into a short, ranked list of problems, each backed by the events that support it.

> Work in progress. The full README arrives with the last build stage.

## Run it

```sh
docker compose up --build
```

The app is at http://localhost:3000. If that port is taken, use `PORT=3001 docker compose up --build`.

Then send the sample events and look at the result:

```sh
examples/send-sample.sh
docker compose exec postgres psql -U postgres copilot -c "select id, priority, priority_reason, analysis_status from findings"
```

## Test it

The tests need Node 22 and a Postgres they can create a `copilot_test` database in:

```sh
npm ci
docker run -d --name copilot-test-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
npm test
```
