import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SPECIFIER_PATTERN =
  /(?:(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?|import\s*\(|require\s*\(|createRequire\s*\()\s*(['"])(\.\.?\/[^'"]+)\1/g;
const BUILD_DIRECTORIES = new Set(['dist', 'generated', 'node_modules', 'output']);

export function workspaceOwner(relativePath) {
  const normalized = relativePath.replaceAll('\\', '/').replace(/^\.\//, '');
  const syncMatch = normalized.match(/^apps\/sync\/([^/]+)(?:\/|$)/);
  if (syncMatch) return `apps/sync/${syncMatch[1]}`;
  const match = normalized.match(/^(apps|packages)\/([^/]+)(?:\/|$)/);
  return match ? `${match[1]}/${match[2]}` : null;
}

function stripCommentsPreserveLines(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, block => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function isOnlineDashboardSource(normalizedPath) {
  return (
    normalizedPath.startsWith('packages/dashboard/src/')
    && !normalizedPath.startsWith('packages/dashboard/src/maintenance/')
    && !normalizedPath.startsWith('packages/dashboard/src/__tests__/')
  );
}

export function scanWorkspaceBoundaries(files, rootDir) {
  const violations = [];
  for (const relativePath of files) {
    const normalized = relativePath.replaceAll('\\', '/');
    const fullPath = path.join(rootDir, normalized);
    if (!existsSync(fullPath)) continue;

    const source = stripCommentsPreserveLines(readFileSync(fullPath, 'utf8'));
    const sourceOwner = workspaceOwner(normalized);
    const onlineDashboard = isOnlineDashboardSource(normalized);

    for (const match of source.matchAll(SPECIFIER_PATTERN)) {
      const specifier = match[2];
      const resolved = path.resolve(path.dirname(fullPath), specifier);
      const targetRelative = path.relative(rootDir, resolved).replaceAll('\\', '/');
      const targetOwner = workspaceOwner(targetRelative);
      const line = source.slice(0, match.index).split('\n').length;

      if (targetOwner && sourceOwner !== targetOwner) {
        violations.push(
          `${normalized}:${line}: cross-workspace relative import (${sourceOwner ?? 'root'} -> ${targetOwner}: ${specifier})`,
        );
        continue;
      }

      if (onlineDashboard && targetRelative.startsWith('packages/dashboard/src/maintenance/')) {
        violations.push(
          `${normalized}:${line}: online dashboard runtime imports offline maintenance (${specifier})`,
        );
      }
    }
  }
  return violations;
}

function listSourceArchiveEntries(root, directory = '') {
  const files = [];
  for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relativePath = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory() && !entry.name.startsWith('.') && !BUILD_DIRECTORIES.has(entry.name)) {
      files.push(...listSourceArchiveEntries(root, relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files;
}

function listProjectFiles(projectRoot) {
  if (!existsSync(path.join(projectRoot, '.git'))) return listSourceArchiveEntries(projectRoot);
  return execFileSync('git', ['ls-files', '-z'], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);
}

function main() {
  const projectRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const codeFiles = listProjectFiles(projectRoot).filter(
    relativePath =>
      /\.(?:ts|tsx|mjs|cjs|js|mts)$/.test(relativePath)
      && !/(?:^|\/)(?:dist|node_modules|\.next)\//.test(relativePath),
  );

  const violations = scanWorkspaceBoundaries(codeFiles, projectRoot);
  if (violations.length > 0) {
    console.error(`Workspace boundary check failed with ${violations.length} violation(s):`);
    for (const violation of violations) console.error(`- ${violation}`);
    process.exit(1);
  }

  console.log(`Workspace boundary check passed: ${codeFiles.length} source files, 0 violations.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
