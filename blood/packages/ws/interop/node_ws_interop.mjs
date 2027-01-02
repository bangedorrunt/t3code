#!/usr/bin/env node
// Node 26 interop + benchmark harness for the Blood WebSocket server session layer.
//
// Usage (from anywhere; needs the Blood 0.0.30 toolchain on PATH or BLOOD_BIN):
//   node blood/packages/ws/interop/node_ws_interop.mjs
//
// The script spawns `blood run ws.main` on an ephemeral loopback port (default limits), drives
// it with Node's built-in WebSocket client and raw TCP sockets, runs a 10,000-request echo
// benchmark, then spawns a second short-heartbeat server to check t3code `{"_tag":"Pong"}` text
// heartbeats. Exits non-zero if any check fails.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const bloodRoot = path.resolve(import.meta.dirname, '../../..');
const WS_OPCODE = { CONT: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 };

function bloodBinary() {
  if (process.env.BLOOD_BIN) return process.env.BLOOD_BIN;
  const pinned = path.join(os.homedir(), '.blood/toolchains/v0.0.30/blood');
  if (fs.existsSync(pinned)) return pinned;
  return 'blood';
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function startServer(port, extraEnv = {}) {
  const child = spawn(bloodBinary(), ['run', 'ws.main'], {
    cwd: bloodRoot,
    env: { ...process.env, PORT: String(port), ...extraEnv },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let exited = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      resolve({ code, signal });
    });
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`server did not print its listening banner within 180s:\n${output}`));
    }, 180_000);
    const onData = (chunk) => {
      output += chunk.toString('utf8');
      const match = output.match(/ws server listening on ws:\/\/127\.0\.0\.1:(\d+)\/ws\?orchestrationProtocol=2/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`server exited before listening (code=${code}, signal=${signal}):\n${output}`));
    });
  });
  async function stop() {
    if (!exited) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch {} }
      const timer = setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
      }, 2000);
      await exitPromise;
      clearTimeout(timer);
    }
  }
  return { child, ready, stop, output: () => output };
}

// ── Raw TCP WebSocket helpers (crafted frames / HTTP) ─────────────────────────────────────────

function encodeFrame({ fin = true, opcode = WS_OPCODE.TEXT, payload = Buffer.alloc(0), masked = true }) {
  const p = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const b0 = (fin ? 0x80 : 0) | (opcode & 0x0f);
  const maskBit = masked ? 0x80 : 0;
  let header;
  if (p.length < 126) {
    header = Buffer.from([b0, maskBit | p.length]);
  } else if (p.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = b0;
    header[1] = maskBit | 126;
    header.writeUInt16BE(p.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = b0;
    header[1] = maskBit | 127;
    header.writeBigUInt64BE(BigInt(p.length), 2);
  }
  if (!masked) return Buffer.concat([header, p]);
  const mask = crypto.randomBytes(4);
  const body = Buffer.alloc(p.length);
  for (let i = 0; i < p.length; i++) body[i] = p[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, body]);
}

function tryDecodeFrame(buf) {
  if (buf.length < 2) return null;
  const b0 = buf[0];
  const b1 = buf[1];
  const fin = (b0 & 0x80) !== 0;
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let len = b1 & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    off = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    off = 10;
  }
  if (masked) {
    if (buf.length < off + 4) return null;
    off += 4;
  }
  if (buf.length < off + len) return null;
  return { frame: { fin, opcode, masked, payload: buf.subarray(off, off + len) }, consumed: off + len };
}

class RawClient {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.closed = false;
    this.waiters = [];
    socket.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.pump(); });
    socket.on('close', () => { this.closed = true; this.pump(); });
    socket.on('error', () => { this.closed = true; this.pump(); });
  }
  static connect(port) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.once('connect', () => resolve(new RawClient(socket)));
      socket.once('error', reject);
    });
  }
  pump() {
    for (const waiter of [...this.waiters]) {
      let result = null;
      try { result = waiter.check(); } catch (err) { waiter.reject(err); this.waiters.splice(this.waiters.indexOf(waiter), 1); continue; }
      if (result !== null) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(result);
      } else if (this.closed) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`raw socket closed while waiting for ${waiter.label}`));
      }
    }
  }
  waitFor(check, timeoutMs, label) {
    return new Promise((resolve, reject) => {
      const waiter = { check, resolve, reject, label, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`timed out after ${timeoutMs}ms waiting for ${label}`));
      }, timeoutMs);
      this.waiters.push(waiter);
      this.pump();
    });
  }
  write(buf) { this.socket.write(buf); }
  readHead(timeoutMs = 2000) {
    return this.waitFor(() => {
      const i = this.buf.indexOf('\r\n\r\n');
      if (i < 0) return null;
      const head = this.buf.subarray(0, i + 4).toString('latin1');
      this.buf = this.buf.subarray(i + 4);
      return head;
    }, timeoutMs, 'HTTP response head');
  }
  readFrame(timeoutMs = 2000) {
    return this.waitFor(() => {
      const decoded = tryDecodeFrame(this.buf);
      if (!decoded) return null;
      this.buf = this.buf.subarray(decoded.consumed);
      return decoded.frame;
    }, timeoutMs, 'WebSocket frame');
  }
  destroy() { this.socket.destroy(); }
}

async function rawHttp(port, request) {
  const socket = net.connect({ host: '127.0.0.1', port });
  await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject); });
  socket.write(request);
  const chunks = [];
  await new Promise((resolve) => {
    const timer = setTimeout(() => { socket.destroy(); resolve(); }, 2000);
    socket.on('data', (d) => chunks.push(d));
    socket.on('close', () => { clearTimeout(timer); resolve(); });
    socket.on('error', () => { clearTimeout(timer); resolve(); });
  });
  return Buffer.concat(chunks).toString('utf8');
}

async function rawHandshake(port, pathAndQuery = '/ws?orchestrationProtocol=2', version = '13') {
  const c = await RawClient.connect(port);
  c.write(
    `GET ${pathAndQuery} HTTP/1.1\r\n` +
    `Host: 127.0.0.1:${port}\r\n` +
    `Connection: Upgrade\r\n` +
    `Upgrade: websocket\r\n` +
    `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
    `Sec-WebSocket-Version: ${version}\r\n\r\n`,
  );
  const head = await c.readHead(2000);
  return { c, head };
}

function closeCode(frame) {
  assert.equal(frame.opcode, WS_OPCODE.CLOSE, `expected CLOSE frame, got opcode ${frame.opcode}`);
  assert.ok(frame.payload.length >= 2, 'CLOSE frame must carry a status code');
  return frame.payload.readUInt16BE(0);
}

// ── Node WebSocket client wrapper ─────────────────────────────────────────────────────────────

class WsClient {
  constructor(url) {
    this.url = url;
    this.ws = new WebSocket(url);
    this.queue = [];
    this.waiters = [];
    this.closed = null;
    this.error = null;
    this.opened = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`WebSocket open timeout: ${url}`)), 5000);
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.ws.addEventListener('error', (ev) => { clearTimeout(timer); reject(new Error(`WebSocket error before open: ${ev.message ?? 'error'}`)); }, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8');
      this.queue.push(text);
      this.pump();
    });
    this.ws.addEventListener('close', (ev) => {
      this.closed = { code: ev.code, reason: ev.reason };
      this.pump();
    });
    this.ws.addEventListener('error', () => { this.error = true; });
  }
  pump() {
    while (this.queue.length > 0 && this.waiters.length > 0) {
      const waiter = this.waiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve(this.queue.shift());
    }
    if (this.queue.length === 0 && this.closed) {
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`WebSocket closed (code=${this.closed.code}) while waiting for a message`));
      }
    }
  }
  nextMessage(timeoutMs = 5000) {
    if (this.queue.length > 0) return Promise.resolve(this.queue.shift());
    if (this.closed) return Promise.reject(new Error(`WebSocket already closed (code=${this.closed.code})`));
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`timed out after ${timeoutMs}ms waiting for WebSocket message`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }
  async nextRpc(predicate = () => true, label = 'RPC frame', timeoutMs = 5000) {
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
      const text = await this.nextMessage(remaining);
      let value;
      try { value = JSON.parse(text); } catch { throw new Error(`non-JSON frame while waiting for ${label}: ${text}`); }
      if (value && value._tag === 'Pong') continue;
      if (predicate(value)) return { text, value };
      throw new Error(`unexpected frame while waiting for ${label}: ${text}`);
    }
  }
  send(text) { this.ws.send(text); }
  sendBinary(bytes) { this.ws.send(bytes); }
  async waitClose(timeoutMs = 3000) {
    if (this.closed) return this.closed;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for WebSocket close (${this.url})`)), timeoutMs);
      const check = () => {
        if (this.closed) { clearTimeout(timer); resolve(this.closed); }
      };
      this.ws.addEventListener('close', check, { once: true });
      check();
    });
  }
  async closeNormal() {
    if (!this.closed) {
      try { this.ws.close(1000, 'bye'); } catch {}
      try { await this.waitClose(2000); } catch { try { this.ws.close(); } catch {} }
    }
  }
}

function requestFrame(id, tag, payload = {}) {
  return JSON.stringify({ _tag: 'Request', id, tag, payload });
}

function dieDefect(value) {
  assert.equal(value._tag, 'Exit', `expected Exit, got ${JSON.stringify(value)}`);
  assert.equal(value.exit?._tag, 'Failure', `expected Failure exit, got ${JSON.stringify(value)}`);
  assert.equal(value.exit.cause?.length, 1, `expected single cause, got ${JSON.stringify(value)}`);
  assert.equal(value.exit.cause[0]._tag, 'Die', `expected Die cause, got ${JSON.stringify(value)}`);
  return value.exit.cause[0].defect;
}

function successValue(value) {
  assert.equal(value._tag, 'Exit', `expected Exit, got ${JSON.stringify(value)}`);
  assert.equal(value.exit?._tag, 'Success', `expected Success exit, got ${JSON.stringify(value)}`);
  return value.exit.value;
}

function chunkValues(value) {
  assert.equal(value._tag, 'Chunk', `expected Chunk, got ${JSON.stringify(value)}`);
  assert.ok(Array.isArray(value.values) && value.values.length >= 1, `expected non-empty Chunk values, got ${JSON.stringify(value)}`);
  return value.values;
}

async function callUnary(client, id, tag, payload = {}) {
  client.send(requestFrame(id, tag, payload));
  const { value } = await client.nextRpc((v) => v.requestId === id && v._tag === 'Exit', `${tag}#${id}`);
  return value;
}

async function callChunk(client, id, label = `chunk#${id}`) {
  return client.nextRpc((v) => v.requestId === id && v._tag === 'Chunk', label);
}

// ── Suites ────────────────────────────────────────────────────────────────────────────────────

const results = [];
async function suite(name, fn) {
  const started = performance.now();
  try {
    await fn();
    const ms = performance.now() - started;
    results.push({ name, ok: true, ms });
    console.log(`PASS ${name} (${ms.toFixed(0)} ms)`);
  } catch (err) {
    const ms = performance.now() - started;
    results.push({ name, ok: false, ms, err });
    console.log(`FAIL ${name} (${ms.toFixed(0)} ms): ${err?.stack ?? err}`);
  }
}

async function main() {
  console.log(`node ${process.version}; blood root ${bloodRoot}`);
  const port = await freePort();
  const base = `ws://127.0.0.1:${port}/ws?orchestrationProtocol=2`;
  const server = startServer(port);
  let serverReady = false;
  try {
    const boundPort = await server.ready;
    serverReady = true;
    console.log(`server listening on 127.0.0.1:${boundPort}`);

    await suite('raw HTTP: health, protocol 426 gate, upgrade handshake errors and 101 accept', async () => {
      const health = await rawHttp(port, 'GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
      assert.match(health, /^HTTP\/1\.1 200 /);
      const body = JSON.parse(health.slice(health.indexOf('\r\n\r\n') + 4));
      assert.equal(body.ok, true);
      assert.equal(body.service, 'ws');
      assert.equal(body.knownMethods, 281);
      assert.equal(body.implementedMethods.length, 8);

      const badProto = await rawHttp(port, 'GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
      assert.match(badProto, /^HTTP\/1\.1 426 /);
      const badProtoBody = JSON.parse(badProto.slice(badProto.indexOf('\r\n\r\n') + 4));
      assert.equal(badProtoBody.code, 'orchestration_protocol_incompatible');
      assert.equal(badProtoBody.orchestrationProtocolVersion, 2);
      assert.match(badProtoBody.message, /orchestration protocol 2/);

      const notUpgrade = await rawHttp(port, 'GET /ws?orchestrationProtocol=2 HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
      assert.match(notUpgrade, /^HTTP\/1\.1 400 /);

      const badKey = await rawHttp(port, 'GET /ws?orchestrationProtocol=2 HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nUpgrade: websocket\r\nSec-WebSocket-Key: nope\r\nSec-WebSocket-Version: 13\r\n\r\n');
      assert.match(badKey, /^HTTP\/1\.1 400 /);

      const badVersion = await rawHandshake(port, '/ws?orchestrationProtocol=2', '8');
      try {
        assert.match(badVersion.head, /^HTTP\/1\.1 426 /);
        assert.match(badVersion.head, /Sec-WebSocket-Version: 13/);
        // pkg/http strips hop-by-hop `Upgrade` from handler replies; RFC 6455 requires only
        // Sec-WebSocket-Version on 426, which is present.
      } finally { badVersion.c.destroy(); }

      const ok = await rawHandshake(port);
      try {
        assert.match(ok.head, /^HTTP\/1\.1 101 /);
        assert.match(ok.head, /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/);
        assert.match(ok.head, /Upgrade: websocket/);
      } finally { ok.c.destroy(); }
    });

    await suite('Node WebSocket: protocol mismatch rejected, valid upgrade opens', async () => {
      const bad = new WebSocket(`ws://127.0.0.1:${port}/ws?orchestrationProtocol=1`);
      const outcome = await new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; resolve(v); } };
        bad.addEventListener('open', () => finish({ opened: true }));
        bad.addEventListener('error', () => finish({ opened: false, reason: 'error' }));
        bad.addEventListener('close', (ev) => finish({ opened: false, reason: `close:${ev.code}` }));
        setTimeout(() => finish({ opened: false, reason: 'timeout' }), 2000);
      });
      assert.equal(outcome.opened, false, 'wrong orchestrationProtocol must not upgrade');
      try { bad.close(); } catch {}

      const client = new WsClient(base);
      try {
        await client.opened;
        const probe = successValue(await callUnary(client, 1, 'server.probe', {}));
        assert.equal(typeof probe.serverTime, 'string');
        assert.ok(probe.serverTime.length > 0, 'serverTime must be non-empty');
      } finally { await client.closeNormal(); }
    });

    await suite('Node WebSocket RPC: probe, echo, fail, schemas, unknown/unimplemented, ping, notifications, defects', async () => {
      const client = new WsClient(base);
      try {
        await client.opened;
        const probe = await callUnary(client, 1, 'server.probe', {});
        assert.equal(typeof successValue(probe).serverTime, 'string');

        const echo = successValue(await callUnary(client, 2, 'demo.echo', { message: 'hello' }));
        assert.equal(echo.message, 'hello');

        const fail = await callUnary(client, 'abc', 'demo.fail', { message: 'boom' });
        assert.equal(fail.requestId, 'abc');
        assert.equal(fail.exit._tag, 'Failure');
        assert.equal(fail.exit.cause.length, 1);
        assert.equal(fail.exit.cause[0]._tag, 'Fail');
        assert.equal(fail.exit.cause[0].error._tag, 'DemoFailure');
        assert.equal(fail.exit.cause[0].error.message, 'boom');

        const models = successValue(await callUnary(client, 4, 'server.listTextGeneratorModels', { id: 'demo-provider' }));
        assert.deepEqual(models.models, []);

        const badModels = dieDefect(await callUnary(client, 5, 'server.listTextGeneratorModels', {}));
        assert.match(badModels, /Invalid payload for server\.listTextGeneratorModels/);

        const badEcho = dieDefect(await callUnary(client, 6, 'demo.echo', {}));
        assert.match(badEcho, /demo\.echo requires a string payload\.message/);

        const unknown = dieDefect(await callUnary(client, 7, 'nope.method', {}));
        assert.match(unknown, /Unknown request tag: nope\.method/);

        const unimplemented = dieDefect(await callUnary(client, 8, 'projects.listEntries', {}));
        assert.match(unimplemented, /RPC method not implemented: projects\.listEntries/);

        client.send(JSON.stringify({ _tag: 'Ping' }));
        const pongText = await client.nextMessage(2000);
        assert.equal(pongText, '{"_tag":"Pong"}');

        // isNotification requests are executed but produce no response frame.
        client.send(JSON.stringify({ _tag: 'Request', id: 10, tag: 'demo.echo', payload: { message: 'notify' }, isNotification: true }));
        const afterNotify = successValue(await callUnary(client, 11, 'demo.echo', { message: 'after-notify' }));
        assert.equal(afterNotify.message, 'after-notify');

        // Malformed JSON -> Defect frame; connection stays usable.
        client.send('{bad json');
        const malformed = await client.nextRpc((v) => v._tag === 'Defect', 'malformed-JSON Defect');
        assert.ok(typeof malformed.value.defect === 'string' && malformed.value.defect.length > 0);

        // Invalid request id -> Defect frame.
        client.send('{"_tag":"Request","id":{},"tag":"demo.echo","payload":{"message":"x"}}');
        const invalidId = await client.nextRpc((v) => v._tag === 'Defect', 'invalid-id Defect');
        assert.match(invalidId.value.defect, /Invalid request id/);

        const stillAlive = successValue(await callUnary(client, 12, 'demo.echo', { message: 'still-alive' }));
        assert.equal(stillAlive.message, 'still-alive');
      } finally { await client.closeNormal(); }
    });

    await suite('Node WebSocket subscribeAuthAccess: snapshot, ack flow control, interrupt, ackWindow=2', async () => {
      const c1 = new WsClient(base);
      try {
        await c1.opened;
        c1.send(requestFrame(100, 'subscribeAuthAccess', {}));
        let chunk = (await callChunk(c1, 100, 'auth snapshot')).value;
        let ev = chunkValues(chunk)[0];
        assert.equal(ev.type, 'snapshot');
        assert.equal(ev.version, 1);
        assert.equal(ev.revision, 1);
        assert.deepEqual(ev.payload, { pairingLinks: [], clientSessions: [] });

        c1.send(JSON.stringify({ _tag: 'Ack', requestId: 100 }));
        chunk = (await callChunk(c1, 100, 'auth rev2')).value;
        ev = chunkValues(chunk)[0];
        assert.equal(ev.type, 'clientRemoved');
        assert.equal(ev.revision, 2);
        assert.ok(typeof ev.payload.sessionId === 'string' && ev.payload.sessionId.length > 0);

        c1.send(JSON.stringify({ _tag: 'Ack', requestId: 100 }));
        chunk = (await callChunk(c1, 100, 'auth rev3')).value;
        ev = chunkValues(chunk)[0];
        assert.equal(ev.type, 'clientRemoved');
        assert.equal(ev.revision, 3);

        c1.send(JSON.stringify({ _tag: 'Interrupt', requestId: 100 }));
        const interrupted = await c1.nextRpc((v) => v.requestId === 100 && v._tag === 'Exit', 'auth interrupt exit');
        assert.equal(interrupted.value.exit._tag, 'Success');
        assert.equal(interrupted.value.exit.value, null);
      } finally { await c1.closeNormal(); }

      const c2 = new WsClient(`${base}&ackWindow=2`);
      try {
        await c2.opened;
        c2.send(requestFrame(7, 'subscribeAuthAccess', {}));
        let chunk = (await callChunk(c2, 7, 'ackWindow snapshot')).value;
        let ev = chunkValues(chunk)[0];
        assert.equal(ev.type, 'snapshot');
        assert.equal(ev.revision, 1);

        // ackWindow=2 allows a second chunk to be emitted without an Ack.
        chunk = (await callChunk(c2, 7, 'ackWindow rev2')).value;
        ev = chunkValues(chunk)[0];
        assert.equal(ev.type, 'clientRemoved');
        assert.equal(ev.revision, 2);

        c2.send(JSON.stringify({ _tag: 'Ack', requestId: 7 }));
        chunk = (await callChunk(c2, 7, 'ackWindow rev3')).value;
        ev = chunkValues(chunk)[0];
        assert.equal(ev.type, 'clientRemoved');
        assert.equal(ev.revision, 3);

        c2.send(JSON.stringify({ _tag: 'Interrupt', requestId: 7 }));
        const interrupted = await c2.nextRpc((v) => v.requestId === 7 && v._tag === 'Exit', 'ackWindow interrupt exit');
        assert.equal(interrupted.value.exit._tag, 'Success');
        assert.equal(interrupted.value.exit.value, null);
      } finally { await c2.closeNormal(); }
    });

    await suite('Node WebSocket demo rooms: join, list, broadcast, interrupt cleanup, validation', async () => {
      const a = new WsClient(base);
      const b = new WsClient(base);
      const c = new WsClient(base);
      try {
        await Promise.all([a.opened, b.opened, c.opened]);

        a.send(requestFrame(1, 'demo.subscribeRoom', { room: 'lobby' }));
        let joined = chunkValues((await callChunk(a, 1, 'A joined')).value)[0];
        assert.equal(joined.type, 'joined');
        assert.equal(joined.room, 'lobby');

        b.send(requestFrame(1, 'demo.subscribeRoom', { room: 'lobby' }));
        joined = chunkValues((await callChunk(b, 1, 'B joined')).value)[0];
        assert.equal(joined.type, 'joined');

        const rooms2 = successValue(await callUnary(c, 5, 'demo.rooms', {}));
        assert.deepEqual(rooms2.rooms, [{ name: 'lobby', subscribers: 2 }]);

        a.send(JSON.stringify({ _tag: 'Ack', requestId: 1 }));
        b.send(JSON.stringify({ _tag: 'Ack', requestId: 1 }));

        a.send(requestFrame(2, 'demo.say', { room: 'lobby', message: 'hi', from: 'alice' }));
        const sayReply = await a.nextRpc((v) => v.requestId === 2 && v._tag === 'Exit', 'A say reply');
        assert.equal(successValue(sayReply.value).delivered, 2);
        let msg = chunkValues((await callChunk(a, 1, 'A message')).value)[0];
        assert.equal(msg.type, 'message');
        assert.equal(msg.room, 'lobby');
        assert.equal(msg.from, 'alice');
        assert.equal(msg.message, 'hi');
        assert.equal(msg.seq, 1);

        msg = chunkValues((await callChunk(b, 1, 'B message')).value)[0];
        assert.equal(msg.type, 'message');
        assert.equal(msg.message, 'hi');
        assert.equal(msg.seq, 1);

        b.send(JSON.stringify({ _tag: 'Interrupt', requestId: 1 }));
        const bInterrupt = await b.nextRpc((v) => v.requestId === 1 && v._tag === 'Exit', 'B interrupt exit');
        assert.equal(bInterrupt.value.exit._tag, 'Success');
        assert.equal(bInterrupt.value.exit.value, null);

        a.send(JSON.stringify({ _tag: 'Ack', requestId: 1 }));
        a.send(requestFrame(3, 'demo.say', { room: 'lobby', message: 'second', from: 'bob' }));
        const sayReply2 = await a.nextRpc((v) => v.requestId === 3 && v._tag === 'Exit', 'A second say reply');
        assert.equal(successValue(sayReply2.value).delivered, 1);
        msg = chunkValues((await callChunk(a, 1, 'A second message')).value)[0];
        assert.equal(msg.message, 'second');
        assert.equal(msg.seq, 2);

        const rooms1 = successValue(await callUnary(c, 6, 'demo.rooms', {}));
        assert.deepEqual(rooms1.rooms, [{ name: 'lobby', subscribers: 1 }]);

        const missingRoom = dieDefect(await callUnary(c, 7, 'demo.subscribeRoom', {}));
        assert.match(missingRoom, /demo\.subscribeRoom requires a string payload\.room/);
      } finally {
        await Promise.all([a.closeNormal(), b.closeNormal(), c.closeNormal()]);
      }
    });

    await suite('Node WebSocket binary frame -> Defect text, connection remains usable', async () => {
      const client = new WsClient(base);
      try {
        await client.opened;
        client.sendBinary(new Uint8Array([1, 2, 3]));
        const defect = await client.nextRpc((v) => v._tag === 'Defect', 'binary Defect');
        assert.equal(defect.value.defect, 'Binary frames are not supported; use text JSON RPC messages');
        const echo = successValue(await callUnary(client, 1, 'demo.echo', { message: 'after-binary' }));
        assert.equal(echo.message, 'after-binary');
      } finally { await client.closeNormal(); }
    });

    await suite('raw WebSocket: close echo 1000, unmasked 1002, invalid UTF-8 1007, fragmented request + interleaved ping', async () => {
      // Close handshake echo.
      {
        const { c, head } = await rawHandshake(port);
        try {
          assert.match(head, /^HTTP\/1\.1 101 /);
          const closePayload = Buffer.alloc(2 + 3);
          closePayload.writeUInt16BE(1000, 0);
          closePayload.write('bye', 2);
          c.write(encodeFrame({ opcode: WS_OPCODE.CLOSE, payload: closePayload }));
          const echoed = await c.readFrame(2000);
          assert.equal(closeCode(echoed), 1000);
          assert.equal(echoed.payload.length, 2);
        } finally { c.destroy(); }
      }
      // Unmasked client frame -> protocol error Close 1002.
      {
        const { c } = await rawHandshake(port);
        try {
          c.write(encodeFrame({ opcode: WS_OPCODE.TEXT, payload: Buffer.from(requestFrame(1, 'demo.echo', { message: 'x' })), masked: false }));
          const close = await c.readFrame(2000);
          assert.equal(closeCode(close), 1002);
        } finally { c.destroy(); }
      }
      // Invalid UTF-8 text payload -> Close 1007.
      {
        const { c } = await rawHandshake(port);
        try {
          c.write(encodeFrame({ opcode: WS_OPCODE.TEXT, payload: Buffer.from([0xff, 0xfe]) }));
          const close = await c.readFrame(2000);
          assert.equal(closeCode(close), 1007);
        } finally { c.destroy(); }
      }
      // Fragmented text request with an interleaved Ping control frame -> PONG + echo reply.
      {
        const { c } = await rawHandshake(port);
        try {
          const text = Buffer.from(requestFrame(9, 'demo.echo', { message: 'frag' }));
          const cut = Math.floor(text.length / 2);
          c.write(encodeFrame({ fin: false, opcode: WS_OPCODE.TEXT, payload: text.subarray(0, cut) }));
          c.write(encodeFrame({ fin: true, opcode: WS_OPCODE.PING, payload: Buffer.from('hb') }));
          c.write(encodeFrame({ fin: true, opcode: WS_OPCODE.CONT, payload: text.subarray(cut) }));
          const first = await c.readFrame(2000);
          const second = await c.readFrame(2000);
          const pong = [first, second].find((f) => f.opcode === WS_OPCODE.PONG);
          const reply = [first, second].find((f) => f.opcode === WS_OPCODE.TEXT);
          assert.ok(pong, 'expected a PONG control frame');
          assert.equal(pong.payload.toString('utf8'), 'hb');
          assert.ok(reply, 'expected a TEXT reply frame');
          const replyJson = JSON.parse(reply.payload.toString('utf8'));
          assert.equal(replyJson._tag, 'Exit');
          assert.equal(replyJson.requestId, 9);
          assert.equal(successValue(replyJson).message, 'frag');
        } finally { c.destroy(); }
      }
      // Standalone Ping control frame -> PONG.
      {
        const { c } = await rawHandshake(port);
        try {
          c.write(encodeFrame({ opcode: WS_OPCODE.PING, payload: Buffer.from('abc') }));
          const pong = await c.readFrame(2000);
          assert.equal(pong.opcode, WS_OPCODE.PONG);
          assert.equal(pong.payload.toString('utf8'), 'abc');
        } finally { c.destroy(); }
      }
    });

    await suite('Node WebSocket benchmark: 10,000 demo.echo round trips across 4 clients', async () => {
      const clients = [0, 1, 2, 3].map(() => new WsClient(base));
      try {
        await Promise.all(clients.map((cl) => cl.opened));
        const perClient = 2500;
        const started = performance.now();
        await Promise.all(clients.map(async (cl, ci) => {
          for (let i = 1; i <= perClient; i++) {
            const id = ci * perClient + i;
            const expected = `bench-${ci}-${i}`;
            cl.send(requestFrame(id, 'demo.echo', { message: expected }));
            const { value } = await cl.nextRpc((v) => v.requestId === id && v._tag === 'Exit', `echo#${id}`, 15_000);
            const out = successValue(value);
            assert.equal(out.message, expected);
          }
        }));
        const elapsedMs = performance.now() - started;
        const total = perClient * clients.length;
        const rate = total / (elapsedMs / 1000);
        console.log(`benchmark: ${total} echo round trips (${clients.length} Node WebSocket clients x ${perClient} sequential) in ${elapsedMs.toFixed(1)} ms = ${rate.toFixed(0)} req/s`);
        assert.ok(rate > 100, `unexpectedly low throughput: ${rate.toFixed(1)} req/s`);
      } finally {
        await Promise.all(clients.map((cl) => cl.closeNormal()));
      }
    });
  } finally {
    await server.stop();
  }

  // Second server with a short heartbeat interval to observe t3code Pong text heartbeats.
  const hbPort = await freePort();
  const hbServer = startServer(hbPort, { WS_HEARTBEAT_MS: '120' });
  try {
    await hbServer.ready;
    await suite('Node WebSocket heartbeat: server emits {"_tag":"Pong"} text frames', async () => {
      const client = new WsClient(`ws://127.0.0.1:${hbPort}/ws?orchestrationProtocol=2`);
      try {
        await client.opened;
        const first = await client.nextMessage(2000);
        const second = await client.nextMessage(2000);
        assert.equal(first, '{"_tag":"Pong"}');
        assert.equal(second, '{"_tag":"Pong"}');
      } finally { await client.closeNormal(); }
    });
  } finally {
    await hbServer.stop();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nsummary: ${results.length - failed.length}/${results.length} suites passed`);
  if (failed.length > 0) {
    for (const f of failed) console.log(`  FAILED: ${f.name}: ${f.err?.message ?? f.err}`);
    process.exitCode = 1;
  }
}

await main();
