// @vitest-environment node
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {emptyDashboard,type TokenDashboardData} from '@incept/dashboard/domain';

const mocks = vi.hoisted(() => ({
  readSnapshot: vi.fn(),
  trusted: vi.fn(() => true),
  overlay: vi.fn((data: TokenDashboardData) => data),
  attachBilling: vi.fn(async (data: TokenDashboardData) => ({ data, excludedModels: new Set<string>() })),
  requireOwner: vi.fn(async () => true),
  legacy: vi.fn(),
}));
vi.mock('@incept/dashboard/adapters', () => ({
  readDashboardSnapshot: mocks.readSnapshot,
  trustedDashboardEnabled: mocks.trusted,
  overlayDeviceReportedUsage: mocks.overlay,
}));
vi.mock('@incept/dashboard/usage', () => ({ attachPublishedBilling: mocks.attachBilling }));
vi.mock('@incept/dashboard/next', () => ({ dashboardUsageGet: mocks.legacy }));
vi.mock('@incept/db/agent', () => ({ requireSyncOwner: mocks.requireOwner }));
import {syncUsageGet} from '../usage';

const execute=vi.fn();
const executor={execute} as unknown as Parameters<typeof syncUsageGet>[2];
const request=(query='')=>new Request('http://fixture.invalid/api/dashboard/usage'+query);
function snapshot(revision:number):TokenDashboardData {
  const data=emptyDashboard('30d');
  data.checkedAt='2026-10-27T00:00:00.000Z';
  data.sync={readMode:'v2',dataRevision:revision};
  return data;
}

beforeEach(()=>{
  vi.stubEnv('INCEPT_SYNC_REMOTE_ENABLED','1');
  vi.stubEnv('INCEPT_SYNC_POLL_MS','300000');
  mocks.readSnapshot.mockReset();
  mocks.trusted.mockReset().mockReturnValue(true);
  mocks.requireOwner.mockReset().mockResolvedValue(true);
  mocks.legacy.mockReset();
  execute.mockReset();
});
afterEach(()=>vi.unstubAllEnvs());

it('serves trusted v2 owner reads from the published snapshot without running projection',async()=>{
  mocks.readSnapshot.mockResolvedValue(snapshot(7));
  const response=await syncUsageGet(request('?range=30d'),'session',executor,'v2');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({sync:{remote:true,readMode:'v2',dataRevision:7,intervalMs:300000}});
  expect(mocks.readSnapshot).toHaveBeenCalledWith('30d',{waitForFresh:false});
  expect(execute).not.toHaveBeenCalled();
});

it('returns 503 when the trusted snapshot is unavailable and never falls back to a live projection',async()=>{
  mocks.readSnapshot.mockResolvedValue(null);
  const response=await syncUsageGet(request(),'session',executor,'v2');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({error:'SYNC_PROJECTION_UNAVAILABLE'});
  expect(execute).not.toHaveBeenCalled();
});

it('refuses a snapshot below the requested minimum revision with retryable SNAPSHOT_UPDATING metadata',async()=>{
  mocks.readSnapshot.mockResolvedValue(snapshot(2));
  const response=await syncUsageGet(request('?minRevision=3'),'session',executor,'v2');
  expect(response.status).toBe(503);
  expect(response.headers.get('Retry-After')).toBe('3');
  expect(await response.json()).toEqual({error:'SNAPSHOT_UPDATING',targetRevision:3,publishedRevision:2,retryAfterSeconds:3});
  expect(mocks.readSnapshot).toHaveBeenCalledWith('30d',{waitForFresh:true});
  expect(execute).not.toHaveBeenCalled();

  mocks.readSnapshot.mockClear();
  const nonBlocking=await syncUsageGet(request('?minRevision=3&wait=0'),'session',executor,'v2');
  expect(nonBlocking.status).toBe(503);
  expect(mocks.readSnapshot).toHaveBeenCalledWith('30d',{waitForFresh:false});
});

it('rejects retired shadow read mode with 400 INVALID_SYNC_READ', async () => {
  const response = await syncUsageGet(request(), 'session', executor, 'shadow');
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: 'INVALID_SYNC_READ' });
  expect(execute).not.toHaveBeenCalled();
  expect(mocks.legacy).not.toHaveBeenCalled();
});

it('keeps the live projection path when trusted snapshots are not configured',async()=>{
  mocks.trusted.mockReturnValue(false);
  execute.mockResolvedValue(snapshot(7));
  const response=await syncUsageGet(request(),'session',executor,'v2');
  expect(response.status).toBe(200);
  expect(execute).toHaveBeenCalledWith(expect.objectContaining({op:'projection'}));
  expect(mocks.readSnapshot).not.toHaveBeenCalled();
});
