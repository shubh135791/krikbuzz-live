import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import app from '../server/src/app.js'
import { connectDatabase, disconnectDatabase } from '../server/src/config/database.js'
import { readConfig } from '../server/src/config/env.js'
import { demoMatchOptions } from '../server/src/data/demo-match.js'
import { Ball } from '../server/src/models/Ball.js'
import { Match, Round } from '../server/src/models/Match.js'
import { InningsSummary } from '../server/src/models/InningsSummary.js'
import { attachMatchHub } from '../server/src/realtime/matchHub.js'
import {
  createInningsSummaryProvider, processInningsSummary,
} from '../server/src/services/inningsSummaryWorker.js'
import { prepareMatches, recordBall, seedMatch, StaleSequenceError } from '../server/src/services/matches.js'

const matchId = randomUUID()
const signal = new AbortController().signal
let server, hub, url, roundId

before(async () => {
  await connectDatabase(readConfig({ NODE_ENV: 'test', MONGODB_TEST_URI: process.env.MONGODB_TEST_URI }).database)
  await prepareMatches()
  const match = await seedMatch(matchId, { ...demoMatchOptions, maxOvers: 1 })
  roundId = match.roundId
  server = createServer(app)
  hub = attachMatchHub(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = 'http://127.0.0.1:' + server.address().port
})

after(async () => {
  try {
    await hub?.close()
    if (server) await new Promise(resolve => server.close(resolve))
    await InningsSummary.deleteMany({ matchId })
    await Ball.deleteMany({ matchId })
    await Round.deleteMany({ matchId })
    await Match.deleteOne({ _id: matchId })
  } finally {
    await disconnectDatabase()
  }
})

async function until(check) {
  const deadline = performance.now() + 5000
  while (!check()) {
    assert.ok(performance.now() < deadline, 'Timed out waiting for match feed')
    await wait(10)
  }
}

async function readSummaries(query = '') {
  const response = await fetch(url + '/api/matches/' + matchId + '/innings-summaries' + query)
  assert.equal(response.status, 200)
  return (await response.json()).summaries
}

test('innings recaps are unique, factual, and published even after the demo rolls over', async () => {
  const events = []
  const socket = new WebSocket(url.replace('http', 'ws') + '/ws?sync=1&summaries=1&matchId=' + matchId)
  socket.onmessage = ({ data }) => events.push(JSON.parse(data))
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  let pending
  try {
    await until(() => events.some(event => event.type === 'caught-up'))
    const [home, away] = demoMatchOptions.teams
    const bowlerId = away.players[0].id
    await recordBall(matchId, 0, { bowlerId, batRuns: 4, boundary: 4 })
    for (let seq = 1; seq < 5; seq++) await recordBall(matchId, seq, { bowlerId, batRuns: 0 })
    const closingBall = { bowlerId, batRuns: 0 }
    const results = await Promise.allSettled([
      recordBall(matchId, 5, closingBall),
      recordBall(matchId, 5, closingBall),
    ])
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
    assert.ok(results.find(result => result.status === 'rejected').reason instanceof StaleSequenceError)
    const queued = await readSummaries()
    assert.deepEqual(queued.map(item => [item.innings, item.seq, item.runs, item.overs]), [[1, 6, 4, '1.0']])
    assert.equal(queued[0].recap, undefined)

    const generate = createInningsSummaryProvider({
      apiKey: 'test-key',
      async request(_url, { body }) {
        const options = JSON.parse(JSON.parse(body).messages[1].content)
        entered.resolve()
        await release.promise
        assert.ok(options.facts.some(fact => fact.id === 'final-over' && fact.text.includes('4 runs')))
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          intro: 1, highlights: ['final-over', 'batting', 'bowling'],
        }) } }] })
      },
    })
    pending = processInningsSummary({ generate, signal, matchId })
    await Promise.race([entered.promise, pending.then(() => assert.fail('Generator never entered'))])
    assert.equal(await processInningsSummary({ generate, signal, matchId }), false)
    await recordBall(matchId, 6, { bowlerId: home.players[0].id, batRuns: 6, boundary: 6 })
    const next = await recordBall(matchId, 7, { bowlerId, batRuns: 0 })
    assert.notEqual(next.match.roundId, roundId)
    await until(() => events.some(event => event.type === 'ball' && event.seq === 8))
    assert.equal(events.some(event => event.type === 'innings-summary'), false)

    // Invalid provider choices are retried without publishing invented highlights.
    const invalid = async () => ({ intro: 0, highlights: ['imaginary', 'batting', 'bowling'] })
    for (let i = 0; i < 3; i++) {
      assert.ok(await processInningsSummary({ generate: invalid, signal, matchId, retryBaseMs: 0 }))
      if (i < 2) assert.equal((await readSummaries())[1].recap, undefined)
    }
    release.resolve()
    assert.equal(await pending, true)
    await until(() => events.filter(event => event.type === 'innings-summary').length === 2)
    assert.deepEqual(events.filter(event => event.type === 'innings-summary')
      .map(event => [event.roundId, event.innings, event.seq]), [[roundId, 2, 7], [roundId, 1, 6]])

    const saved = await readSummaries('?roundId=' + roundId)
    assert.equal(saved.length, 2)
    assert.deepEqual(saved.map(item => [item.innings, item.runs, item.wickets, item.recap.source]),
      [[1, 4, 0, 'ai'], [2, 6, 0, 'scorecard']])
    assert.ok(saved.every(item => item.recap.highlights.length === 3))
    assert.match(saved[0].recap.text, /4\/0/)
    assert.match(saved[1].recap.text, /6\/0/)
    assert.match(saved[0].recap.highlights[0], /4 runs in over 1/)
    assert.deepEqual(await readSummaries(), saved)
    assert.equal(await processInningsSummary({ signal, matchId }), false)

    for (let seq = 8; seq < 13; seq++) await recordBall(matchId, seq, { bowlerId, batRuns: 0 })
    const rateLimited = createInningsSummaryProvider({
      groqApiKey: 'groq-test',
      request: async () => new Response(null, { status: 429 }),
    })
    assert.equal(await processInningsSummary({ generate: rateLimited, signal, matchId }), true)
    const nextRecap = await readSummaries('?roundId=' + next.match.roundId)
    assert.equal(nextRecap[0].recap.source, 'scorecard')
    assert.equal(nextRecap[0].recap.highlights.length, 3)
    assert.equal(await processInningsSummary({ signal, matchId }), false)
  } finally {
    release.resolve()
    await pending?.catch(() => {})
    socket.close()
  }
})
