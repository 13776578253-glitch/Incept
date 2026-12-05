import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scanWorkspaceBoundaries, workspaceOwner } from './check-workspace-boundaries.mjs';

function writeFixture(root, rel, content) {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  return rel;
}

test('workspaceOwner identifies apps/*, apps/sync/*, and packages/* owners and leaves root scripts unowned', () => {
  assert.equal(workspaceOwner('packages/dashboard/src/usage/read.ts'), 'packages/dashboard');
  assert.equal(workspaceOwner('apps/web/src/app/page.tsx'), 'apps/web');
  assert.equal(workspaceOwner('apps/sync/agent/src/state.ts'), 'apps/sync/agent');
  assert.equal(workspaceOwner('apps/sync/gateway/src/gateway.ts'), 'apps/sync/gateway');
  assert.equal(workspaceOwner('scripts/ops/sync-config.mjs'), null);
});

test('scanWorkspaceBoundaries allows intra-package and public package exports while rejecting cross-workspace penetrations', () => {
  const root = mkdtempSync(join(tmpdir(), 'incept-boundaries-'));
  try {
    const files = [
      // Legal: same-package relative + public @incept/* export + apps/web -> root scripts helper
      writeFixture(root, 'packages/dashboard/src/usage/ok.ts', [
        "import { foo } from './helper';",
        "import { bar } from '@incept/db';",
        "export { foo, bar };",
      ].join('\n')),
      writeFixture(root, 'apps/web/src/server/ok.ts', [
        "import { something } from '@incept/dashboard/usage';",
        "import { helper } from '../../../../scripts/helper.mjs';",
        'export { something, helper };',
      ].join('\n')),
      // Illegal 1: packages/* sibling penetration (does not include literal "packages/" in specifier!)
      writeFixture(root, 'packages/music/src/bad-sibling.ts', [
        "import { secret } from '../../dashboard/src/usage/read';",
        'export { secret };',
      ].join('\n')),
      // Illegal 2: apps/* sibling penetration
      writeFixture(root, 'apps/web/src/bad-app-sibling.ts', [
        "const x = require('../../sync/agent/src/state');",
        'export { x };',
      ].join('\n')),
      // Illegal 3: apps/* -> packages/* penetration (multi-line import)
      writeFixture(root, 'apps/web/src/bad-pkg.ts', [
        'import {',
        '  projection,',
        "} from '../../../packages/dashboard/src/usage/read';",
        'export { projection };',
      ].join('\n')),
      // Illegal 4: top-level script reaching into packages/* via relative path
      writeFixture(root, 'scripts/bad-script.mjs', [
        "const mod = await import('../packages/dashboard/src/sync/ledger.ts');",
        'export { mod };',
      ].join('\n')),
      // Illegal 5: online dashboard runtime importing offline maintenance/
      writeFixture(root, 'packages/dashboard/src/adapters/runtime/bad-maint.ts', [
        "import { runPricingDiscovery } from '../../maintenance/pricing-discovery';",
        'export { runPricingDiscovery };',
      ].join('\n')),
      // Legal: offline maintenance importing offline maintenance, and tests importing maintenance
      writeFixture(root, 'packages/dashboard/src/maintenance/ok-maint.ts', [
        "import { x } from './other';",
        'export { x };',
      ].join('\n')),
      writeFixture(root, 'packages/dashboard/src/__tests__/ok-maint.test.ts', [
        "import { runPricingDiscovery } from '../maintenance/pricing-discovery';",
        'export { runPricingDiscovery };',
      ].join('\n')),
    ];

    const violations = scanWorkspaceBoundaries(files, root);
    assert.equal(violations.length, 5, `Unexpected violations:\n${violations.join('\n')}`);
    assert.ok(violations.some(v => v.includes('packages/music/src/bad-sibling.ts:1') && v.includes('packages/music -> packages/dashboard')));
    assert.ok(violations.some(v => v.includes('apps/web/src/bad-app-sibling.ts:1') && v.includes('apps/web -> apps/sync/agent')));
    assert.ok(violations.some(v => v.includes('apps/web/src/bad-pkg.ts:1') && v.includes('apps/web -> packages/dashboard')));
    assert.ok(violations.some(v => v.includes('scripts/bad-script.mjs:1') && v.includes('root -> packages/dashboard')));
    assert.ok(violations.some(v => v.includes('packages/dashboard/src/adapters/runtime/bad-maint.ts:1') && v.includes('offline maintenance')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
