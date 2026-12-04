import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { hash } from '../adapters/local/imports/identity';
import { billingLedgerVersion } from '../sync/billing-ledger-version';
import { syncDatabaseFileIdentity } from '../sync/database-version';
import { loadBillingRules, type BillingRules } from './pricing';
import { updateManagedBilling, type ManagedBillingInput } from '../sync/managed-billing';

export type PricingApproval = {
  kind: 'owner' | 'policy';
  actor: string;
  evidence: string;
  at: string;
  policy?: { actor: string; providers: string[]; expiresAt: string; maxBackfillDays: number; evidence?: string };
  candidates?: string[];
};

type Release = {
  version: 1;
  id: string;
  parent: string | null;
  digest: string;
  algorithm: string;
  revision: number;
  ledger: string;
  asOf: string;
  approval: PricingApproval;
  impact: PriceImpact;
  rules: BillingRules;
};

type Pointer = { id: string; generation: number };
type PriceImpact = {
  members: number;
  filled: number;
  otherChanges: number;
  identityChanges: number;
  deltaUnits: string;
  changesDigest: string;
};

const isDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const bytesDigest = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const epoch = (p: Pointer) => `${p.generation}-${p.id}`;
const statePath = (root: string, p: Pointer) => join(root, 'cache', `${epoch(p)}.db`);

export const pricingReleaseRoot = (env = process.env) => env.INCEPT_BILLING_PRICING_ROOT || undefined;

function syncDirectory(path: string): void {
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function atomicPricingFile(path: string, content: string | Uint8Array): void {
  const pending = `${path}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(pending, 'wx', 0o600);
    try {
      writeFileSync(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(pending, path);
    syncDirectory(dirname(path));
  } finally {
    rmSync(pending, { force: true });
  }
}

export function readPricingPointer(root: string): Pointer | undefined {
  if (!isAbsolute(root)) throw new Error('INVALID_PRICING_ROOT');
  try {
    const pointer = JSON.parse(readFileSync(join(root, 'active.json'), 'utf8')) as Pointer;
    if (!isDigest(pointer.id) || !Number.isSafeInteger(pointer.generation) || pointer.generation < 1) {
      throw new Error('INVALID_PRICING_POINTER');
    }
    return pointer;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function releaseId(r: Omit<Release, 'id'>): string {
  return hash(['pricing-release/1', r]);
}

export function readPricingRelease(root: string, id: string): Release {
  if (!isDigest(id)) throw new Error('INVALID_PRICING_RELEASE');
  const { id: stored, ...release } = JSON.parse(readFileSync(join(root, 'releases', `${id}.json`), 'utf8')) as Release;
  if (
    release.version !== 1
    || stored !== id
    || releaseId(release) !== id
    || !isDigest(release.algorithm)
    || !isDigest(release.ledger)
    || !Number.isSafeInteger(release.revision)
    || !Number.isFinite(Date.parse(release.asOf))
  ) {
    throw new Error('INVALID_PRICING_RELEASE');
  }
  return { id, ...release };
}

function buildManagedInput(
  source: string,
  state: string,
  release: Pick<Release, 'id' | 'rules' | 'digest' | 'ledger' | 'revision' | 'asOf'>,
  loaded = loadBillingRules(release.rules),
): ManagedBillingInput {
  if (loaded.digest !== release.digest) throw new Error('BILLING_RULES_CHANGED');
  return {
    source,
    state,
    portable: { rules: release.rules, release: release.id, digest: release.digest },
    approvedWindows: [],
    approved: {
      revision: release.revision,
      ledger: release.ledger,
      catalog: loaded.rates.version,
      mappings: loaded.mappingDigest,
      identity: 0,
      asOf: release.asOf,
      run: release.id,
      input: release.digest,
    },
  };
}

export function readPricingRuntime(root: string, source: string) {
  const pointer = readPricingPointer(root);
  if (!pointer) return undefined;
  const release = readPricingRelease(root, pointer.id);
  const loaded = loadBillingRules(release.rules);
  return {
    pointer,
    release,
    rates: loaded.rates,
    input: buildManagedInput(source, statePath(root, pointer), release, loaded),
  };
}

export function runPricingWorker(
  root: string,
  release: Pick<Release, 'algorithm'>,
  input: ManagedBillingInput,
  now: number,
  allowBootstrap: boolean,
): Promise<void> {
  const path = join(root, 'algorithms', `${release.algorithm}.mjs`);
  if (bytesDigest(readFileSync(path)) !== release.algorithm) {
    throw new Error('INVALID_PRICING_ALGORITHM');
  }
  return new Promise<void>((resolveWorker, rejectWorker) => {
    const worker = Reflect.construct(Worker, [
      path,
      {
        workerData: { pricing: true, input, now, allowBootstrap },
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 128 },
      },
    ]) as Worker;
    worker.once('error', rejectWorker);
    worker.once('exit', code => (code === 0 ? resolveWorker() : rejectWorker(new Error('PRICING_WORKER_FAILED'))));
  });
}

export async function withPricingWriter<T>(root: string, operation: () => T | Promise<T>): Promise<T> {
  if (!isAbsolute(root)) throw new Error('INVALID_PRICING_ROOT');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(root, 'writer.lock'));
  try {
    lock.exec('PRAGMA busy_timeout=1000; BEGIN EXCLUSIVE');
    return await operation();
  } finally {
    lock.close();
  }
}

type CostRow = {
  scope: string;
  position: number;
  observation: string;
  event_id: string | null;
  source: string;
  model: string;
  timestamp: number;
  tokens: number;
  recorded: number;
  status: string;
  amount: string;
  rate_version: string | null;
  reason: string | null;
  canonical_model: string | null;
  silent: number;
  cache_write_basis: string | null;
};

const memberIdentity = (row: CostRow) => [
  row.scope,
  row.position,
  row.observation,
  row.event_id,
  row.source,
  row.model,
  row.timestamp,
  row.tokens,
  row.recorded,
];

const memberPricing = (row: CostRow) => [
  row.status,
  row.amount,
  row.rate_version,
  row.reason,
  row.canonical_model,
  row.silent,
  row.cache_write_basis,
];

export function comparePricingMembers(before: string, after: string): PriceImpact {
  const oldDb = new DatabaseSync(before, { readOnly: true });
  const nextDb = new DatabaseSync(after, { readOnly: true });
  try {
    const members = (db: DatabaseSync) =>
      db.prepare(`
        SELECT scope, position, observation, event_id, source, model, timestamp, tokens, recorded,
               status, amount, rate_version, reason, canonical_model, silent, cache_write_basis
        FROM billing_members
        ORDER BY scope, position
      `).iterate() as IterableIterator<CostRow>;

    const left = members(oldDb);
    const right = members(nextDb);
    let delta = BigInt(0);
    const changes = createHash('sha256');
    const result = { members: 0, filled: 0, otherChanges: 0, identityChanges: 0, deltaUnits: '0' };

    for (let a = left.next(), b = right.next(); !a.done || !b.done; a = left.next(), b = right.next()) {
      if (a.done || b.done || JSON.stringify(memberIdentity(a.value)) !== JSON.stringify(memberIdentity(b.value))) {
        result.identityChanges++;
        continue;
      }
      result.members++;
      if (JSON.stringify(memberPricing(a.value)) === JSON.stringify(memberPricing(b.value))) continue;
      changes.update(`${JSON.stringify([a.value.scope, a.value.position, a.value.observation, memberPricing(a.value), memberPricing(b.value)])}\n`);
      delta += BigInt(b.value.amount) - BigInt(a.value.amount);
      if (a.value.status === 'unpriced' && a.value.silent === 0 && b.value.status === 'estimated') {
        result.filled++;
      } else {
        result.otherChanges++;
      }
    }
    return { ...result, deltaUnits: String(delta), changesDigest: changes.digest('hex') };
  } finally {
    nextDb.close();
    oldDb.close();
  }
}

function checkedApproval(approval: PricingApproval): void {
  if (
    (approval.kind !== 'owner' && approval.kind !== 'policy')
    || !approval.actor.trim()
    || !approval.evidence.trim()
    || !Number.isFinite(Date.parse(approval.at))
  ) {
    throw new Error('PRICING_APPROVAL_REQUIRED');
  }
}

async function withLedgerCopy<T>(
  root: string,
  path: string,
  run: (
    paths: { snapshot: string; before: string; after: string },
    ledger: ReturnType<typeof billingLedgerVersion>,
    fileIdentity: string,
  ) => T | Promise<T>,
): Promise<T> {
  const disk = statfsSync(root, { bigint: true });
  const inputBytes = statSync(path, { bigint: true }).size
    + (statSync(`${path}-wal`, { bigint: true, throwIfNoEntry: false })?.size ?? BigInt(0));
  if (disk.bavail * disk.bsize < inputBytes * BigInt(3) + BigInt(64 * 1024 ** 2)) {
    throw new Error('PRICING_DISK_PRESSURE');
  }

  const tmp = mkdtempSync(join(root, 'shadow-'));
  const paths = { snapshot: join(tmp, 'v4.db'), before: join(tmp, 'before.db'), after: join(tmp, 'after.db') };
  const fileIdentity = syncDatabaseFileIdentity(path);
  try {
    const source = new DatabaseSync(path, { readOnly: true });
    try {
      source.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000');
      await backup(source, paths.snapshot);
    } finally {
      source.close();
    }
    const snapshot = new DatabaseSync(paths.snapshot, { readOnly: true });
    let ledger;
    try {
      ledger = billingLedgerVersion(snapshot);
    } finally {
      snapshot.close();
    }
    return await run(paths, ledger, fileIdentity);
  } finally {
    for (const base of Object.values(paths)) {
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        rmSync(base + suffix, { force: true });
      }
    }
    rmdirSync(tmp);
  }
}

type PublishOptions = {
  root: string;
  source: string;
  rules: BillingRules;
  approval: PricingApproval;
  algorithm: Uint8Array;
  now?: number;
  beforeActivate?: () => void;
  onlyFill?: boolean;
  preview?: boolean;
  reviewedDigest?: string;
  rollback?: boolean;
  rollbackAlgorithm?: string;
};

/** Caller must hold the publisher lock across validation and activation. */
export async function publishPricingRules(options: PublishOptions) {
  const { root, source, rules, approval, algorithm, now = Date.now() } = options;
  checkedApproval(approval);
  const current = readPricingPointer(root);
  const previous = current && readPricingRelease(root, current.id);
  const loaded = loadBillingRules(rules);
  const currentAlgorithm = bytesDigest(algorithm);
  const nextAlgorithm = options.rollbackAlgorithm ?? currentAlgorithm;

  if (previous?.digest === loaded.digest && previous.algorithm === nextAlgorithm) {
    return { status: 'unchanged' as const, id: previous.id };
  }
  if (approval.kind === 'policy' && !previous) {
    throw new Error('PRICING_BOOTSTRAP_REQUIRES_OWNER');
  }

  for (const name of ['cache', 'releases', 'algorithms']) {
    mkdirSync(join(root, name), { recursive: true, mode: 0o700 });
  }

  return withLedgerCopy(root, source, async (paths, ledger, fileIdentity) => {
    const meta = {
      version: 1 as const,
      parent: previous?.id ?? null,
      rules,
      digest: loaded.digest,
      ...ledger,
      asOf: new Date(now).toISOString(),
      approval,
      algorithm: nextAlgorithm,
    };
    const candidate = { ...meta, id: 'shadow' };

    const build = async (state: string, release: typeof candidate | Release) => {
      const request = buildManagedInput(paths.snapshot, state, release);
      if (release.algorithm === currentAlgorithm) updateManagedBilling(request, now);
      else await runPricingWorker(root, release, request, now, true);
    };

    await build(paths.after, candidate);
    let impact: PriceImpact = {
      members: 0,
      filled: 0,
      otherChanges: 0,
      identityChanges: 0,
      deltaUnits: '0',
      changesDigest: bytesDigest(new Uint8Array()),
    };
    if (previous) {
      await build(paths.before, { ...previous, ...ledger });
      impact = comparePricingMembers(paths.before, paths.after);
    }
    if (impact.identityChanges) throw new Error('PRICING_CHANGED_MEMBER_IDENTITY');

    const reviewDigest = hash(['pricing-review/1', previous?.id, loaded.digest, nextAlgorithm, ledger, impact]);
    if (options.preview) {
      return { status: 'preview' as const, impact, reviewDigest, revision: ledger.revision };
    }

    const fillsOnly = approval.kind === 'policy' || options.onlyFill;
    if (
      (fillsOnly && (!impact.filled || impact.otherChanges))
      || (!fillsOnly && impact.otherChanges && !options.rollback && options.reviewedDigest !== reviewDigest)
    ) {
      return { status: 'review-required' as const, impact, reviewDigest };
    }

    const release = { ...meta, impact, id: releaseId({ ...meta, impact }) };
    const pointer = { id: release.id, generation: (current?.generation ?? 0) + 1 };
    const artifact = join(root, 'algorithms', `${release.algorithm}.mjs`);
    if (!existsSync(artifact) && nextAlgorithm === currentAlgorithm) atomicPricingFile(artifact, algorithm);
    if (bytesDigest(readFileSync(artifact)) !== release.algorithm) {
      throw new Error('INVALID_PRICING_ALGORITHM');
    }

    options.beforeActivate?.();
    activateState(root, source, fileIdentity, paths.after, pointer, release);
    atomicPricingFile(join(root, 'releases', `${release.id}.json`), JSON.stringify(release));
    atomicPricingFile(join(root, 'active.json'), JSON.stringify(pointer));
    return { status: 'published' as const, ...pointer, impact, revision: release.revision };
  });
}

function activateState(
  root: string,
  source: string,
  fileIdentity: string,
  after: string,
  pointer: Pointer,
  release: Release,
): void {
  const current = new DatabaseSync(source, { readOnly: true });
  try {
    current.exec('PRAGMA query_only=ON; BEGIN');
    const live = billingLedgerVersion(current);
    if (
      live.revision < release.revision
      || (live.revision === release.revision && live.ledger !== release.ledger)
      || syncDatabaseFileIdentity(source) !== fileIdentity
    ) {
      throw new Error('PRICING_SOURCE_CHANGED');
    }
  } finally {
    current.close();
  }

  const state = new DatabaseSync(after);
  const target = buildManagedInput(source, statePath(root, pointer), release);
  try {
    state.exec('BEGIN IMMEDIATE');
    state.prepare(`
      UPDATE billing_checkpoint
      SET identity = ?,
          approval = ?,
          result = json((SELECT json_group_array(json_set(value, '$.run', ?, '$.pricingRelease', ?)) FROM json_each(result)))
      WHERE id = 1
    `).run(fileIdentity, hash(['managed-billing/2', target.portable!.release, target.portable!.digest]), release.id, release.id);
    state.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE');
  } finally {
    state.close();
  }
  renameSync(after, target.state);
  syncDirectory(dirname(target.state));
}

/** Rebuild a lost cache without publishing another set of prices. */
export async function rebuildPricingState(root: string, source: string, now = Date.now(), algorithm?: Uint8Array) {
  const current = readPricingPointer(root);
  if (!current) throw new Error('PRICING_RELEASE_REQUIRED');
  const release = readPricingRelease(root, current.id);
  mkdirSync(join(root, 'cache'), { recursive: true, mode: 0o700 });

  return withLedgerCopy(root, source, async ({ snapshot, after }, ledger, fileIdentity) => {
    const request = buildManagedInput(snapshot, after, release);
    if (algorithm && bytesDigest(algorithm) === release.algorithm) updateManagedBilling(request, now);
    else await runPricingWorker(root, release, request, now, true);
    const pointer = { id: release.id, generation: current.generation + 1 };
    activateState(root, source, fileIdentity, after, pointer, { ...release, ...ledger });
    atomicPricingFile(join(root, 'active.json'), JSON.stringify(pointer));
    return { ...pointer, ...ledger };
  });
}
