# Krikbuzz Live

Krikbuzz Live is a cricket match centre in development. The current screen checks a JavaScript Express API from a React client. It shows the HTTP status, the time the request took, and the latest check time. The check runs on page load and on demand.

## Local development

Use Node.js 24 LTS and npm. Run these commands from the project root.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). Use **Check again** to repeat the request or click the endpoint to inspect its JSON. Stop both processes with Ctrl+C.

One npm workspace manages the React + Vite client, the Express server, and a shared lockfile. The Vite dev proxy forwards requests under `/api` to Express on port 5000. The browser uses a relative URL.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run Vite and the API with automatic reload |
| `npm run dev -w server` | Run the API by itself with Nodemon |
| `npm start -w server` | Run the API by itself with Node |
| `npm run dev -w client` | Run Vite by itself |
| `npm test` | Run Vitest checks for Express and the client request logic |
| `npm run build` | Build the React bundle in `client/dist` |

### Configuration

Defaults work without a database, an account or a local environment file. For optional overrides, copy `.env.example` to `.env` at the root and restart the development command.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5000` | Express port used by the API and Vite proxy |
| `CLIENT_ORIGIN` | `http://localhost:3000` | Allowed browser origin for direct cross-origin API access |

Keep secrets out of the client bundle and version control. The Vite dev server uses port 3000 and listens on the network for development. Run it on a trusted network.

### Check the API

```sh
curl -i http://127.0.0.1:5000/api/health
curl -i http://localhost:3000/api/health
```

Both paths return HTTP 200 with `{"status":"ok"}` and a `no-store` cache policy. This public endpoint reports that Express can handle a request. It does not test database access, WebSockets or a model provider. No other application endpoints are implemented yet.

If port 5000 is busy, choose a free API port in `.env`. Keep the client and API ports distinct. If only the first curl command works, check that Vite is running and restart it after changing the port.

## AI usage log

| Date | Assistance | Verification |
| --- | --- | --- |
| 22 Dec 2026 | Codex assisted with the JavaScript workspace, Express health route, React status page, test cases and setup instructions. | Use the test and build commands above, then inspect the endpoint and retry states in the browser. |
