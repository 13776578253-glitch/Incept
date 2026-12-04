import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const tracked = execFileSync('git', ['ls-files', '-z'], {
  cwd: projectRoot,
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean);

const codeFiles = tracked.filter(
  (relativePath) =>
    /\.(?:ts|tsx|mjs|cjs|js|mts)$/.test(relativePath) &&
    !/(?:^|\/)(?:dist|node_modules|\.next)\//.test(relativePath),
);

const relativeImportPattern = /(?:from|import|require)\s*\(?['"]((?:\.\.\/)+(?:packages|apps)\/[^'"]+)['"]/g;
const crossCreateRequirePattern = /createRequire\s*\([^)]*(?:\.\.\/)+(?:packages|apps)\//g;

const violations = [];

for (const relativePath of codeFiles) {
  const fullPath = path.join(projectRoot, relativePath);
  if (!existsSync(fullPath)) continue;
  const lines = readFileSync(fullPath, 'utf8').split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    for (const match of line.matchAll(relativeImportPattern)) {
      violations.push(`${relativePath}:${index + 1}: cross-workspace relative import (${match[1]})`);
    }
    if (crossCreateRequirePattern.test(line)) {
      violations.push(`${relativePath}:${index + 1}: cross-workspace createRequire (${line.trim()})`);
    }
    crossCreateRequirePattern.lastIndex = 0;
  }
}

if (violations.length > 0) {
  console.error(`Workspace boundary check failed with ${violations.length} violation(s):`);
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}

console.log(`Workspace boundary check passed: ${codeFiles.length} source files, 0 violations.`);
