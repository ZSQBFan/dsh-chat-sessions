import test from 'node:test';
import assert from 'node:assert/strict';
import { readRegistry } from '../lifecycle/host-adapter.js';

test('readRegistry resolves a Workspace through its default environment on DSH 0.4', async () => {
  const workspace = {
    id: 'workspace-1',
    defaultEnvironmentId: 'environment-1',
    title: 'Room',
    sessionIds: ['session-1'],
  };
  const registry = {
      list: () => [workspace],
      environments: {
        mainDirectory(id) {
          assert.equal(id, 'environment-1');
          return '/tmp/workspace-1';
        },
      },
  };
  const ctx = { get: (name) => name === 'workspaceRegistry' ? registry : undefined };

  const result = await readRegistry(ctx);

  assert.equal(result.ok, true);
  assert.equal(result.workspaces[0].path, '/tmp/workspace-1');
  assert.deepEqual(result.workspaces[0].sessionIds, ['session-1']);
  assert.equal(result.claimedBy.get('session-1'), 'workspace-1');
});

test('readRegistry retains the legacy Workspace path fallback', async () => {
  const registry = {
      list: () => [{ id: 'workspace-legacy', path: '/tmp/legacy', sessionIds: [] }],
  };
  const result = await readRegistry({ get: (name) => name === 'workspaceRegistry' ? registry : undefined });

  assert.equal(result.workspaces[0].path, '/tmp/legacy');
});
