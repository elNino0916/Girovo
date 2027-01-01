// Puts the programs GitHub's build job made into this checkout, for the
// signing job (.github/workflows/nightly.yml, build-development.yml).
//
// The build job runs every npm package and crate, this job may sign: so the
// artifact never lands on the checkout itself, where a file of its own could
// take the place of a script that runs here. Only the paths below are taken
// from it, and only plain files; anything else in it fails the job.
//
// Usage: node scripts/take-programs.mjs <folder of the artifact>

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PROGRAMS = ['src-tauri/target/release/Girovo.exe', 'src-tauri/binaries', 'src-tauri/modules', 'src-tauri/onnxruntime', 'models/category-model'];
const NEEDED = PROGRAMS.filter((p) => p !== 'src-tauri/modules');

export function takePrograms(from, root = ROOT) {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(from, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (!e.isFile()) throw new Error(`${rel} is no plain file`);
      else if (!PROGRAMS.some((p) => rel === p || rel.startsWith(`${p}/`))) throw new Error(`the build job's artifact holds ${rel}, which is none of the programs`);
      else files.push(rel);
    }
  };
  walk('');
  for (const p of NEEDED) if (!files.some((f) => f === p || f.startsWith(`${p}/`))) throw new Error(`the build job's artifact holds no ${p}`);
  for (const rel of files) {
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    fs.copyFileSync(path.join(from, rel), path.join(root, rel));
  }
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  if (!process.argv[2]) {
    console.error('usage: take-programs.mjs <folder of the artifact>');
    process.exit(2);
  }
  try {
    console.log(`✓ ${takePrograms(path.resolve(process.argv[2])).length} files of the build job taken over`);
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}
