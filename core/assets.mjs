import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseAsset, workflows, tiers } from './asset-plan.mjs';
import { buildBob, rekeyBob, runBob, setupBob } from './asset-bob.mjs';
import { buildWorld, recordReview } from './asset-world.mjs';
import { setupRig } from './asset-rig.mjs';
import { authorBrief, prepareAsset, quoteAsset } from './asset-workflow.mjs';

// Forward only structured fork operations. The runner selects the active
// task and owns the slot, native MCP session and clean verification.
export function worldEditorArgs(action, args, env) {
  if (!env.GGSTORE_TASK || !env.GGSTORE_TASKS_TOKEN_FILE)
    throw Error('Run this command in a local ggstore world task. Outside ggstore use your engine’s build and test commands.');
  if (action === 'world-test' && args.length === 2) return ['objective', ...args];
  if (action === 'world-prepare' && !args.length) return ['build'];
  if (action === 'world-edit') {
    if (env.GGSTORE_ENGINE !== 'unreal' || env.GGSTORE_WORLD_TURN !== '1')
      throw Error('world-edit requires a local ggstore Unreal world turn.');
    if ((args.length === 1 && !args[0].startsWith('-') && args[0].endsWith('.py')) ||
        (args.length === 2 && args[0] === '-c' && args[1].trim())) return ['py', ...args];
  }
  throw Error('Use world-prepare, world-edit <file.py> | -c "code", or world-test <scene> <exact.dotted.test>.');
}

export async function assets(argv) {
  const [action, ...args] = argv;
  if (['world-prepare', 'world-edit', 'world-test'].includes(action)) {
    return execFileSync('ggs-fork-editor', worldEditorArgs(action, args, process.env), { stdio: 'inherit' });
  }
  if (action === 'world-build' || action === 'world-review') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: action === 'world-build' ? {} : {
      scene: { type: 'string' }, objective: { type: 'string' }, visual: { type: 'string' }, playtest: { type: 'string' },
    } });
    if (positionals.length !== 1) throw Error('Supply one world directory.');
    const result = action === 'world-build' ? await buildWorld(positionals[0]) : await recordReview(positionals[0], values);
    return console.log(JSON.stringify(result, null, 2));
  }
  if (action === 'setup-rig') return console.log(await setupRig());
  if (action === 'setup-bob') return console.log(await setupBob());
  if (action === 'spec') return console.log(await runBob(['spec', ...args]));
  if (action === 'rekey' && args[0]) return console.log(JSON.stringify(await rekeyBob(resolve(args[0]), args.includes('--rig')), null, 2));
  if (action === 'build' && args[0]) return console.log(JSON.stringify(await buildBob(resolve(args[0]), args.includes('--animated'), runBob, { quick: args.includes('--quick'), rig: args.includes('--rig') }), null, 2));
  const settings = join(process.cwd(), '.gam3', 'asset-tier');
  if (action === 'default') {
    if (!tiers.some(t => t.id === args[0])) throw Error('Set default to cheapest, seedream or nano-banana.');
    await mkdir(dirname(settings), { recursive: true });
    await writeFile(settings, args[0] + '\n');
    return console.log(`Default concept tier set to ${args[0]}.`);
  }
  const preferred = await readFile(settings, 'utf8').then(s => s.trim(), () => 'cheapest');
  if (!action || action === 'list') {
    console.log(`Concept default · ${preferred}`);
    for (const w of workflows) console.log(`/${w.id}  ${w.steps.join(' → ')}`);
    console.log('Use gam3 assets /command "brief" [--out DIR] [--tier cheapest|seedream|nano-banana] [--resolution 480p|720p] [--reference FILE] [--apply]');
    return;
  }
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    tier: { type: 'string' }, resolution: { type: 'string' }, reference: { type: 'string' }, out: { type: 'string' }, apply: { type: 'boolean' },
  } });
  const reference = values.reference && { path: resolve(values.reference), name: basename(values.reference) };
  const command = [action.startsWith('/') ? action : '/' + action, values.tier && `--tier ${values.tier}`,
    values.resolution && `--resolution ${values.resolution}`, reference && '--from 1.1', '--', ...positionals].filter(Boolean).join(' ');
  const plan = parseAsset(command, preferred);
  if (!plan) throw Error('Unknown asset workflow. Run gam3 assets list.');
  const dir = values.out || join('Art', 'Generated', plan.id);
  if (!values.apply) {
    const requests = await quoteAsset(plan);
    console.log(JSON.stringify({ workflow: plan.title, dir, requests: requests.map(r => ({ model: r.body.model,
      estimateUSD: r.estimate ?? 'variable (tokens)', label: r.label })), next: 'Add --apply to start this workflow.' }, null, 2));
    return;
  }
  await mkdir(dirname(dir), { recursive: true });
  const files = await prepareAsset(plan, dir, { reference, progress: console.log });
  console.log(JSON.stringify(files, null, 2));
  console.log(authorBrief(plan, dir, files, `node ${JSON.stringify(fileURLToPath(import.meta.url))}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assets(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
}
