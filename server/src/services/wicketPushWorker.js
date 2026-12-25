import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { sendNotification } from 'web-push'
import { PushDelivery, PushSubscription, WicketPush } from '../models/WicketPush.js'

const lifetimeMs = 5 * 60_000

export async function queueWicketPush(ball, innings, teams, session, startedAt) {
  const team = teams.find(team => team.id === innings.battingTeamId)
  const batter = team.players.find(player => player.id === ball.dismissal.batterId)
  const body = (batter ? batter.name + ' is out. ' : '') +
    team.name + ' ' + innings.runs + '/' + innings.wickets + ' (' + innings.overs + ' ov)'
  await new WicketPush({
    matchId: ball.matchId, seq: ball.seq, body,
    createdAt: startedAt, dueAt: startedAt, expiresAt: new Date(startedAt.getTime() + lifetimeMs),
  }).save({ session })
}

async function deliver(event, subscription, send) {
  const ttl = Math.floor((event.expiresAt.getTime() - Date.now()) / 1000)
  if (ttl <= 0) return

  // Claim before sending. If the provider accepts a request but the response is
  // lost, retrying it could show a second alert.
  try {
    await PushDelivery.collection.insertOne({
      _id: event._id + ':' + subscription._id, expiresAt: event.expiresAt,
    }, { writeConcern: { w: 'majority' } })
  } catch (error) {
    if (error.code === 11000) return
    throw error
  }

  const { endpoint, keys } = subscription
  try {
    await send({ endpoint, keys }, {
      matchId: event.matchId, seq: event.seq, body: event.body,
    }, ttl)
  } catch (error) {
    if (error.statusCode === 404 || error.statusCode === 410) {
      await PushSubscription.deleteMany({ endpoint, 'keys.auth': keys.auth, 'keys.p256dh': keys.p256dh })
    } else {
      // The provider error can contain the private subscription URL.
      console.warn('Wicket push delivery failed', Number(error.statusCode) || error.name)
    }
  }
}

export async function processWicketPush({ send, signal }) {
  const now = new Date()
  const lease = randomUUID()
  const event = await WicketPush.collection.findOneAndUpdate({
    dueAt: { $lte: now }, expiresAt: { $gt: now },
  }, { $set: { dueAt: new Date(now.getTime() + 30_000), lease } }, {
    sort: { dueAt: 1 }, returnDocument: 'after',
  })
  if (!event) return false

  const subscriptions = PushSubscription.find({
    matchId: event.matchId, subscribedAt: { $lte: event.createdAt },
  }).lean().cursor({ batchSize: 32 })
  try {
    for await (const subscription of subscriptions) {
      if (signal.aborted || Date.now() >= event.expiresAt.getTime()) break
      // The cursor may have buffered a subscription that just opted out.
      const active = await PushSubscription.exists({
        _id: subscription._id, subscribedAt: subscription.subscribedAt, 'keys.auth': subscription.keys.auth,
      })
      if (active) await deliver(event, subscription, send)
    }
  } finally {
    await subscriptions.close()
  }
  if (!signal.aborted) {
    await WicketPush.updateOne({ _id: event._id, lease }, { $unset: { dueAt: '', lease: '' } })
  }
  return true
}

export function startWicketPushWorker(vapid) {
  if (!vapid) return { stop: async () => {} }
  const controller = new AbortController()
  const { signal } = controller
  const send = (subscription, payload, TTL) => sendNotification(subscription, JSON.stringify(payload), {
    vapidDetails: vapid, TTL, urgency: 'high', timeout: 5000,
    proxy: process.env.HTTPS_PROXY ?? process.env.https_proxy,
  })
  const worker = (async () => {
    while (!signal.aborted) {
      try {
        if (await processWicketPush({ send, signal })) continue
      } catch (error) {
        console.warn('Wicket push worker failed', error.name)
      }
      await wait(500, undefined, { signal, ref: false }).catch(() => {})
    }
  })()
  return { async stop() {
    controller.abort()
    await worker
  } }
}
