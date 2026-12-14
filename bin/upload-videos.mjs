#!/usr/bin/env node
/**
 * Moves project videos out of the repo: every video a project lists as a file
 * in public/ is uploaded to the S3 bucket behind the CloudFront domain, the
 * project JSON is pointed at the CloudFront URL, and the local file is deleted.
 *
 *   node bin/upload-videos.mjs            upload, rewrite, delete
 *   node bin/upload-videos.mjs --dry-run  only list what would move
 *
 * Videos land at <project-slug>/<file name>. A key that already holds the same
 * number of bytes is reused; a different file under that key gets a _2, _3…
 * suffix instead of being overwritten.
 *
 * Progress goes to stderr; stdout lists the deleted public/ paths, one per
 * line, so `site ship` can commit exactly these changes.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatProjectJson } from '../src/editor/format-json.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');
const DATA_FILES = ['src/data/sitedata.json', 'src/data/experiments.json'].map((path) => join(ROOT, path));
const VARIANT_MANIFEST = join(ROOT, 'src/data/media-variants.json');
const BUCKET = process.env.VIDEO_BUCKET ?? 'hypnotize-inc';
const CDN = process.env.VIDEO_CDN ?? 'https://d1yrgsd0mpwmck.cloudfront.net';
const VIDEO_TYPES = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
const MEDIA_FIELDS = ['src', 'poster'];

const isDryRun = process.argv.includes('--dry-run');

function log(message) {
  process.stderr.write(`${message}\n`);
}

function isLocalVideo(path) {
  return typeof path === 'string' && !/^https?:\/\//.test(path) && extname(path).toLowerCase() in VIDEO_TYPES;
}

const slugify = (name) =>
  name.toLowerCase().replace(/["']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Every local video, with the project that first lists it. */
function findLocalVideos(groups) {
  const videos = new Map();
  for (const { projects } of groups) {
    for (const project of projects) {
      for (const entry of project.mediaSrcs) {
        const paths = typeof entry === 'string' ? [entry] : MEDIA_FIELDS.map((field) => entry[field]);
        for (const path of paths.filter(isLocalVideo)) {
          if (!videos.has(path)) {
            videos.set(path, slugify(project.name));
          }
        }
      }
    }
  }
  return videos;
}

function remoteSize(key) {
  try {
    const output = execFileSync('aws', ['s3api', 'head-object', '--bucket', BUCKET, '--key', key, '--query', 'ContentLength', '--output', 'text'], { stdio: ['ignore', 'pipe', 'ignore'] });
    return Number(output.toString().trim());
  } catch {
    return null;
  }
}

/** A key for this file: its own name, or the first free _2, _3… variant. */
function chooseKey(folder, fileName, size) {
  const extension = extname(fileName);
  const stem = basename(fileName, extension);
  for (let copy = 1; ; copy += 1) {
    const key = `${folder}/${copy === 1 ? stem : `${stem}_${copy}`}${extension}`;
    const existing = remoteSize(key);
    if (existing === null) {
      return { key, isUploaded: false };
    }
    if (existing === size) {
      return { key, isUploaded: true };
    }
  }
}

function upload(localPath, key) {
  const contentType = VIDEO_TYPES[extname(localPath).toLowerCase()];
  execFileSync('aws', ['s3', 'cp', localPath, `s3://${BUCKET}/${key}`, '--content-type', contentType, '--only-show-errors'], { stdio: ['ignore', 'ignore', 'inherit'] });
}

async function assertServed(url, size) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(url, { method: 'HEAD' });
    if (response.ok && Number(response.headers.get('content-length')) === size) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${url} isn't serving the uploaded file`);
}

function replaceEverywhere(groups, from, to) {
  for (const { projects } of groups) {
    for (const project of projects) {
      project.mediaSrcs = project.mediaSrcs.map((entry) => {
        if (entry === from) {
          return to;
        }
        if (typeof entry === 'object') {
          for (const field of MEDIA_FIELDS) {
            if (entry[field] === from) {
              entry[field] = to;
            }
          }
        }
        return entry;
      });
    }
  }
}

/** A phone copy listed under the local name follows the video to its URL. */
function renameVariant(manifest, from, to) {
  if (from in manifest) {
    manifest[to] = manifest[from];
    delete manifest[from];
  }
}

async function main() {
  const groups = DATA_FILES.map((path) => JSON.parse(readFileSync(path, 'utf8')));
  const videos = findLocalVideos(groups);
  if (videos.size === 0) {
    log('no local videos to move');
    return;
  }

  const manifest = existsSync(VARIANT_MANIFEST) ? JSON.parse(readFileSync(VARIANT_MANIFEST, 'utf8')) : {};
  const deleted = [];
  for (const [path, folder] of videos) {
    const localPath = join(PUBLIC_DIR, path.replace(/^\//, ''));
    if (!existsSync(localPath)) {
      throw new Error(`a project lists ${path}, but it isn't in public/`);
    }
    const size = statSync(localPath).size;
    const { key, isUploaded } = chooseKey(folder, basename(localPath), size);
    const url = `${CDN}/${key}`;
    if (isDryRun) {
      log(`would move ${path} → ${url}${isUploaded ? ' (already uploaded)' : ''}`);
      continue;
    }
    if (!isUploaded) {
      log(`uploading ${path} → s3://${BUCKET}/${key}`);
      upload(localPath, key);
    }
    await assertServed(url, size);
    replaceEverywhere(groups, path, url);
    renameVariant(manifest, path, url);
    unlinkSync(localPath);
    deleted.push(`public/${path.replace(/^\//, '')}`);
    log(`moved ${path} → ${url}`);
  }
  if (isDryRun) {
    return;
  }

  DATA_FILES.forEach((path, index) => writeFileSync(path, formatProjectJson(groups[index])));
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(VARIANT_MANIFEST, `${JSON.stringify(sorted, null, '\t')}\n`);
  process.stdout.write(deleted.map((path) => `${path}\n`).join(''));
}

main().catch((error) => {
  log(`upload-videos: ${error.message}`);
  process.exit(1);
});
