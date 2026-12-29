function asWebSocketUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('http://')) return `ws://${raw.slice(7)}`;
  if (raw.startsWith('https://')) return `wss://${raw.slice(8)}`;
  if (raw.startsWith('ws://') || raw.startsWith('wss://')) return raw;
  return `ws://${raw}`;
}

export class MatchClient {
  constructor({ url, name, onEvent }) {
    this.url = asWebSocketUrl(url); this.name = name || 'RAVEN-07'; this.onEvent = onEvent; this.socket = null; this.lastStateAt = 0; this.id = null; this.roomId = null;
  }
  connect() {
    if (!this.url || !('WebSocket' in window)) { this.onEvent({ type: 'offline', reason: 'WebSocket unavailable' }); return; }
    this.onEvent({ type: 'connecting', url: this.url });
    try { this.socket = new WebSocket(this.url); } catch (error) { this.onEvent({ type: 'offline', reason: error.message }); return; }
    this.socket.addEventListener('open', () => { this.onEvent({ type: 'connected' }); this.send({ type: 'join', name: this.name }); });
    this.socket.addEventListener('message', (event) => { try { this.onEvent(JSON.parse(event.data)); } catch { /* ignore malformed frames */ } });
    this.socket.addEventListener('error', () => this.onEvent({ type: 'offline', reason: 'connection error' }));
    this.socket.addEventListener('close', () => this.onEvent({ type: 'offline', reason: 'connection closed' }));
  }
  send(message) { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message)); }
  sendState(state, now = performance.now()) { if (now - this.lastStateAt < 55) return; this.lastStateAt = now; this.send({ type: 'state', state }); }
  sendFire(shot) { this.send({ type: 'fire', shot }); }
  sendHit(hit) { this.send({ type: 'hit', hit }); }
  close() { this.socket?.close(); }
}

export { asWebSocketUrl };
