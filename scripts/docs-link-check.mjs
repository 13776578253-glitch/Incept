import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const docsRoot = path.join(projectRoot, 'docs');
const linkPattern = /(!?)\[((?:[^\[\]]|\[[^\]]*\])*)\]\(([^)]+)\)/g;
const trackedMode = process.argv.includes('--tracked');
const errors = [];
let fileCount = 0;
let linkCount = 0;

function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(fullPath);
    return entry.isFile() && entry.name.endsWith('.md') ? [fullPath] : [];
  });
}

function trackedMarkdownFiles() {
  const output = execFileSync('git', ['ls-files', '-z', '--', 'docs'], {
    cwd: projectRoot,
    encoding: 'utf8',
  });

  return output
    .split('\0')
    .filter((relativePath) => relativePath.endsWith('.md'))
    .map((relativePath) => path.resolve(projectRoot, relativePath))
    .filter((absolutePath) => existsSync(absolutePath));
}

function trackedPaths() {
  const output = execFileSync('git', ['ls-files', '-z'], {
    cwd: projectRoot,
    encoding: 'utf8',
  });

  return new Set(
    output
      .split('\0')
      .filter(Boolean)
      .map((relativePath) => relativePath.replaceAll('\\', '/')),
  );
}

function isTrackedTarget(relativeTarget) {
  if (tracked.has(relativeTarget)) return true;

  const prefix = relativeTarget.endsWith('/') ? relativeTarget : `${relativeTarget}/`;
  for (const trackedPath of tracked) {
    if (trackedPath.startsWith(prefix)) return true;
  }

  return false;
}

function rawTarget(body) {
  const trimmed = body.trim();
  const bracketed = trimmed.match(/^<([^>]+)>/);
  return bracketed ? bracketed[1] : trimmed.split(/\s+/)[0] ?? '';
}

function targetPath(raw) {
  const withoutFragment = raw.split('#')[0] ?? '';
  return withoutFragment.split('?')[0] ?? '';
}

const files = trackedMode ? trackedMarkdownFiles() : markdownFiles(docsRoot);
const tracked = trackedMode ? trackedPaths() : null;

for (const file of files) {
  fileCount += 1;
  const relativeFile = path.relative(projectRoot, file).replaceAll('\\', '/');
  let fenced = false;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trimStart().startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;

    for (const match of line.matchAll(linkPattern)) {
      const raw = rawTarget(match[3]);
      if (!raw || ['url', 'href', 'src'].includes(raw) || raw.includes('<slug')) continue;
      if (/^(?:https?:|mailto:|#|\/)/.test(raw)) continue;

      linkCount += 1;
      const location = `${relativeFile}:${index + 1}`;
      if (raw.startsWith('file:')) {
        errors.push(`${location}: file:// links are not portable (${raw})`);
        continue;
      }
      if (/^[A-Za-z]:[\\/]/.test(raw)) {
        errors.push(`${location}: absolute workstation links are not portable (${raw})`);
        continue;
      }

      let decoded;
      try {
        decoded = decodeURIComponent(targetPath(raw));
      } catch {
        errors.push(`${location}: invalid URL encoding (${raw})`);
        continue;
      }
      if (!decoded) continue;

      const resolved = path.resolve(path.dirname(file), decoded);
      const relativeTarget = path.relative(projectRoot, resolved).replaceAll('\\', '/');
      const forbidden = relativeTarget.split('/').some((part) => ['.scratch', 'output', '.worktrees'].includes(part));
      if (forbidden) {
        errors.push(`${location}: generated/private evidence must be cited as plain text (${raw})`);
        continue;
      }
      if (!existsSync(resolved)) {
        errors.push(`${location}: missing target (${raw})`);
        continue;
      }
      if (tracked && !isTrackedTarget(relativeTarget)) {
        errors.push(
          `${location}: target exists locally but is not Git-tracked, so a clean clone breaks (${raw})`,
        );
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`Docs link check failed with ${errors.length} issue(s):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

const scope = trackedMode ? 'Git-tracked' : 'workspace';
console.log(
  `Docs link checks passed (${scope}): ${fileCount} Markdown files, ${linkCount} local links.`,
);
