import { execFileSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const TOKEN_PATTERN = /^isync_[A-Za-z0-9_-]{43}$/;

const WINDOWS_ACL_SCRIPT = `$ErrorActionPreference='Stop'; $v=[Console]::In.ReadToEnd()|ConvertFrom-Json; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;
$owner=[IO.Directory]::GetAccessControl($v.path).GetOwner([Security.Principal.SecurityIdentifier]);
if($owner.Value -ne $sid.Value){throw 'STATE_DIRECTORY_OWNER_MISMATCH'}
$acl=New-Object Security.AccessControl.DirectorySecurity; $acl.SetAccessRuleProtection($true,$false);
$rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow');$acl.AddAccessRule($rule);[IO.Directory]::SetAccessControl($v.path,$acl);
$verified=[IO.Directory]::GetAccessControl($v.path);$rules=@($verified.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]));
if($verified.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or -not $verified.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid.Value -or $rules[0].AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or $rules[0].FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl){throw 'STATE_DIRECTORY_ACL_NOT_PRIVATE'}`;

const WINDOWS_DPAPI_SCRIPT = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd()|ConvertFrom-Json; $e=[Text.Encoding]::UTF8.GetBytes('Incept Sync Agent v1');
if($v.op -eq 'protect'){$b=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($v.token),$e,[Security.Cryptography.DataProtectionScope]::CurrentUser);[IO.File]::WriteAllBytes($v.path,$b);$s=[IO.File]::Open($v.path,'Open','ReadWrite','None');try{$s.Flush($true)}finally{$s.Dispose()};[Console]::Write('OK')}
elseif($v.op -eq 'read'){[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($v.path),$e,[Security.Cryptography.DataProtectionScope]::CurrentUser)))}else{throw 'Invalid operation'}`;

function runPowerShell(script: string, input?: unknown): string {
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    {
      input: input === undefined ? undefined : JSON.stringify(input),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  ).trim();
}

export function protectDirectory(directory: string): void {
  let parent = resolve(directory);
  while (!existsSync(parent) && dirname(parent) !== parent) {
    parent = dirname(parent);
  }
  parent = realpathSync(parent);
  while (true) {
    if (existsSync(join(parent, '.git'))) throw new Error('STATE_IN_REPOSITORY');
    if (dirname(parent) === parent) break;
    parent = dirname(parent);
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (lstatSync(directory).isSymbolicLink()) {
    throw new Error('UNSAFE_STATE_DIRECTORY');
  }
  if (process.platform === 'win32') {
    runPowerShell(WINDOWS_ACL_SCRIPT, { path: directory });
  }
}

export function atomicJson(path: string, value: unknown): void {
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: 'wx' });
  const fd = openSync(temp, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
}

export function storeToken(directory: string, token: string): void {
  if (process.platform !== 'win32') throw new Error('WINDOWS_DPAPI_REQUIRED');
  if (!TOKEN_PATTERN.test(token)) throw new Error('INVALID_DEVICE_TOKEN');
  protectDirectory(directory);
  const file = join(directory, 'credential.dpapi');
  const temp = `${file}.${randomUUID()}.tmp`;
  runPowerShell(WINDOWS_DPAPI_SCRIPT, { op: 'protect', path: temp, token });
  renameSync(temp, file);
}

export function loadToken(directory: string): string {
  if (process.platform !== 'win32') throw new Error('WINDOWS_DPAPI_REQUIRED');
  const raw = runPowerShell(WINDOWS_DPAPI_SCRIPT, { op: 'read', path: join(directory, 'credential.dpapi') });
  const token = Buffer.from(raw, 'base64').toString('utf8');
  if (!TOKEN_PATTERN.test(token)) throw new Error('INVALID_DEVICE_TOKEN');
  return token;
}

export function readConfig<T>(directory: string): T {
  return JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')) as T;
}
