import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PID_FILE = join(ROOT, 'temp', 'gunfight-server.pid');
const argValue = (flag, fallback) => { const index = process.argv.indexOf(flag); return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback; };
const PORT = Number(process.env.PORT || argValue('--port', 8787));
const HOST = process.env.HOST || argValue('--host', '0.0.0.0');
const rooms = new Map(); const peers = new Map(); let nextPeer = 1; let nextRoom = 1;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const MONSTER_MODEL_URL='https://dreammaker.netease.com/static/3d/6694c23f4fb6f136575b92e7/tripo_retarget_af82f2a5-0b94-4f58-b6ad-3596c5a96b36.glb';

const frame = (text) => { const body = Buffer.from(text); const len = body.length; if (len < 126) return Buffer.concat([Buffer.from([0x81, len]), body]); if (len < 65536) { const head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2); return Buffer.concat([head, body]); } const head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); return Buffer.concat([head, body]); };
const send = (peer, data) => { if (peer.socket.destroyed) return; try { peer.socket.write(frame(JSON.stringify(data))); } catch { /* peer is gone */ } };
const broadcast = (room, data, except = null) => room.peers.forEach((peer) => { if (peer !== except) send(peer, data); });
const leave = (peer) => { if (!peers.has(peer.id)) return; peers.delete(peer.id); if (peer.room) { peer.room.peers.delete(peer); broadcast(peer.room, { type: 'player-left', id: peer.id }); if (!peer.room.peers.size) rooms.delete(peer.room.id); } };

function parseFrames(peer, chunk) {
  peer.buffer = Buffer.concat([peer.buffer, chunk]);
  while (peer.buffer.length >= 2) {
    const first = peer.buffer[0], second = peer.buffer[1], opcode = first & 0x0f, masked = !!(second & 0x80); let length = second & 0x7f, offset = 2;
    if (length === 126) { if (peer.buffer.length < 4) return; length = peer.buffer.readUInt16BE(2); offset = 4; } else if (length === 127) { if (peer.buffer.length < 10) return; length = Number(peer.buffer.readBigUInt64BE(2)); offset = 10; }
    if (masked) offset += 4; const end = offset + length; if (peer.buffer.length < end) return; let payload = peer.buffer.subarray(offset, end); if (masked) { const mask = peer.buffer.subarray(offset - 4, offset); payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]; } peer.buffer = peer.buffer.subarray(end);
    if (opcode === 8) { peer.socket.end(); return; } if (opcode === 9) { peer.socket.write(Buffer.from([0x8a, 0])); continue; } if (opcode !== 1) continue;
    try { onMessage(peer, JSON.parse(payload.toString('utf8'))); } catch { send(peer, { type: 'error', message: 'invalid message' }); }
  }
}

function onMessage(peer, message) {
  if (message.type === 'join' && !peer.room) {
    let room = [...rooms.values()].find((entry) => entry.peers.size < 2); if (!room) { room = { id: `NODE-${String(nextRoom++).padStart(2, '0')}`, peers: new Set() }; rooms.set(room.id, room); }
    peer.room = room; peer.name = String(message.name || `PLAYER-${peer.id}`).slice(0, 16); peer.state = { name: peer.name, position: { x: 0, y: 1, z: 18 }, yaw: 0, pitch: 0, health: 100, alive: true }; room.peers.add(peer);
    send(peer, { type: 'welcome', id: peer.id, roomId: room.id, waiting: room.peers.size < 2 }); if (room.peers.size === 2) { const players = [...room.peers].map((item) => ({ id: item.id, ...item.state })); broadcast(room, { type: 'match', roomId: room.id, players }); } return;
  }
  if (!peer.room) return;
  if (message.type === 'state' && message.state) { peer.state = { ...peer.state, ...message.state, position: { ...peer.state.position, ...(message.state.position || {}) } }; broadcast(peer.room, { type: 'state', id: peer.id, state: peer.state }, peer); }
  if (message.type === 'fire' && message.shot) broadcast(peer.room, { type: 'fire', id: peer.id, shot: message.shot }, peer);
  if (message.type === 'hit' && message.hit) broadcast(peer.room, { type: 'hit', id: peer.id, hit: message.hit }, peer);
}

async function serveStatic(request, response) {
  const requestPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); const relative = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, ''); const filePath = normalize(join(ROOT, relative)); if (!filePath.startsWith(ROOT)) return response.writeHead(403).end();
  try { const info = await stat(filePath); if (!info.isFile()) throw new Error('not file'); response.writeHead(200, { 'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' }); createReadStream(filePath).pipe(response); } catch { response.writeHead(404).end('Not found'); }
}

async function serveMonsterModel(response) {
  try {
    const proxy='https://brainmaker-client.netease.com/api/mcp/dreammaker-asset?url='+encodeURIComponent(MONSTER_MODEL_URL);
    const headers={};
    if(process.env.CODEMAKER_AUTH_TOKEN)headers['X-Access-Token']=process.env.CODEMAKER_AUTH_TOKEN;
    if(process.env.CODEMAKER_AUTH_USER)headers['X-Auth-User']=process.env.CODEMAKER_AUTH_USER;
    const upstream=await fetch(proxy,{headers});
    if(!upstream.ok)throw new Error(`monster upstream ${upstream.status}`);
    response.writeHead(200,{'Content-Type':'model/gltf-binary','Cache-Control':'public, max-age=3600','Access-Control-Allow-Origin':'*'});
    Readable.fromWeb(upstream.body).pipe(response);
  } catch(error) {
    response.writeHead(502,{'Content-Type':'text/plain; charset=utf-8'}).end(`Monster model unavailable: ${error.message}`);
  }
}

const server = createServer((request, response) => { if (request.method !== 'GET') return response.writeHead(405).end(); if(new URL(request.url,'http://localhost').pathname==='/assets/monster-rigged.glb')return serveMonsterModel(response); serveStatic(request, response); });
server.on('upgrade', (request, socket) => {
  const key = request.headers['sec-websocket-key']; if (!key) return socket.destroy(); const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64'); socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const peer = { id: `remote-${nextPeer++}`, socket, room: null, buffer: Buffer.alloc(0), state: null }; peers.set(peer.id, peer); socket.on('data', (chunk) => parseFrames(peer, chunk)); socket.on('close', () => leave(peer)); socket.on('error', () => leave(peer));
});

let shuttingDown = false;
const removePidFile = async () => { try { await unlink(PID_FILE); } catch { /* stale or already removed */ } };
const shutdown = async (signal) => {
  if (shuttingDown) return; shuttingDown = true; console.log(`[GUNFIGHT] ${signal || 'shutdown'} received`);
  peers.forEach((peer) => peer.socket.destroy());
  server.close(async () => { await removePidFile(); process.exit(0); });
  setTimeout(async () => { await removePidFile(); process.exit(0); }, 1000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT')); process.on('SIGTERM', () => shutdown('SIGTERM'));
await mkdir(join(ROOT, 'temp'), { recursive: true }); await writeFile(PID_FILE, `${process.pid}\n`);
server.listen(PORT, HOST, () => console.log(`[GUNFIGHT] server listening on http://${HOST === '0.0.0.0' ? '0.0.0.0' : HOST}:${PORT} (pid ${process.pid})`));
