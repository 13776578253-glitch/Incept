import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentState, scopeKey } from '../dist/library.mjs';
import { fixtures } from './helpers.mjs';

test('PARENT_MISMATCH isolates failed batch without rewriting later pending batches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-outbox-lockup-'));
  const agentState = new AgentState(join(dir, 'state'));
  try {
    const scope = { deviceId: 'dev-1', source: 'antigravity', sessionId: 'ag-s1', originId: 'ag-o1' };
    const event1 = {
      eventId: fixtures.hash('e1'),
      source: 'antigravity',
      sessionId: 'ag-s1',
      timestampMs: 1000,
      modelName: 'm',
      projectKey: 'p',
      projectName: 'P',
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      reasoningTokens: 0,
    };
    const cand1 = fixtures.fromEvents([event1], scope, undefined, 'batch-1');
    agentState.enqueue({ ...cand1, proofs: [] }, 'sig-1');

    const event2 = { ...event1, eventId: fixtures.hash('e2'), timestampMs: 2000 };
    const cand2 = fixtures.fromEvents([event1, event2], scope, cand1.header, 'batch-2');
    agentState.enqueue({ ...cand2, proofs: [] }, 'sig-2');

    let pending = agentState.pending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].batch, 'batch-1');

    agentState.markLineageRecovery('batch-1', 'PARENT_MISMATCH');

    const row1 = agentState.db.prepare('SELECT state, error FROM outbox WHERE batch=?').get('batch-1');
    assert.equal(row1.state, 'lineage');
    assert.equal(row1.error, 'PARENT_MISMATCH');

    const row2 = agentState.db.prepare('SELECT state, error FROM outbox WHERE batch=?').get('batch-2');
    assert.equal(row2.state, 'pending');
    assert.equal(row2.error, null);

    pending = agentState.pending();
    assert.equal(pending.length, 0);
    assert.equal(agentState.blocked(scopeKey('antigravity', 'ag-s1')), true);
  } finally {
    agentState.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
