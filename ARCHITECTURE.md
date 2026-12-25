# Architecture

Krikbuzz Live uses React, Express, MongoDB and native WebSockets. MongoDB runs as a replica set because delivery recording and prediction settlement use transactions, and committed updates are streamed through change streams.

```mermaid
flowchart LR
  Fan[React client] -->|HTTP API| API[Express]
  API --> DB[(MongoDB replica set)]
  Simulator[Demo simulator] -->|Transactional delivery| DB
  DB -->|Committed changes| Hub[WebSocket hub]
  Hub -->|Balls and feature updates| Fan
  Workers[Commentary, innings summary, wicket workers] --> DB
  Workers --> Providers[LLM and browser push services]
  Fan --> Local[(IndexedDB scorecard and service worker cache)]
```

## Delivery and recovery

The simulator continually advances match `demo`. Each delivery has a match-wide increasing integer `seq`, including deliveries in subsequent demo rounds. A transaction inserts the ball, updates the score snapshot, and settles predictions when the over finishes. A unique match/sequence index and an expected-sequence check protect concurrent writes. Overs count legal deliveries only.

The hub publishes committed changes to each match room. On reconnect, the client supplies its last applied sequence. The hub subscribes to changes, buffers incoming balls, reads a bounded sequence of stored history pages, then drains the buffered events before switching the socket to live mode. The client ignores duplicate sequences and reconnects on a gap. Slow sockets have bounded outgoing buffers and reconnect to recover from storage.

The browser saves a public score snapshot, recent balls and receipt time in IndexedDB. The service worker caches the generated public application shell. Offline pages display their saved timestamp. Predictions require an online connection.

## Data model

| Collection | Responsibility |
| --- | --- |
| Users, Sessions | Normalized unique email, password hash, server role and expiring/revocable sessions |
| Matches, Rounds | Current score snapshot and round-specific configuration |
| Balls | Ordered deliveries, scoring facts, over outcomes and commentary jobs |
| Predictions | One pick per round/user/innings/over, bucket, settlement status and points |
| ChatMessages, ChatRateLimits | Approved messages and atomic fan rate limits |
| InningsSummaries | One summary per match/round/innings, recorded facts and processing lease |
| PushSubscriptions, WicketPushes, PushDeliveries | Match subscriptions, wicket jobs and delivery records |

Prediction acceptance and over-start locking run on the server against the stored match. The unique prediction index prevents duplicate picks. Scoring awards 10 points for the correct bucket and 3 for an adjacent bucket. A boundary bucket has only one adjacent bucket.

## Authentication and chat

Passwords use bcrypt. HTTP APIs accept Bearer tokens and check the current database role for protected actions. An HttpOnly session cookie restores a browser session. Production cookies require HTTPS. Administrator provisioning uses the private server command.

Chat allows five messages per fan per ten seconds. Moderation runs before an approved message is stored or broadcast. Blocked messages return HTTP 422. Provider failures return a retryable unavailable response. The client retains the draft.

## AI grounding

Commentary and summary workers operate asynchronously after ball commit. Their provider selects from facts or wording built from stored cricket data. Responses are validated before saving. Provider delay does not block live delivery. Missing commentary falls back to recorded delivery outcomes.

Ask uses local phrase recognition and an optional LLM intent classifier. The classifier returns a validated intent and explicit subject. The server computes answers from a captured score snapshot and recorded balls through its sequence. Future predictions and unavailable facts receive explicit responses. An ambiguous top-performer question asks the fan to choose top scorer or top wicket taker.

Voice input uses the browser's speech recognition service to populate the editable question. The fan submits the reviewed text through the same Ask API. Recognition stops on navigation away from the panel, offline state or unmount.

## Scaling and operational limits

Standalone mode runs the simulator and workers with one API. Redis mode uses two APIs and one relay that publishes committed changes. Both APIs share MongoDB, Redis and a stable session secret. See [SCALING.md](ops/SCALING.md) for setup, recovery and the 100,000-fan test plan.

At high fan counts, gateway socket limits, API memory, egress, reconnect queries and chat volume require measurement. Redis pub/sub provides live distribution, while persisted history provides replay. Authentication limits are currently per API process. A production proxy needs explicit trusted boundaries and shared auth limits.

Wicket alerts require HTTPS, browser support, user permission, VAPID configuration and reachable push services. Device settings determine visible popups and sound. Speech support depends on the browser. Real provider and hosted-environment verification are separate from tests using controlled responses. A local 50-client check does not establish 100,000-fan capacity.
