// Copies what the build uses from the asset kit's own project into this one, under the same /Game path, so that meshes
// can be given this project's materials without touching the kit. On APFS a clone takes no extra disk space.
import { constants, existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const file = (content, asset) => path.join(content, `${asset.split('.')[0].replace(/^\/Game\//, '')}.uasset`);

/** filter(role, entry) may leave entries out. roles: the manifest roles that the configs name. root: the folder that the manifest's project path starts from. */
export async function bringKit(manifest, roles, project, root, filter) {
  if (!existsSync(manifest)) return 'no asset kit, so local scans only';
  const kit = JSON.parse(await readFile(manifest, 'utf8')), from = path.join(root, path.dirname(kit.project ?? '.'), 'Content'), to = path.join(project, 'Content'); if (!existsSync(from)) return `the kit's project is missing at ${from}, so local scans only`;
  const want = new Set();
  // A plant keeps the kit's own material, so everything it refers to comes along. A rock gets this project's material and needs only its textures.
  const follow = async (source) => { if (want.has(source) || !existsSync(source)) return; want.add(source); for (const [name] of (await readFile(source, 'latin1')).matchAll(/\/Game\/[\w\-/]+/g)) await follow(file(from, name)); };
  for (const role of roles) for (const entry of kit.roles?.[role] ?? []) {
    for (const map of Object.values(entry.textures ?? {})) want.add(file(from, map)); if (!entry.asset || entry.textures || (filter && !filter(role, entry))) continue;
    if (!entry.rock_set) { await follow(file(from, entry.asset)); continue; }
    const mesh = file(from, entry.asset), folder = path.dirname(mesh); want.add(mesh);
    if (existsSync(folder)) for (const f of await readdir(folder)) if (/^T_.*\.uasset$/.test(f)) want.add(path.join(folder, f));
  }
  let copied = 0; const missing = [];
  for (const source of want) { const target = path.join(to, path.relative(from, source)); if (!existsSync(source)) { missing.push(source); continue; } if (existsSync(target)) continue; await mkdir(path.dirname(target), { recursive: true }); await copyFile(source, target, constants.COPYFILE_FICLONE); copied++; }
  return `${want.size} kit files, ${copied} copied${missing.length ? `, MISSING ${missing.join(' ')}` : ''}`;
}
