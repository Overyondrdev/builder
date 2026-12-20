// Live rooms: the WebSocket upgrade at /api/live/:room (sign-in, same Origin, the app's room guard, identity headers set
// by the Worker only) and the LiveRoom Durable Object's relay (src/live.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../src/index.js';
import { LiveRoom, MAX_MESSAGE } from '../src/live.js';
import { setLiveGuard } from '../src/router.js';
import { BASE, call, makeEnv, OWNER, STAFF } from './helpers.js';

const WS = { upgrade: 'websocket', origin: BASE };

test('the upgrade needs a sign-in, a WebSocket, our own Origin and the room guard', async () => {
  const env = await makeEnv();
  assert.equal((await call(env, worker, '/api/live/deck1', { as: null, headers: WS })).status, 401);
  assert.equal((await call(env, worker, '/api/live/deck1', { headers: { origin: BASE } })).status, 426);
  assert.equal((await call(env, worker, '/api/live/deck1', { headers: { upgrade: 'websocket', origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(env, worker, '/api/live/deck1', { headers: { upgrade: 'websocket' } })).status, 403, 'no Origin');
  assert.equal((await call(env, worker, '/api/live/deck1', { headers: WS })).status, 403, 'no guard set: nobody joins');
  assert.equal(env.LIVE.calls.length, 0);
  assert.equal((await call(env, worker, '/api/live/bad.room', { headers: WS })).status, 404, 'room names are [A-Za-z0-9_-]');
});

test('allowed: forwarded to the room by name, with who connected set by the Worker (a browser can\'t set it)', async () => {
  const env = await makeEnv();
  setLiveGuard(async (e, user, room) => room === 'deck1' && user.email === STAFF);
  assert.equal((await call(env, worker, '/api/live/deck2', { headers: WS })).status, 403);
  assert.equal((await call(env, worker, '/api/live/deck1', { as: OWNER, headers: WS })).status, 403);
  const r = await call(env, worker, '/api/live/deck1', { headers: { ...WS, 'x-live-email': 'forged@example.com', 'x-live-name': 'Forged' } });
  assert.equal(r.status, 200);
  assert.equal(env.LIVE.calls.length, 1);
  assert.equal(env.LIVE.calls[0].room, 'deck1');
  assert.equal(env.LIVE.calls[0].headers['x-live-email'], STAFF);
  assert.equal(env.LIVE.calls[0].headers['x-live-name'], 'Test Person');
  // A guard that throws refuses.
  setLiveGuard(async () => { throw new Error('boom'); });
  const orig = console.error; console.error = () => {};
  try { assert.equal((await call(env, worker, '/api/live/deck1', { headers: WS })).status, 403); } finally { console.error = orig; }
});

/** A socket and room state like the hibernation API's, recording what each socket is sent. */
function fakeSocket(who) {
  let att = who;
  return { sent: [], closed: null, send(t) { this.sent.push(JSON.parse(t)); }, close(code, reason) { this.closed = [code, reason]; }, serializeAttachment(v) { att = v; }, deserializeAttachment() { return att; } };
}

test('LiveRoom relays JSON to the others with the sender\'s identity, ignores junk, answers ping, says who left', async () => {
  const a = fakeSocket({ email: STAFF, name: 'Cy' });
  const b = fakeSocket({ email: OWNER, name: 'Ada' });
  const room = new LiveRoom({ getWebSockets: () => [a, b] }, {});
  await room.webSocketMessage(a, JSON.stringify({ type: 'edit', slide: 's1', from: { email: 'forged@example.com' } }));
  assert.deepEqual(b.sent, [{ type: 'edit', slide: 's1', from: { email: STAFF, name: 'Cy' } }]);
  assert.equal(a.sent.length, 0, 'not echoed to the sender');
  await room.webSocketMessage(a, 'not json');
  await room.webSocketMessage(a, JSON.stringify([1, 2]));
  await room.webSocketMessage(a, JSON.stringify({ big: 'x'.repeat(MAX_MESSAGE) }));
  await room.webSocketMessage(a, new ArrayBuffer(4));
  assert.equal(b.sent.length, 1);
  await room.webSocketMessage(a, JSON.stringify({ type: 'ping' }));
  assert.deepEqual(a.sent, [{ type: 'pong' }]);
  await room.webSocketClose(a, 1006, '');
  assert.deepEqual(b.sent.at(-1), { type: 'leave', from: { email: STAFF, name: 'Cy' } });
  assert.deepEqual(a.closed, [1000, ''], 'reserved close codes are answered with 1000');
  const res = await room.fetch(new Request('https://x/', { headers: { upgrade: 'websocket' } }));
  assert.equal(res.status, 403, 'no identity header: refused');
  assert.equal((await room.fetch(new Request('https://x/'))).status, 426);
});
