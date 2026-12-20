// LiveRoom: one Durable Object per live room (a deck being edited or presented), binding LIVE. The Worker
// (src/index.js) checks the sign-in, the Origin and who may join (router.js mayJoinLive) BEFORE forwarding the
// WebSocket upgrade here, and tells the room who connected in the X-Live-Email / X-Live-Name headers (it removes any a
// browser sent). The room holds no data and checks nothing about decks: it relays.
//
// Protocol: JSON text messages, at most 64 KiB each. Whatever a socket sends is relayed to every OTHER socket in the
// room with `from: { email, name }` added (a client can't pretend to be someone else). The room itself sends:
//   { type: 'hello', you, peers }   to a new socket (who else is here)
//   { type: 'join', from }          to the others when someone connects
//   { type: 'leave', from }         to the others when someone disconnects
// WebSocket Hibernation API (state.acceptWebSocket): idle rooms cost nothing; who a socket is survives hibernation
// (serializeAttachment). A plain class (no cloudflare:workers import) so Node tests can load it.
export const MAX_MESSAGE = 64 * 1024;

export class LiveRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket upgrade', { status: 426 });
    const email = request.headers.get('x-live-email');
    if (!email) return new Response('Forbidden', { status: 403 });
    const who = { email, name: request.headers.get('x-live-name') || null };
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server, [email]);
    server.serializeAttachment(who);
    const peers = this.others(server).map((ws) => this.whoIs(ws)).filter(Boolean);
    server.send(JSON.stringify({ type: 'hello', you: who, peers }));
    this.broadcast(server, { type: 'join', from: who });
    return new Response(null, { status: 101, webSocket: client });
  }

  whoIs(ws) {
    try { return ws.deserializeAttachment() || null; } catch { return null; }
  }

  others(ws) {
    return this.state.getWebSockets().filter((s) => s !== ws);
  }

  broadcast(sender, msg) {
    const text = JSON.stringify(msg);
    for (const s of this.others(sender)) {
      try { s.send(text); } catch { /* a socket closing at the same moment */ }
    }
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > MAX_MESSAGE) return;
    let msg;
    try { msg = JSON.parse(message); } catch { return; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    if (msg.type === 'ping') { ws.send(JSON.stringify({ type: 'pong' })); return; }
    this.broadcast(ws, { ...msg, from: this.whoIs(ws) });
  }

  async webSocketClose(ws, code, reason) {
    this.broadcast(ws, { type: 'leave', from: this.whoIs(ws) });
    // Only 1000 and 3000–4999 may be sent back (1005/1006 are reserved).
    try { ws.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000, String(reason || '').slice(0, 120)); } catch { /* already closed */ }
  }

  async webSocketError(ws) {
    this.broadcast(ws, { type: 'leave', from: this.whoIs(ws) });
  }
}
