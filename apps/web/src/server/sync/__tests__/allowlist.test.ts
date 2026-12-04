// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AgentAuthError, parseDeviceAllowlist, requireCanaryDevice } from '@incept/db/agent';

const DEV_A = '00000000-0000-4000-8000-00000000000a';
const DEV_B = '00000000-0000-4000-8000-00000000000b';
const DEV_C = '00000000-0000-4000-8000-00000000000c';

describe('P1-07: device allowlist parsing and runtime authorization', () => {
  it('parses single, multi, duplicate, whitespace, and mixed-case UUID entries', () => {
    expect(parseDeviceAllowlist('')).toEqual([]);
    expect(parseDeviceAllowlist(undefined)).toEqual([]);
    expect(parseDeviceAllowlist(`  ${DEV_A.toUpperCase()} , ${DEV_B} , ${DEV_A} `)).toEqual([DEV_A, DEV_B]);
  });

  it('rejects malformed non-UUID allowlist entries', () => {
    expect(() => parseDeviceAllowlist('not-a-uuid')).toThrow(AgentAuthError);
    expect(() => parseDeviceAllowlist(`${DEV_A},bad`)).toThrow(/SYNC_ALLOWLIST_INVALID/);
  });

  it('matches device IDs case-insensitively and rejects unauthorized devices', () => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', INCEPT_SYNC_DEVICE_ALLOWLIST: `${DEV_A.toUpperCase()}, ${DEV_B}` };
    expect(() => requireCanaryDevice(DEV_A, env)).not.toThrow();
    expect(() => requireCanaryDevice(DEV_B.toUpperCase(), env)).not.toThrow();
    expect(() => requireCanaryDevice(DEV_C, env)).toThrow(/DEVICE_NOT_IN_CANARY/);
  });

  it('fails closed in production when allowlist is empty, while allowing dev/test fixtures', () => {
    expect(() => requireCanaryDevice(DEV_A, { NODE_ENV: 'production', INCEPT_SYNC_DEVICE_ALLOWLIST: '' }))
      .toThrow(/DEVICE_NOT_IN_CANARY/);
    expect(() => requireCanaryDevice(DEV_A, { NODE_ENV: 'production' }))
      .toThrow(/DEVICE_NOT_IN_CANARY/);
    expect(() => requireCanaryDevice(DEV_A, { NODE_ENV: 'test' })).not.toThrow();
  });
});
