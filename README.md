# Krikbuzz Live

A cricket match centre in development with a React client, Express API and MongoDB. The current status page checks the HTTP server and database separately. Checks run on page load and whenever you select **Check again**.

## Run locally

Use Node.js 24 LTS, npm and Docker Desktop or Docker Engine with Compose v2. Start Docker first. Run these commands from the project root.

```sh
npm ci
npm run db:up
npm run dev
```

The first database launch downloads the MongoDB 8 image. Wait for the message that replica set rs0 is ready. Open [localhost:3000](http://localhost:3000). The development proxy forwards /api to Express on port 5000. A single npm workspace manages both packages with one lockfile.

To run the built UI and API from the same local Express process, stop the dev command with Ctrl+C, run `npm run build` followed by `npm start` and open [127.0.0.1:5000](http://127.0.0.1:5000). Rebuild after frontend changes.

| Command | Purpose |
| --- | --- |
| `npm run db:up` | Start MongoDB and initialize the local single-member replica set if needed |
| `npm run db:stop` | Stop MongoDB without deleting the data volume |
| `npm run dev` | Start the API and Vite with automatic reload |
| `npm run dev -w server` | Run the API with Nodemon |
| `npm run dev -w client` | Run Vite only |
| `npm test` | Run the isolated Vitest suites without requiring MongoDB |
| `npm run test:db` | Run real transaction, reconnect and rollback tests against the test database |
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

Mongoose selects the database explicitly by environment. Development uses krikbuzz_dev, tests use krikbuzz_test, and production mode uses krikbuzz_production. This selection takes precedence over a database name in the URI. Use a dedicated user with appropriate permissions for each external database. The integration tests use unique disposable documents and remove only those records.

## Status checks

```sh
curl -i http://127.0.0.1:5000/api/health
curl -i http://127.0.0.1:5000/api/ready
```

- GET /api/health returns HTTP 200 with `{"status":"ok"}` when the web server responds. No database operation is required.
- GET /api/ready returns HTTP 200 with `{"status":"ready"}` when the current MongoDB connection reports a writable replica set primary or router and session support. Other cases return HTTP 503 with `{"status":"unavailable"}`. The probe does not write data or verify every user permission.
- If the browser cannot verify readiness, it displays Unknown. Select **Check again** after restoring access. Both endpoints disable response caching.

If the database is down when Express starts, the API retries the initial connection after five seconds per failed attempt. After the first connection succeeds, the MongoDB driver handles recovery. To diagnose an unavailable local database, check `docker compose ps` and `docker compose logs mongo`, then repeat `npm run db:up`. The app does not write cricket data during these checks. MongoDB creates databases lazily, so krikbuzz_dev may be absent until its first write.

## AI usage log

| Date | Assistance | Verification |
| --- | --- | --- |
| 22 Dec 2026 | Codex assisted with the workspace, Express health route, React status UI, tests and setup instructions. | Run the test and build commands, inspect the health endpoint and exercise retry. |
| 22 Dec 2026 | Codex assisted with Mongoose configuration, replica set setup, readiness, local build serving and transaction tests. | Run both test suites and repeat the stop and recovery checks. |
