import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_MANAGED_REPOS = ['incept-release', 'incept-v4-release'];

const DOCKER_CREATED_AT_PATTERN = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\s+([+-]\d{2})(\d{2})(?:\s+\S+)?$/;

function option(args, name) {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

export function parseDockerTimestampMs(raw) {
  const value = String(raw ?? '').trim();
  const match = DOCKER_CREATED_AT_PATTERN.exec(value);
  if (match) {
    const [, date, time, tzHours, tzMinutes] = match;
    const parsed = Date.parse(`${date}T${time}${tzHours}:${tzMinutes}`);
    if (Number.isFinite(parsed)) return parsed;
  }
  const fallback = Date.parse(value);
  return Number.isFinite(fallback) ? fallback : null;
}

export function parseDockerImagesOutput(raw) {
  const images = [];
  for (const rawLine of String(raw ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 4) continue;
    const [repository, tag, id, createdAt] = parts.map((part) => part.trim());
    if (!repository || !tag || !id) continue;
    const createdAtMs = parseDockerTimestampMs(createdAt);
    if (createdAtMs === null) continue;
    images.push({
      repository,
      tag,
      ref: `${repository}:${tag}`,
      id,
      createdAt,
      createdAtMs,
    });
  }
  return images;
}

export function parseContainerInspectOutput(raw) {
  const imageIds = new Set();
  const refs = new Set();
  for (const rawLine of String(raw ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const [imageId, imageRef] = line.split('\t').map((part) => part.trim());
    if (imageId) imageIds.add(imageId);
    if (imageRef) refs.add(imageRef);
  }
  return { imageIds, refs };
}

export async function readConfiguredAppImage(envFilePath) {
  if (!envFilePath) return null;
  const content = await fs.readFile(path.resolve(envFilePath), 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (!line.startsWith('INCEPT_APP_IMAGE=')) continue;
    const value = line.slice('INCEPT_APP_IMAGE='.length).trim().replace(/^['"]|['"]$/g, '');
    return value || null;
  }
  return null;
}

export function selectImagesToPrune(
  images,
  {
    keep = 2,
    managedRepos = DEFAULT_MANAGED_REPOS,
    protectedImageIds = new Set(),
    protectedRefs = new Set(),
    requireActiveImage = true,
  } = {},
) {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error('INVALID_KEEP_IMAGES');
  }
  const repoSet = new Set(managedRepos);
  const managed = [];
  const seenRefs = new Set();

  for (const image of images) {
    if (!repoSet.has(image.repository) || image.tag === '<none>') continue;
    if (seenRefs.has(image.ref)) continue;
    seenRefs.add(image.ref);
    managed.push(image);
  }

  managed.sort((a, b) => b.createdAtMs - a.createdAtMs || b.ref.localeCompare(a.ref));

  const isProtected = (image) => protectedImageIds.has(image.id) || protectedRefs.has(image.ref);
  const protectedImages = managed.filter(isProtected);

  if (requireActiveImage && managed.length > 0 && protectedImages.length === 0) {
    throw new Error('NO_ACTIVE_MANAGED_IMAGE');
  }

  const kept = [];
  const keptRefs = new Set();
  const keptIds = new Set();

  for (const image of protectedImages) {
    kept.push(image);
    keptRefs.add(image.ref);
    keptIds.add(image.id);
  }

  for (const image of managed) {
    if (kept.length >= keep) break;
    if (keptRefs.has(image.ref)) continue;
    kept.push(image);
    keptRefs.add(image.ref);
    keptIds.add(image.id);
  }

  const removed = [];
  for (const image of managed) {
    if (keptRefs.has(image.ref)) continue;
    if (keptIds.has(image.id)) {
      kept.push(image);
      keptRefs.add(image.ref);
      continue;
    }
    removed.push(image);
  }

  return {
    keep,
    kept,
    removed,
  };
}

export function selectReleasesToPrune(
  entries,
  {
    keep = 2,
    activeReleaseName,
    protectedTags = new Set(),
  } = {},
) {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error('INVALID_KEEP_RELEASES');
  }
  if (!activeReleaseName || typeof activeReleaseName !== 'string') {
    throw new Error('ACTIVE_RELEASE_REQUIRED');
  }

  const sorted = [...entries].sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  const hasActive = sorted.some((entry) => entry.name === activeReleaseName);
  if (!hasActive) {
    throw new Error('ACTIVE_RELEASE_NOT_FOUND');
  }

  const isProtected = (entry) => entry.name === activeReleaseName || protectedTags.has(entry.name);
  const kept = [];
  const keptNames = new Set();

  for (const entry of sorted) {
    if (!isProtected(entry)) continue;
    kept.push(entry);
    keptNames.add(entry.name);
  }

  for (const entry of sorted) {
    if (kept.length >= keep) break;
    if (keptNames.has(entry.name)) continue;
    kept.push(entry);
    keptNames.add(entry.name);
  }

  const removed = sorted.filter((entry) => !keptNames.has(entry.name));

  return {
    keep,
    activeRelease: activeReleaseName,
    kept,
    removed,
  };
}

async function defaultDockerRunner(args) {
  const { stdout } = await execFileAsync('docker', args, {
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

export async function pruneProductionReleases({
  envFile,
  releasesDir,
  currentLink,
  keepImages = 2,
  keepReleases = 2,
  managedRepos = DEFAULT_MANAGED_REPOS,
  dryRun = false,
  dockerRun = defaultDockerRunner,
} = {}) {
  const configuredImage = await readConfiguredAppImage(envFile);
  const containerIdsRaw = await dockerRun(['ps', '-a', '-q', '--no-trunc']);
  const containerIds = containerIdsRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const protectedImageIds = new Set();
  const protectedRefs = new Set();
  if (configuredImage) {
    protectedRefs.add(configuredImage);
  }
  if (containerIds.length > 0) {
    const inspectRaw = await dockerRun([
      'inspect',
      '--format',
      '{{.Image}}\t{{.Config.Image}}',
      ...containerIds,
    ]);
    const parsed = parseContainerInspectOutput(inspectRaw);
    for (const id of parsed.imageIds) protectedImageIds.add(id);
    for (const ref of parsed.refs) protectedRefs.add(ref);
  }

  const imagesRaw = await dockerRun([
    'image',
    'ls',
    '--no-trunc',
    '--format',
    '{{.Repository}}\t{{.Tag}}\t{{.ID}}\t{{.CreatedAt}}',
  ]);
  const allImages = parseDockerImagesOutput(imagesRaw);
  const imagePlan = selectImagesToPrune(allImages, {
    keep: keepImages,
    managedRepos,
    protectedImageIds,
    protectedRefs,
  });

  if (!dryRun) {
    for (const image of imagePlan.removed) {
      await dockerRun(['image', 'rm', image.ref]);
    }
  }

  let releaseSummary = null;
  if (releasesDir) {
    if (!currentLink) {
      throw new Error('CURRENT_LINK_REQUIRED');
    }
    const resolvedReleasesDir = await fs.realpath(path.resolve(releasesDir));
    const resolvedCurrent = await fs.realpath(path.resolve(currentLink));
    if (path.dirname(resolvedCurrent) !== resolvedReleasesDir) {
      throw new Error('CURRENT_LINK_OUTSIDE_RELEASES_DIR');
    }
    const activeReleaseName = path.basename(resolvedCurrent);
    const dirEntries = await fs.readdir(resolvedReleasesDir, { withFileTypes: true });
    const releaseEntries = [];
    for (const entry of dirEntries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(resolvedReleasesDir, entry.name);
      const stat = await fs.lstat(fullPath);
      if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
      releaseEntries.push({
        name: entry.name,
        fullPath,
        mtimeMs: stat.mtimeMs,
      });
    }

    const protectedTags = new Set(imagePlan.kept.map((image) => image.tag));
    const releasePlan = selectReleasesToPrune(releaseEntries, {
      keep: keepReleases,
      activeReleaseName,
      protectedTags,
    });

    if (!dryRun) {
      for (const entry of releasePlan.removed) {
        await fs.rm(entry.fullPath, { recursive: true, force: true });
      }
    }

    releaseSummary = {
      keep: releasePlan.keep,
      activeRelease: releasePlan.activeRelease,
      kept: releasePlan.kept.map((entry) => entry.name),
      removed: releasePlan.removed.map((entry) => entry.name),
    };
  }

  return {
    dryRun,
    images: {
      keep: imagePlan.keep,
      kept: imagePlan.kept.map((image) => image.ref),
      removed: imagePlan.removed.map((image) => image.ref),
    },
    releases: releaseSummary,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const envFile = option(args, '--env-file');
  const releasesDir = option(args, '--releases-dir');
  const currentLink = option(args, '--current-link');
  const keepImages = Number(option(args, '--keep-images') ?? '2');
  const keepReleases = Number(option(args, '--keep-releases') ?? '2');
  const reposArg = option(args, '--repos');
  const managedRepos = reposArg
    ? reposArg.split(',').map((item) => item.trim()).filter(Boolean)
    : DEFAULT_MANAGED_REPOS;
  const dryRun = args.includes('--dry-run');

  pruneProductionReleases({
    envFile,
    releasesDir,
    currentLink,
    keepImages,
    keepReleases,
    managedRepos,
    dryRun,
  })
    .then((result) => {
      console.log(JSON.stringify({ event: 'release_pruned', ...result }));
    })
    .catch((error) => {
      console.error(JSON.stringify({
        event: 'release_prune_failed',
        error: error instanceof Error ? error.message : String(error),
      }));
      process.exitCode = 1;
    });
}
