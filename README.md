# Krikbuzz Live

A cricket match centre in development with a React client, Express API and MongoDB. Fans can register, log in, view their account and log out. A private provisioning command creates administrators. The public /status page checks the HTTP server and database separately. Checks run on page load and whenever you select **Check again**.

## Run locally

Use Node.js 24 LTS, npm and Docker Desktop or Docker Engine with Compose v2. Start Docker first. Run these commands from the project root.

```sh
npm ci
npm run db:up
npm run dev
```

The first database launch downloads the MongoDB 8 image. Wait for the message that replica set rs0 is ready. Open [localhost:3000](http://localhost:3000). The development proxy forwards /api and WebSocket upgrades on /ws to Express on port 5000. A single npm workspace manages both packages with one lockfile.

To run the built UI and API from the same local Express process, stop the dev command with Ctrl+C, run `npm run build` followed by `npm start` and open [127.0.0.1:5000](http://127.0.0.1:5000). Rebuild after frontend changes.

| Command | Purpose |
| --- | --- |
| `npm run db:up` | Start MongoDB and initialize the local single-member replica set if needed |
| `npm run db:stop` | Stop MongoDB without deleting the data volume |
| `npm run dev` | Start the API and Vite with automatic reload |
| `npm run dev -w server` | Run the API with Nodemon |
| `npm run dev -w client` | Run Vite only |
| `npm test` | Run the isolated Vitest suites without requiring MongoDB |
| `npm run test:db` | Run authentication, authorization, match history, concurrency, replay and rollback tests against the test database |
| `npm run admin:create` | Create one administrator from temporary environment variables |
| `npm run build` | Build the React bundle into client/dist |
| `npm start` | Run Express locally, serving the API and the built client when present |

The local Docker setup publishes MongoDB on loopback only. It uses a named volume called mongo-data and no database password. Use it only on a trusted development machine. Keep port 27017 free. The initialization script always targets this local port. If you already have an appropriate external replica set, skip the Docker commands and provide the separate URIs below. A standalone MongoDB server cannot handle the transactions used here.

## Environment

Defaults work with the local Compose service. To override them, copy `.env.example` to `.env` at the root, update the private copy and restart the application. Keep connection strings and credentials out of the browser, screenshots and version control.

| Variable | Purpose |
| --- | --- |
| `PORT` | API port, default 5000. Keep this distinct from Vite port 3000. |
| `CLIENT_ORIGIN` | Browser origin allowed by CORS for direct API access, default http://localhost:3000 |
| `NODE_ENV` | development by default. Also accepts test or production. |
| `MONGODB_URI` | Development connection string. Required explicitly in production mode. |
| `MONGODB_TEST_URI` | Optional test-only connection string. Defaults to the local replica set independently of MONGODB_URI. |
| `JWT_SECRET` | Use a private random secret of at least 32 bytes. Required in production. If omitted, local restarts invalidate sessions. |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Temporary inputs to the private local admin command. |

Mongoose selects the database explicitly by environment. Development uses krikbuzz_dev, tests use krikbuzz_test, and production mode uses krikbuzz_production. This selection takes precedence over a database name in the URI. Use a dedicated user with appropriate permissions for each external database. The integration tests use unique disposable documents and remove only those records.

## Accounts and permissions

Visit /signup and create a fan with a unique email and a password of at least eight characters (at most 72 UTF-8 bytes). Use /login for existing accounts. The app opens /account after authentication and preserves the original protected destination on a sign-in redirect. The public status link and match history work without an account. Administrators have a demo match control on /account.

To test the admin role, set the three ADMIN variables in your private root .env with a new email and a strong, unique password. Run `npm run admin:create` once, then remove those variables. Log in with the new credentials and select **Verify admin access**. The command refuses to overwrite existing users. No shared test credentials are bundled.

| Method and route | Input | Success |
| --- | --- | --- |
| POST /api/auth/signup | JSON with name, email, password | 201 with token and user |
| POST /api/auth/login | JSON with email, password | 200 with token and user |
| GET /api/auth/me | Authorization header | 200 with user |
| POST /api/auth/logout | Authorization header | 204 and revocation of this session |
| GET /api/admin/access | Admin authorization header | 200 with access granted |
| GET /api/auth/session | Same-origin browser with X-Krikbuzz-Client set to web | 200 with the existing token and user, or a null user |

Send `Authorization: Bearer <token>` on protected endpoints. The profile contains only id, name, email and role. Invalid input gives 400, missing or invalid credentials 401, insufficient role 403, duplicate email 409 and rate limits 429. Authentication requires a ready MongoDB replica set. Signup commits the user and session in one transaction.

JWTs expire after one hour. The server checks the session and current database role on each protected request. React keeps its token in memory. Reloading uses an HttpOnly, SameSite=Strict session cookie scoped to /api/auth. Production enables Secure cookies and requires HTTPS. The cookie allows recovery only through the session endpoint, without extending the expiry. Logging out revokes that session on the server. Passwords are hashed with bcrypt at cost 12.

The API limits failed login attempts to 10 and signup requests to 20 per client IP per 15 minutes, using process memory. For a deployment behind a proxy, configure trusted proxy boundaries and shared limits across instances. For local use, run the Vite proxy or use the Express build as described above.

## Status checks

```sh
curl -i http://127.0.0.1:5000/api/health
curl -i http://127.0.0.1:5000/api/ready
```

- GET /api/health returns HTTP 200 with `{"status":"ok"}` when the web server responds. No database operation is required.
- GET /api/ready returns HTTP 200 with `{"status":"ready"}` when the current MongoDB connection reports a writable replica set primary or router and session support. Other cases return HTTP 503 with `{"status":"unavailable"}`. The probe does not write data or verify every user permission.
- If the browser cannot verify readiness, it displays Unknown. Select **Check again** after restoring access. Both endpoints disable response caching.

If the database is down when Express starts, the API retries the initial connection after five seconds per failed attempt. After the first connection succeeds, the MongoDB driver handles recovery. To diagnose an unavailable local database, check `docker compose ps` and `docker compose logs mongo`, then repeat `npm run db:up`. The probes are read-only. After connecting, the server prepares match indexes and seeds the demo match.

## Cricket scoring engine

The demo configuration has two fictional playing elevens and a limit of 20 overs per side. The first team listed bats first. The engine supports shorter innings for tests and local simulations.

```js
import { demoMatchOptions } from './server/src/data/demo-match.js'
import { applyDelivery, createMatch } from './server/src/services/scoring.js'

let match = createMatch(demoMatchOptions)
match = applyDelivery(match, { bowlerId: 'tides-11', batRuns: 4, boundary: 4 })
match = applyDelivery(match, { bowlerId: 'tides-11', wide: 1 })
// The first innings has 5 runs, 0 wickets and 0.1 overs.
```

`applyDelivery` accepts a score snapshot and one delivery and returns a new snapshot. `replayMatch` can rebuild the score from a configuration and ordered deliveries. The engine has no database or network dependency. Innings and player figures are JSON data. Rates are numbers rounded to two decimals, with `null` for an undefined rate. Overs are strings so `10.3` represents ten overs and three legal balls.

Every delivery requires `bowlerId`. Optional fields include `batRuns`, `wide`, `noBall` (set to `1`), `bye`, `legBye`, `boundary` (set to `4` or `6` when the ball reaches the boundary off the bat), and `dismissal`. `wide` includes its one-run penalty. Byes and leg-byes can accompany a no-ball. For dismissals, supply the `kind` and `batterId`. A run-out can also supply `end` as `striker` or `non_striker` to identify the vacant end after the scorer adjudicates an attempted run.

The engine handles bowled, caught, LBW, stumped, hit wicket, and run-out. It tracks free hits and counts a no-ball as a ball faced when the batter scores off it. The demo rules cover normal deliveries and exclude overthrow adjustments, retirements, per-bowler quotas, interrupted innings and tie-breakers. The second innings starts with a target one run higher than the first innings total. Results include wins by runs, wins by wickets, and ties.

Run `npm test -- tests/scoring.test.js` to verify the scoring rules independently of MongoDB.

## Public match history

The server creates `demo` once and preserves its score on subsequent starts. Sequence zero is the initial state. The first automatic delivery follows database initialization.

| Request | Response |
| --- | --- |
| `GET /api/matches` | A `matches` array. Each entry includes `id`, `roundId`, `seq` and the score through exactly that sequence. |
| `GET /api/matches/demo/balls?since=2` | A `balls` array containing every committed delivery after sequence 2 in ascending order, including extras and prior rounds. |

Both endpoints are public. Omitting `since` starts at zero. Passing the current sequence or a larger value returns an empty array. An invalid or repeated cursor returns 400, an unknown match returns 404, and an unavailable database returns 503. Each history request reads up to the sequence observed at the start of the query.

The score snapshot embeds teams, players and up to two innings. The round stores its original lineups, overs limit and starting sequence. Each delivery records the batters at the crease before the ball, bowler, one-based innings and over, bat runs, extras, legality, dismissal when applicable, round, sequence and server timestamp. The first delivery of the next game opens a new round while continuing the same match sequence.

`recordBall(matchId, expectedSeq, delivery)` uses a MongoDB transaction to update the score and sequence, open a round when needed and insert the delivery. Writers must supply the sequence used to generate the delivery. A stale writer receives `StaleSequenceError` and must read the new state before generating another ball. A unique index on `(matchId, seq)` prevents duplicate positions. `replayRound(matchId, roundId)` checks sequence continuity and reconstructs the round from the original configuration and deliveries.

With MongoDB running, use `node --test tests/matches.integration.js` for a focused check. Tests use temporary match IDs in the test database to verify non-empty histories and transaction failures.

## Automatic demo match

Starting the API with `npm run dev` or `npm start` starts the demo after MongoDB is ready. The server plays with zero viewers. It targets 1.5 seconds between delivery starts, counting scoring and storage time inside the three-second budget. To observe the match, request `GET /api/matches` twice a few seconds apart and compare the demo sequence. Use that sequence with the history endpoint to read newer deliveries.

The simulator rotates the last five players in each lineup, preserves the current bowler across extra deliveries and uses the current striker for dismissals. The generator supports dot balls, running runs, boundaries, wickets, wides and no-balls. When a team reaches the target, a boundary retains its full value and running runs stop at the winning run. A completed game stays visible until the first delivery of the next round.

The database stores the delivery timestamp and sequence in the scoring transaction. Automatic timers check eligibility using MongoDB server time. If two instances read the same sequence, only one can commit. The timer waits for the write to finish before scheduling another attempt. Restarting loads the saved score and resumes the schedule. An unavailable database or a stopped process can delay deliveries.

### Admin control

Log in as an administrator and select **Simulate next ball** on the account page. Each successful click generates one immediate delivery and moves the automatic schedule forward. The control uses `POST /api/matches/:id/simulate` with the Bearer header. The server chooses the outcome and requires no request fields. A 200 response contains the saved `ball` and updated `match`. Missing credentials return 401, a fan receives 403, an unknown match returns 404 and a competing delivery can return 409.

Run `npm test -- tests/simulator.test.js` for generation rules and `node --test tests/simulator.integration.js` with MongoDB running for permissions, round rollover and competing timers.

## Mobile match centre

Open `/` for the public demo card or `/match/demo` for the live scoreboard, recent balls, over timeline and player scorecards. The browser loads the saved score and fetches the current round history through that snapshot's sequence. It applies newer deliveries through the same scoring engine as the server. The timeline starts a new list when the simulator starts another round.

The last score remains visible while reconnecting. The connection requests an optional `sync=1` message and marks the score caught up once `{"type":"caught-up","seq":…}` confirms the replay position. The ball history API accepts optional `through` and `roundId` filters to load history belonging to a particular snapshot.

## Live ball feed

Open a standard WebSocket at `/ws?matchId=demo&since=100`. Use the sequence in the current match snapshot for a first visit, or the last consecutively applied sequence on reconnect. Omitting `since` starts at zero. Each JSON message has `type: "ball"` and the same delivery fields as the HTTP history, including `matchId`, `roundId` and the top-level integer `seq`. The match feed is public and read-only.

Each API process shares one MongoDB change stream among its sockets. The database user needs permission to watch inserts on the balls collection. The hub registers a fan in its match room, queues live inserts, captures the latest stored sequence and reads history through that sequence in pages of 128. It drains the queue, skipping overlapping deliveries, before switching the fan to live delivery. A heartbeat checks connections every 30 seconds. A full send buffer or replay queue closes the affected connection so the client can resume at its own pace.

The browser service `subscribeToMatch({ matchId, since, onBall, onStatus })` returns a cleanup function. Apply each ball synchronously in `onBall`. The service ignores duplicates and reconnects with exponential backoff and jitter after a gap or interrupted connection. An unknown match or cursor ahead of the match closes with code 1008. Fetch a valid snapshot before subscribing again.

Run this in the browser console on the local app to watch two deliveries.

```js
const { matches } = await (await fetch('/api/matches')).json()
const { seq } = matches.find(match => match.id === 'demo')
const url = new URL('/ws', location.href)
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
url.search = new URLSearchParams({ matchId: 'demo', since: seq })
const feed = new WebSocket(url)
feed.onmessage = ({ data }) => {
  const ball = JSON.parse(data)
  console.log(ball.seq, ball.runs)
  if (ball.seq === seq + 2) feed.close()
}
```

Run `node --test tests/realtime.integration.js` with the local replica set for the 50-client timing, replay handoff, room isolation and heartbeat checks.

## WebSocket performance check

Run this against your own running Krikbuzz server with the demo simulator active.

```sh
npm run test:realtime -- --url http://127.0.0.1:5000 --report realtime-local.json
```

The default run first measures ten consecutive committed balls across 50 connected fans. It then opens a fresh set of sockets, disconnects five fans for at least three balls and checks that they replay the missing range and receive later live deliveries in order. The HTTP history defines the expected deliveries for both checks. Use `--mode live` or `--mode reconnect` to run one check.

The report records committed sequence numbers, server timestamps, client receipt times, estimated clock offset, mean, p95 and maximum delivery latency, and maximum simulator gap. It also counts missing, duplicate, out-of-order or mismatched messages. The live check fails if the worst clock-adjusted latency plus its uncertainty exceeds 1,000 ms or if two measured deliveries are more than 3,000 ms apart. The runner exits nonzero on a failed check.

Clock samples use the `X-Server-Time-Ms` response header from `/api/health`. Latency starts at the stored ball timestamp, which the writer assigns before its insert commits. The estimate includes storage and fan-out time. The calibration assumes the API host clock and ball writer clock agree across instances. Run the benchmark from the intended client region and use `--revision <deployed-commit-hash>` with the deployed origin to label that report.

## Over predictions

Fans can submit one pick for the next eligible over from the public match page after logging in. The allowed run buckets are `0-5`, `6-10` and `11+`. The first delivery closes that over, including a wide or no-ball. After the last over of the first innings starts, the next eligible over is the first over of the chase.

Use `POST /api/matches/:id/predictions` with a fan Bearer token and a JSON body such as `{"innings":1,"over":2,"bucket":"6-10"}`. Pass the optional `roundId` from the displayed snapshot to bind a submission to that round. A successful submission returns 201 and the saved prediction. Duplicate picks, stale rounds and ineligible overs return 409. `GET /api/matches/:id/predictions` returns the authenticated fan's saved choices for the current round.

The match sequence check and prediction insert run in one transaction that writes the same match document as the delivery writer. A unique index enforces one prediction per round, fan, innings and over. New picks start with zero points and pending settlement.

## AI usage log

| Date | Assistance | Verification |
| --- | --- | --- |
| 22 Dec 2026 | Codex assisted with the workspace, Express health route, React status UI, tests and setup instructions. | Run the test and build commands, inspect the health endpoint and exercise retry. |
| 22 Dec 2026 | Codex assisted with Mongoose configuration, replica set setup, readiness, local build serving and transaction tests. | Run both test suites and repeat the stop and recovery checks. |
| 22 Dec 2026 | Codex assisted with accounts, role checks, React forms and integration tests. Image generation supplied the original cricket artwork. | Test signup, login, duplicate rejection, expired and revoked sessions, admin checks and mobile layouts. |
| 22 Dec 2026 | Codex assisted with the cricket scoring engine, fictional playing elevens and delivery fixtures. | Replay the scoring fixture and check extras, player figures, innings endings and match results. |
| 22 Dec 2026 | Codex assisted with match storage, the public match routes and integration tests. | Verify ordered history, duplicate writes, transaction rollback, round transitions and replay after restarting the API. |
| 22 Dec 2026 | Codex assisted with delivery generation, scheduling, admin controls and tests. | Check a short unattended game, database commit intervals, simultaneous timers, restart recovery and browser permissions. |
| 23 Dec 2026 | Codex assisted with WebSocket delivery, reconnect handling and regression tests. | Run the browser service tests, the local 50-client test, replay across a server restart and round change, and the development proxy smoke check. |
