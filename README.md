# Krikbuzz Live

A live cricket match centre built with React, Express, MongoDB, WebSockets and Groq. The demo runs a simulated match with a live scoreboard and ball-by-ball feed.

[Open the live demo](https://krikbuzz-live-owep.onrender.com/match/demo)

## Fan test login

Use this demo account to try fan chat and predictions on the hosted match.

| Field | Value |
| --- | --- |
| Email | `review-fan-18ded5ae@example.com` |
| Password | `IXS_pzC2waw2dmKmguhwMqIK` |
| Role | Fan |

[Log in to the live demo](https://krikbuzz-live-owep.onrender.com/login)

## What Krikbuzz Live includes

| Feature | What you can try |
| --- | --- |
| Auth and roles | Fan signup, login, session recovery, logout and server-enforced fan/admin permissions. |
| Live scoreboard | Automatic demo, legal-ball scoring, extras, player figures and ball-by-ball history. |
| WebSockets and replay | Live updates and ordered replay of missed deliveries when a fan reconnects. |
| Predictions and leaderboard | Runs-bucket picks, over-based scoring and live rankings. |
| Fan chat | Groq-moderated posts, realtime delivery, message history and a per-fan rate limit. |
| Match AI | Ask the Match answers grounded in the scorecard and AI commentary on batches of recent deliveries. |
| Mobile interface | Responsive scorecards, match controls and keyboard navigation. |
| Redis scaling | Two API instances, shared Redis and a simulator relay verified with the local setup. |
| Innings summaries | A recap with three highlights grounded in each completed innings. |
| Offline scorecard | Saved scorecards, offline reload and catch-up on reconnect. |
| Wicket alerts | Browser push notifications when a wicket falls. |
| Voice input | Dictate and review an Ask the Match question before sending it. |

## Verified on the demo

The live demo runs on Render with a single API instance and MongoDB Atlas. During the 50-client test, all 10 measured balls reached every client in order, and reconnecting clients recovered their missed balls. Live checks also covered account flows, prediction settlement, chat moderation, Ask the Match, saved commentary, innings summaries and offline scorecards. Wicket alerts and voice input were confirmed on a test device.

Local verification included 78 unit tests, 46 database integration checks covering Redis and wicket push, and a production build. The Groq commentary update passed its integration checks and was verified on Render.

## How a match works

1. **Play a delivery.** The simulator picks the next delivery for the demo match. After a match ends, it starts a new round while keeping the earlier deliveries in history.
2. **Save the score.** One MongoDB transaction records the delivery, updates the scoreboard, and settles predictions when the over finishes. Each ball receives a sequence number.
3. **Deliver the update.** The WebSocket hub sends the committed ball to fans watching the match. A reconnecting browser sends its last applied sequence and receives the missed balls in order before continuing live.
4. **Publish match insights.** Ask the Match answers from stored scores and player figures. The commentary worker selects lines from verified delivery facts for batches of recent balls. Completed innings get a recap with three highlights.

Fans can make one prediction per over before the first delivery of that over. An exact runs bucket earns 10 points, an adjacent bucket earns 3, and the leaderboard displays the settled scores. Fan chat is moderated before messages are stored and broadcast to the match room.

The browser stores the latest scorecard in IndexedDB and uses a service worker to open the match offline. The same service worker displays wicket notifications for subscribed browsers. Voice input fills an editable question before submission.

## Architecture

| Component | Role |
| --- | --- |
| React and Vite | Match centre, mobile scorecard, ball history, chat, predictions and account views. |
| Express and WebSockets | Match API, session and role checks, realtime delivery and reconnect replay. |
| MongoDB replica set | Stores match rounds, deliveries, sessions, predictions and chat. Transactions coordinate score updates and prediction settlement. |
| Groq | Chat moderation, question understanding, innings summaries and batched commentary. |
| Redis relay | Shares committed events between API processes in the multi-instance setup verified locally. |
| Render and MongoDB Atlas | Host the public demo and its database. |

## Run locally

With Node.js 24 and Docker Compose running, install dependencies, start MongoDB and launch the app:

```sh
npm ci
npm run db:up
npm run dev
```

Copy `.env.example` to `.env` to set local overrides. Production uses a MongoDB connection string and a private session secret. Configure the Groq key for match insights and chat moderation, and a VAPID key pair for wicket notifications.

### Verification commands

```sh
npm test
npm run test:db
npm run build
```

The repository includes `DEVELOPMENT.md` for environment variables, API contracts and test account setup, `ARCHITECTURE.md` for system design, and `ops/SCALING.md` for the Redis setup.

## AI usage log

- **Development assistance:** I used AI tools for implementation help, debugging and test suggestions. The project was checked with unit tests, integration tests and live browser checks on Render.
- **In the app:** Groq supports chat moderation, question understanding, innings summaries and commentary for selected deliveries. Match answers and commentary use recorded cricket data.
