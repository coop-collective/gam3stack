// Clones the plant packs of config/plants.json that are on this machine into the project, under the same /Game path. The sources are only read.
import { constants, existsSync } from 'node:fs';
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

export async function bringPlants(packs, fab, project) {
  const library = existsSync(fab) ? await readdir(fab) : [], out = [];
  for (const [name, spec] of Object.entries(packs)) {
    if (spec.kind !== 'native') continue; const folder = library.find(f => f.startsWith(spec.pack)), from = folder && path.join(fab, folder, 'Content'); if (!from || !existsSync(from)) { out.push(`${name} not here`); continue; }
    let copied = 0; for (const e of await readdir(from, { recursive: true, withFileTypes: true })) { if (!e.isFile()) continue; const source = path.join(e.parentPath, e.name), target = path.join(project, 'Content', path.relative(from, source)); if (existsSync(target)) continue; await mkdir(path.dirname(target), { recursive: true }); await copyFile(source, target, constants.COPYFILE_FICLONE); copied++; }
    out.push(`${name} ${copied} copied`);
  }
  return out.join(', ') || 'none';
}
