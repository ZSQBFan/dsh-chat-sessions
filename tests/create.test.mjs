#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { apply } from '../index.js';

async function fixture(options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'chat-sessions-create-'));
  const sessionsRoot = join(root, '.sessions');
  await mkdir(sessionsRoot, { recursive: true });
  const blankCwd = join(sessionsRoot, 'session-blank');
  const runningCwd = join(sessionsRoot, 'session-running');
  const archivedCwd = join(sessionsRoot, 'session-archived');
  const busyCwd = join(sessionsRoot, 'session-busy');
  const subagentCwd = join(sessionsRoot, 'session-subagent');
  const foreignCwd = join(root, 'foreign');
  await Promise.all([blankCwd, runningCwd, archivedCwd, busyCwd, subagentCwd, foreignCwd].map((path) => mkdir(path, { recursive: true })));

  const snapshots = [
    { header: { id: 'blank', cwd: blankCwd, createdAt: 6 }, sizeBytes: 0 },
    { header: { id: 'running', cwd: runningCwd, createdAt: 5 }, sizeBytes: 0 },
    { header: { id: 'archived', cwd: archivedCwd, createdAt: 4 }, sizeBytes: 0 },
    { header: { id: 'busy', cwd: busyCwd, createdAt: 3 }, sizeBytes: 0 },
    { header: { id: 'subagent', cwd: subagentCwd, origin: 'subagent', createdAt: 2 }, sizeBytes: 0 },
    { header: { id: 'foreign', cwd: foreignCwd, createdAt: 1 }, sizeBytes: 0 },
  ];
  const summaries = [
    { sessionId: 'blank', cwd: blankCwd, blank: true, running: false, agentAvailable: false },
    { sessionId: 'running', cwd: runningCwd, blank: true, running: true, agentAvailable: true },
    { sessionId: 'archived', cwd: archivedCwd, blank: true, running: false, agentAvailable: false },
    { sessionId: 'busy', cwd: busyCwd, blank: true, running: false, busy: true, agentAvailable: true },
    { sessionId: 'subagent', cwd: subagentCwd, blank: true, running: false, origin: 'subagent', agentAvailable: false },
    { sessionId: 'foreign', cwd: foreignCwd, blank: true, running: false, agentAvailable: false },
  ];
  const workspaces = [
    { id: 'workspace-blank', path: blankCwd, sessionIds: ['blank'] },
    { id: 'workspace-running', path: runningCwd, sessionIds: ['running'] },
    { id: 'workspace-archived', path: archivedCwd, sessionIds: ['archived'] },
  ];
  const calls = [];
  const live = new Map();
  let createRelease;
  // 确定性信号：第一个 create 真正进入时立即兑现，避免测试靠「轮询 N 个事件循环回合」猜时机。
  let resolveCreateStarted;
  const createStarted = new Promise((resolve) => { resolveCreateStarted = resolve; });
  const registry = {
    archivedSessionIds: ['archived'],
    list: () => workspaces,
    async create(path, title) {
      const workspace = { id: `workspace-${workspaces.length + 1}`, path, title, sessionIds: [] };
      workspaces.push(workspace);
      return workspace;
    },
    async delete() { return true; },
  };
  const sessionController = {
    async list() { return { items: summaries }; },
    async create(request) {
      calls.push(request);
      resolveCreateStarted();
      if (request.sessionId === 'blank' && options.delayReuse === true) {
        await new Promise((resolve) => { createRelease = resolve; });
      }
      const id = request.sessionId ?? `created-${calls.length}`;
      live.set(id, { append() {} });
      if (!snapshots.some((entry) => entry.header.id === id)) {
        const cwd = request.cwd ?? workspaces.find((w) => w.id === request.workspaceId)?.path;
        snapshots.push({ header: { id, cwd, createdAt: 5 }, sizeBytes: 0 });
        summaries.push({ sessionId: id, cwd, blank: true, running: false });
        const workspace = workspaces.find((w) => w.id === request.workspaceId);
        if (workspace) workspace.sessionIds.push(id);
      }
      return { sessionId: id };
    },
  };
  const persistence = {
    async list() { return snapshots; },
    async flush() {},
    async stat(id) { return snapshots.find((entry) => entry.header.id === id); },
  };
  let route;
  const cleanups = [];
  const ctx = {
    webServer: { register(value) { route = value; return () => {}; } },
    connection: Object.hasOwn(options, 'connection') ? options.connection : { requestRejection: () => undefined },
    sessionController,
    sessionPersistence: persistence,
    sessions: { get: (id) => live.get(id) },
    workspaceRegistry: registry,
    logger: { info() {}, warn() {} },
    effect(run, label) {
      // Skip the background sweep in this route fixture; install the HTTP effect only.
      if (label) return () => {};
      const cleanup = run();
      cleanups.push(cleanup);
      return cleanup;
    },
  };
  apply(ctx, { root, seedFirstTurn: options.seedFirstTurn === true });
  assert.equal(typeof route.handler, 'function');

  async function request(body, { pathname = '/create', method = 'POST', peer, remoteAddress = '127.0.0.1' } = {}) {
    const req = {
      method,
      url: `/chat-sessions${pathname}`,
      socket: { remoteAddress },
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); },
    };
    return new Promise((resolve, reject) => {
      const res = {
        writeHead(status) { this.status = status; },
        end(text) { resolve({ status: this.status, body: JSON.parse(text) }); },
      };
      Promise.resolve(route.handler(req, res, peer)).catch(reject);
    });
  }

  return {
    auth: route.auth,
    root,
    calls,
    live,
    summaries,
    workspaces,
    releaseReuse() { createRelease?.(); },
    createStarted,
    request,
    close: async () => { for (const cleanup of cleanups.reverse()) cleanup?.(); await rm(root, { recursive: true, force: true }); },
  };
}

test('legacy host admission protects reads and writes before dispatch', async (t) => {
  const connection = {
    rejection: 401,
    requestRejection(req) {
      assert.match(req.url, /^\/chat-sessions\//);
      return this.rejection;
    },
  };
  const f = await fixture({ connection });
  t.after(f.close);
  const readConfig = () => f.request(undefined, { pathname: '/config', method: 'GET' });

  assert.equal(f.auth, 'required');
  assert.equal((await readConfig()).status, 401);
  assert.equal((await f.request({})).status, 401);
  assert.equal(f.calls.length, 0);

  connection.rejection = 403;
  assert.equal((await readConfig()).status, 403);
  assert.equal((await f.request({})).status, 403);
  assert.equal(f.calls.length, 0);

  connection.rejection = undefined;
  assert.equal((await readConfig()).body.root, f.root);
  assert.equal((await f.request({})).status, 200);
  assert.equal(f.calls.length, 1);
});

test('an admitted host peer is sufficient for local requests', async (t) => {
  const f = await fixture({ connection: undefined });
  t.after(f.close);
  const peer = {};

  assert.equal((await f.request({})).status, 503);
  assert.equal((await f.request({}, { peer, remoteAddress: '192.0.2.10' })).status, 403);
  assert.equal(f.calls.length, 0);
  assert.equal((await f.request({}, { peer })).status, 200);
});

test('hosts exposing only admit must return a peer before dispatch', async (t) => {
  let admission = { rejection: 401 };
  const f = await fixture({ connection: { admit: () => admission } });
  t.after(f.close);

  assert.equal((await f.request({})).status, 401);
  admission = {};
  assert.equal((await f.request({})).status, 503);
  assert.equal(f.calls.length, 0);
  admission = { peer: {} };
  assert.equal((await f.request({})).status, 200);
});

test('default create remains force-create; opt-in reuses the native blank standalone session', async () => {
  const f = await fixture();
  try {
    const fresh = await f.request({});
    assert.equal(fresh.status, 200);
    assert.notEqual(fresh.body.sessionId, 'blank');
    assert.equal(f.calls.length, 1);

    f.calls.length = 0;
    const reused = await f.request({ reuseBlank: true });
    assert.equal(reused.status, 200);
    assert.equal(reused.body.sessionId, 'blank');
    assert.equal(reused.body.reused, true);
    assert.deepEqual(f.calls, [{ sessionId: 'blank', workspaceId: 'workspace-blank' }]);
  } finally {
    await f.close();
  }
});

test('reuse filters exact native blank, running, archived, foreign-root, and subagent rows', async () => {
  const f = await fixture();
  try {
    f.summaries.splice(f.summaries.findIndex((summary) => summary.sessionId === 'blank'), 1);
    const result = await f.request({ reuseBlank: true });
    assert.equal(result.body.reused, undefined);
    assert.match(result.body.sessionId, /^session-/u);
    assert.equal(f.calls.some((request) => request.sessionId === 'running'), false);
    assert.equal(f.calls.some((request) => request.sessionId === 'archived'), false);
    assert.equal(f.calls.some((request) => request.sessionId === 'busy'), false);
    assert.equal(f.calls.some((request) => request.sessionId === 'subagent'), false);
    assert.equal(f.calls.some((request) => request.sessionId === 'foreign'), false);
  } finally {
    await f.close();
  }
});

test('concurrent opt-in requests share one reuse flight', async () => {
  const f = await fixture({ delayReuse: true });
  try {
    const first = f.request({ reuseBlank: true });
    const second = f.request({ reuseBlank: true });
    // 等真实的 create 进入，而不是固定 N 个事件循环回合（后者在慢机器上会在文件系统
    // realpath 返回前就耗尽预算，导致 0 !== 1 的假失败）。
    await Promise.race([
      f.createStarted,
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('首个 create 调用未在 5s 内进入')), 5_000).unref();
      }),
    ]);
    assert.equal(f.calls.length, 1, '首个 create 进入时，第二个并发请求不得再发起 create');
    f.releaseReuse();
    const [left, right] = await Promise.all([first, second]);
    assert.equal(left.body.sessionId, 'blank');
    assert.equal(right.body.sessionId, 'blank');
    assert.equal(f.calls.length, 1);
  } finally {
    await f.close();
  }
});

test('seedFirstTurn only affects newly created sessions, never a reused blank', async () => {
  const f = await fixture({ seedFirstTurn: true });
  try {
    const fresh = await f.request({});
    assert.equal(fresh.body.seeded, true);
    const blank = f.live.get(fresh.body.sessionId);
    assert.ok(blank);
    const reused = await f.request({ reuseBlank: true });
    assert.equal(reused.body.sessionId, 'blank');
    assert.equal(reused.body.seeded, false);
  } finally {
    await f.close();
  }
});

test('first creation is reused by later clicks until its blank is consumed', async () => {
  const f = await fixture();
  try {
    f.summaries.find((row) => row.sessionId === 'blank').blank = false;
    const first = await f.request({ reuseBlank: true });
    const workspaceCount = f.workspaces.length;
    for (let i = 0; i < 3; i++) {
      const repeated = await f.request({ reuseBlank: true });
      assert.equal(repeated.body.sessionId, first.body.sessionId);
      assert.equal(repeated.body.cwd, first.body.cwd);
      assert.equal(repeated.body.workspaceId, first.body.workspaceId);
    }
    assert.equal(f.workspaces.length, workspaceCount);
    f.summaries.find((row) => row.sessionId === first.body.sessionId).blank = false;
    const next = await f.request({ reuseBlank: true });
    assert.notEqual(next.body.sessionId, first.body.sessionId);
    assert.equal(f.workspaces.length, workspaceCount + 1);
  } finally { await f.close(); }
});

test('concurrent first clicks create one directory and receipt workspace', async () => {
  const f = await fixture();
  try {
    f.summaries.find((row) => row.sessionId === 'blank').blank = false;
    const count = f.workspaces.length;
    const results = await Promise.all(Array.from({ length: 5 }, () => f.request({ reuseBlank: true })));
    assert.equal(new Set(results.map((result) => result.body.sessionId)).size, 1);
    assert.equal(f.workspaces.length, count + 1);
    assert.equal(f.calls.length, 1);
  } finally { await f.close(); }
});

test('workspace-mode new chat skips an orphan blank whose workspace was removed', async () => {
  const f = await fixture();
  try {
    f.workspaces.splice(0, 1);
    const result = await f.request({ reuseBlank: true });
    assert.notEqual(result.body.sessionId, 'blank');
    assert.ok(result.body.workspaceId);
  } finally { await f.close(); }
});

test('non-boolean reuse flags preserve explicit force-create behavior', async () => {
  const f = await fixture();
  try {
    for (const reuseBlank of [false, 'true', 1]) {
      const result = await f.request({ reuseBlank });
      assert.notEqual(result.body.sessionId, 'blank');
    }
    assert.equal(f.calls.length, 3);
  } finally { await f.close(); }
});
