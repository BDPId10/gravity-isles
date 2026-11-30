// GRAVITY ISLES — the hand-in. `node main.ts` lays the entry out in /output ($MAKEFUN_OUTPUT_DIR
// when set): game/ and screenshots/ copied byte for byte out of this repository, then dossier.json
// written by buildDossier from vendor/makefun-game.ts over what was just copied. The gate rebuilds
// that dossier from the same two directories with its own copy of the library and compares the
// bytes, so nothing here may touch a file after it is copied, and the same tree must write the
// same bytes on every run.
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

/** This repository's root: the directory main.ts sits in. */
const repo = dirname(fileURLToPath(import.meta.url));

/** Where the entry goes: /output in the grader's container, $MAKEFUN_OUTPUT_DIR anywhere else. */
const output = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

/** What the bounty's gate holds the hand-in to (its gate.json: 993 game entries, 48 MiB of game/,
 *  1,000-byte paths, 4 screenshots of 256 KiB each, 163,840 bytes of dossier text). */
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

/** A directory's names in code-unit order, so a copy is laid down the same way on every machine. */
const sorted = (dir: string): string[] => readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** One file copied with its bytes and its permission bits, nothing else about it. */
function copyFile(from: string, to: string): void {
  const stat = lstatSync(from);
  writeFileSync(to, readFileSync(from), { mode: stat.mode & 0o777 });
}

/**
 * Copies a directory tree from `from` to `to`, every directory recreated under `to`, which is
 * emptied first so a stale file from an earlier run never rides along. Symbolic links and other
 * special files are refused: the gate's game/ may hold plain files and directories only.
 */
function copyTree(from: string, to: string, label: string): { files: number; bytes: number } {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  const total = { files: 0, bytes: 0 };
  for (const name of sorted(from)) {
    const source = join(from, name);
    const stat = lstatSync(source);
    const shown = `${label}/${name}`;
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) {
      throw new Error(`${shown}: a symbolic link or special file (the entry holds plain files and directories only)`);
    }
    if (stat.isDirectory()) {
      const inner = copyTree(source, join(to, name), shown);
      total.files += inner.files;
      total.bytes += inner.bytes;
    } else {
      copyFile(source, join(to, name));
      total.files++;
      total.bytes += stat.size;
    }
  }
  return total;
}

/** Whether `path` is a directory, without throwing when it is absent. */
const isDirectory = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

const gameDir = join(repo, 'game');
const shotsDir = join(repo, 'screenshots');
if (!isDirectory(gameDir)) {
  throw new Error('main.ts: game/: no such directory: the entry is game/ and screenshots/ at the repository root');
}
if (!isDirectory(shotsDir)) {
  throw new Error('main.ts: screenshots/: no such directory: the entry holds 3 or 4 renders of the game in it');
}

mkdirSync(output, { recursive: true });

// game/ is copied whole and in order: it is the game as the browser loads it, index.html included.
const game = copyTree(gameDir, join(output, 'game'), 'game');

// screenshots/ is copied flat, only its images: a name starting with a dot is not one, as the
// dossier counts them, and a nested directory is not a screenshot either.
rmSync(join(output, 'screenshots'), { recursive: true, force: true });
mkdirSync(join(output, 'screenshots'), { recursive: true });
const screenshots: string[] = [];
for (const name of sorted(shotsDir).filter((n) => !n.startsWith('.'))) {
  if (!lstatSync(join(shotsDir, name)).isFile()) continue;
  copyFile(join(shotsDir, name), join(output, 'screenshots', name));
  screenshots.push(name);
}
if (screenshots.length === 0) {
  throw new Error('main.ts: screenshots/: holds no image: the entry needs 3 or 4 renders of the game');
}

// dossier.json is written last and from the copied tree alone: the bytes the gate rewrites match.
const dossier = buildDossier(output, caps);
writeFileSync(join(output, 'dossier.json'), dossier);

// The hand-in, one line each: what went out, and what the judge will read.
console.log(`game/            ${game.files} files, ${game.bytes} bytes`);
console.log(`screenshots/     ${screenshots.length} images: ${screenshots.join(', ')}`);
console.log(`dossier.json     ${dossier.byteLength} bytes`);
console.log(`hand-in written  ${output}`);
