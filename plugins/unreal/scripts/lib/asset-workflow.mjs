import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { mediaRequests } from './asset-plan.mjs';
import { checkRig } from './asset-rig.mjs';
import { runBob } from './asset-bob.mjs';

// The desktop supplies a signed-in native bridge. Only standalone CLI runs use an app token.
export async function accountMedia(body, fetcher = fetch, token = process.env.GGSTORE_APP_TOKEN) {
  const url = new URL('/api/assets/' + (body ? 'generate' : 'catalog'),
    process.env.GGSTORE_ACCOUNT_URL || 'https://gamejam.coopcollective.dev');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
    throw Error('Use HTTPS for the ggstore account service.');
  if (body && !token) throw Error('Sign in to ggstore or supply a GGSTORE_APP_TOKEN with tasks access.');
  const res = await fetcher(url.href, { signal: AbortSignal.timeout(body ? 300000 : 15000), redirect: 'error',
    ...(body ? { method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } } : {}) });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw Error(detail?.error || `ggstore returned HTTP ${res.status}. Check your account and generation settings.`);
  }
  if (!body) return res.json();
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > 32 * 1024 * 1024) throw Error('Reference exceeds 32 MiB.');
    chunks.push(chunk);
  }
  return { mime: res.headers.get('content-type')?.split(';')[0], bytes: Buffer.concat(chunks) };
}

export async function quoteAsset(plan, media = accountMedia) {
  if (!plan.brief) throw Error('Describe what to make.');
  if (plan.from || (!plan.image && !plan.video)) return [];
  return mediaRequests(plan, await media());
}

async function generate({ body, label, estimate }, media, dir, index) {
  const result = await media(body);
  const video = !!body.resolution;
  const ext = (video ? { 'video/mp4': 'mp4', 'video/webm': 'webm' } :
    { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' })[result.mime];
  if (!ext) throw Error('Unexpected format from ggstore.');
  const name = `reference-${index}.${ext}`;
  const bytes = result.bytes || Buffer.from(result.base64, 'base64');
  if (!bytes.length || bytes.length > 32 * 1024 * 1024) throw Error('Expected a nonempty reference up to 32 MiB.');
  await writeFile(join(dir, name), bytes, { flag: 'wx' });
  return { label, name, type: video ? 'video' : 'image', model: body.model, estimate };
}

const ffmpeg = () => process.env.GGSTORE_FFMPEG || ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(p => existsSync(p)) || 'ffmpeg';
const runVideo = async (args, cwd) => {
  try { await promisify(execFile)(ffmpeg(), args, { cwd, timeout: 30000 }); }
  catch (e) { throw Error(e.code === 'ENOENT' ? 'Install ffmpeg for motion analysis.' : `ffmpeg failed. ${e.message.slice(-600)}`); }
};

// Each run gets a new directory. A provider call is never retried, including
// after a partially completed style set or a failed agent turn.
export async function prepareAsset(plan, dir, { media = accountMedia, bob = runBob,
  video = runVideo, reference, checkQuote, progress = async () => {}, onFile = async () => {} } = {}) {
  if (!plan.brief) throw Error('Describe what to make.');
  if (Boolean(plan.from) !== Boolean(reference)) throw Error('The selected reference is unavailable.');
  if (plan.bob && !plan.source?.bindHash) await bob(['version']);
  if (plan.id === 'rig') await checkRig();
  if (plan.id === 'animate') await video(['-version']);
  const requests = await quoteAsset(plan, media);
  checkQuote?.(requests);
  await mkdir(dir);
  const files = [];
  async function record(file) {
    if (file) files.push(file);
    await writeFile(join(dir, 'workflow.json'), JSON.stringify({ command: plan.id, tier: plan.tier, resolution: plan.resolution,
      brief: plan.brief, from: plan.from, files }, null, 2) + '\n');
    if (file) await onFile(file);
  }
  await record();
  if (reference) {
    const ext = reference.name.split('.').pop().toLowerCase();
    if (!(plan.video ? ['webm', 'mp4'] : ['png', 'jpg', 'jpeg', 'webp']).includes(ext)) throw Error('The reference format does not match the workflow.');
    const name = `reference-1.${ext}`;
    await writeFile(join(dir, name), await readFile(reference.path), { flag: 'wx' });
    await record({ name, label: 'Selected reference', type: plan.video ? 'video' : 'image' });
  }
  for (const [i, request] of requests.entries()) {
    await progress(`${request.label} · ${request.body.model} · ${i + 1} of ${requests.length}`);
    await record(await generate(request, media, dir, i + 1));
  }
  if (plan.id === 'animate') {
    await progress('Sampling key poses');
    await video(['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', files[0].name,
      '-vf', 'fps=2,scale=320:-2,tile=5x2', '-frames:v', '1', 'poses.png'], dir);
    await record({ label: 'Key poses · 0.5 s apart', name: 'poses.png', type: 'image' });
  }
  return files;
}

export function authorBrief(plan, dir, files, tool) {
  if (plan.world) return worldBrief(dir, tool);
  const steps = [`Create the requested asset in ${dir}. Keep the sources editable and use only this workflow's supplied references. Never call a paid provider or generate additional references.`];
  if (files.length) steps.push(`Inspect these local files first: ${files.map(f => f.name).join(', ')}. Keep the originals and workflow.json.`);
  if (plan.id === 'styles') steps.push('Compare the three directions for readability, silhouette and palette in a short style guide. Do not make a 3D model yet.');
  if (plan.id === 'concept') steps.push('Describe the silhouette, material and color decisions. Stop at the 2D concept.');
  if (plan.id === 'motion') steps.push('This video is a motion reference. Describe timing and key poses only if you can inspect the clip. Do not claim an engine animation.');
  if (plan.bob) {
    steps.push(`Use Bob for all geometry. ${tool ? `Run ${tool} spec. ` : ''}Write model.pipe in the asset folder using separate named parts, metres and Z up. Hide construction shapes with _ prefixes. Keep the model static and match any reference. No embedded render animation.`);
    if (plan.id === 'rig') steps.push(
      'Use a single flexing chain for a banner, tail or similar prop. Give moving surfaces at least two edge rows per joint along their length, e.g. with sheet(). Leave enough clearance for the swing. This workflow cannot rig a humanoid.',
      'Write rig.json in glTF coordinates (Bob x,z,-y) with the joint origin root, parent-relative vector step, joint count, fixed part names, perpendicular bend axis, angle in degrees, phase lag per joint in radians, and loop duration. Tailor all values. Example {"root":[0.23,1.97,0],"step":[0.23,0,0],"joints":7,"fixed":["pole"],"bend":"y","angle":12,"phase":0.94,"seconds":2}.');
    if (plan.id === 'animate') steps.push(
      'Read poses.png left to right, top row first. Infer timing, contacts and arcs from the clip. Author motion.json for those Bob parts, matching the actual action, including a smooth loop where appropriate.',
      'Use glTF Y-up local transforms (Bob x,z,-y). Nodes rotate about the origin, so compensate for pivots with translations. Set loop to true on looping clips to check the seam. Use seconds starting at zero and increasing, translation/scale triples or normalized XYZW rotation quaternions. Format example only: {"name":"Hop","tracks":[{"node":"body","path":"translation","times":[0,0.45,1],"values":[[0,0,0],[0,0.3,0],[0,0,0]]}]}.');
    if (!tool) steps.push('Return the editable sources. The desktop will compile and verify them with Bob after this turn. Do not install tools or claim a successful build.');
    else {
      const flag = plan.id === 'rig' ? ' --rig' : plan.id === 'animate' ? ' --animated' : '';
      const build = `${tool} build ${JSON.stringify(dir)}${flag}`;
      steps.push(`For drafts use ${build} --quick to skip rendering.`);
      if (flag) steps.push(`After motion-only edits run ${tool} rekey ${JSON.stringify(dir)}${plan.id === 'rig' ? ' --rig' : ''} with the previous bind.glb.`);
      steps.push(`Run ${build}. Inspect preview.png and geometry checks. Fix problems and rebuild. Deliver asset.glb${flag ? ' with its playable animation' : ''}. Use the project’s normal import path and verify the result in the engine if requested. Blender is optional for conversion.`);
    }
  }
  return steps.join('\n');
}

export function worldBrief(dir, tool) {
  const path = JSON.stringify(dir);
  return [
    'Build and playtest one complete world. You own the asset review. Keep the layout, art and fixes in one task. No per-prop subtasks or human approvals. Do not buy media. Use the supplied concept if present.',
    'Inspect the project camera, style and existing gameplay. Plan a spawn, readable path, destination and one interaction. Reuse game systems and props. For large maps use the engine terrain and streaming tools, with a small repeatable set of Bob props.',
    'Work in ' + dir + '. Write parts/<id>/model.pipe for each unique solid prop, standalone Bob in metres, Z up. Use 1–128 lowercase IDs. Reuse IDs for repeats. Keep walkable ground, collisions, terrain and scripts in the engine.',
    'Write world.json with assets, placements and a playable route. Example shape {"assets":["tree"],"placements":[{"asset":"tree","at":[4,0,-2],"yaw":30,"scale":1}],"route":[[0,0],[0,-6]]}. Positions are glTF Y up (Bob x,z,-y), yaw degrees. Route is 2–256 [x,z] waypoints with 0.55 m clearance from prop footprints. Default 500000 triangles, 4096 placements maximum. Use fewer where practical.',
    tool ? 'Run ' + tool + ' spec if needed. Run ' + tool + ' world-build ' + path + ' until geometry, budget and route pass. Only changed props rebuild. Read world-report.json.' :
      'The desktop will build world.glb from your sources after the turn. If it is missing, return the sources first and defer import until the next turn. Do not claim success yet.',
    'Import world.glb into a playable level in this game. Set up terrain, collision, camera, spawn and objective. Inspect player views, traverse the route and exercise the interaction. Correct problems and retest. Keep the actual scene and required resources in the project.',
    'For Unity and Unreal write one exact named gameplay test. Reload the saved scene, drive the real player through normal controls and collision, verify each interaction and assert the final state. Never grant the reward or teleport to force a pass. Use --objective Exact.Dotted.TestName on world-review for these engines.',
    'In a local ggstore task ask the runner to build Unreal C++ before the first fork editor run with ggs-fork-editor build. After saving, run ggs-fork-editor objective <scene> <exact.dotted.test> for Unity or Unreal. For Unreal 5.9 use world-edit <file.py> or edit_world for incremental Python edits in the same task editor. Save changes explicitly. Reuse the loaded level between edits. Only changed build inputs require rebuilding and reopening. Each objective is a preview. ggstore independently checks the saved revision in a fresh editor. Fix failures in this fork until green or the runner exhausts its retry budget.',
    tool ? 'After verifying in game run ' + tool + ' world-review ' + path + ' --scene <project-relative-level> [--objective Exact.Dotted.TestName] --visual "<specific observations>" --playtest "<path, action and result>". Rerun after edits. Never invent a check.' :
      'Record world-review.json in the same folder with revision from world-report.json, scene (project-relative), sceneHash (SHA-256 of the scene), visual and playtest observations and for Unity or Unreal the exact objective test name in objective. Never invent a check.',
    'Summarize the playable outcome and unresolved blockers, not a list of props. Follow project proof and landing requirements.',
  ].join('\n');
}
