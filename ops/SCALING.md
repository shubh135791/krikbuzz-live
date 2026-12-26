# Two API instances with Redis

Nginx forwards HTTP and WebSocket traffic to API A on port 5000 and API B on port 5001. Each API serves its own sockets and uses the same MongoDB replica set and session secret. Run exactly one relay for that database and Redis channel. The relay runs the automatic simulator and the commentary, innings summary and wicket push workers, then publishes committed MongoDB changes over Redis.

## Run on Linux

1. Build the client with `npm run build` and start local MongoDB with `npm run db:up`.
2. Run `docker compose --profile scale up -d redis gateway`. The local Redis and gateway ports are 6379 and 5100. The gateway uses Docker host networking to reach both loopback API ports.
3. In the project root `.env`, set `REDIS_URL=redis://127.0.0.1:6379`, `CLIENT_ORIGIN=http://127.0.0.1:5100` and a private `JWT_SECRET` of at least 32 bytes. Use the same secret and MongoDB URI for both API instances. Set `GROQ_API_KEY` for moderated chat, Ask the Match, innings summaries and batched commentary. The APIs and relay can read the same environment file.
4. Run each process from the project root in its own terminal.

   ```sh
   INSTANCE_ID=relay npm run start:relay
   INSTANCE_ID=api-a PORT=5000 npm start
   INSTANCE_ID=api-b PORT=5001 npm start
   ```

5. Open `http://127.0.0.1:5100/match/demo`. Check the `X-Krikbuzz-Instance` response header on HTTP requests or WebSocket upgrades to see which API served them. Use the optional `REDIS_CHANNEL` override to isolate multiple copies sharing the same Redis instance.

## Delivery and recovery

The relay reads the MongoDB change stream after commit. Redis carries ball, approved chat, commentary and innings summary events to both APIs. The APIs derive leaderboard updates from committed ball events. Each socket applies consecutive ball sequences and suppresses repeated sequences. The hub also keeps a bounded set of recent event IDs. The chat allowance is a single atomic MongoDB update per fan. The simulator's sequence check, prediction settlement transaction and worker leases still protect their writes.

A missing Redis frame, a relay restart or a disconnected subscriber causes sockets to reconnect. The client sends its last applied sequence, and MongoDB supplies the missed balls in order. The client also refreshes chat history, rankings, commentary and summaries. The simulator can continue recording while a Redis outage interrupts delivery. A new publisher epoch forces connected clients to recover when the relay returns.

For standalone recovery, stop both Redis-mode APIs and the relay. Remove `REDIS_URL` from the server environment and start one API with `npm start`. It will run the simulator and background jobs and stream directly from MongoDB. Keep the same MongoDB database and JWT secret to preserve scores and sessions. Use the standalone endpoint directly or change the upstream pool to target the standalone instance.

## Verify

```sh
REDIS_TEST_URL=redis://127.0.0.1:6379 node --test tests/redis-scale.integration.js
npm run test:realtime -- --url http://127.0.0.1:5100 --clients 50 --balls 10 --report realtime-local.json
```

The report groups receipts by API instance. The two-process test checks identical fan-out for both endpoints, shared chat limits and ordered replay across a relay restart. To exercise gateway failover, stop one API with a connected fan and verify that the other API replays the missed range through port 5100.

## Plan for 100,000 fans

- Step through 1,000, 10,000 and 100,000 concurrent connections on separate load generators. Measure p95 and p99 delivery latency, reconnect time and errors per instance. Vary match-room sizes and run a one-room peak.
- Budget at least two gateway sockets per fan, one client and one upstream. Size gateway workers, OS file descriptors, API instances and their connection limits from measured capacity. The supplied Nginx config targets local development.
- Measure per-connection process memory and buffered bytes with realistic slow clients. Include a reconnect burst and verify slow sockets disconnect at the buffered byte limit. Track gateway and API CPU, RSS and network throughput.
- Measure wire sizes for each event. As a planning example, a 550-byte ball event every 1.5 seconds to 100,000 fans needs about 293 Mbps of payload egress before transport overhead, commentary and chat. Exercise approved chat bursts separately.
- Track Redis publish delay, MongoDB transaction and replay timings, connection pool saturation and replay query rate. Test an API outage, a relay restart and a Redis interruption while the simulator writes. Tune reconnect jitter and data access against measured peak load before increasing capacity.
