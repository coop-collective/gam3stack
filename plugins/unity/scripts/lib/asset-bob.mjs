// Use an existing Bob installation, or explicitly install the pinned upstream
// release. On Apple Silicon use QEMU as documented upstream (Bob issue 34).
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, platform, arch } from 'node:os';
import { dirname, join } from 'node:path';
import { rigBob } from './asset-rig.mjs';
import { animateBob, readBob } from './asset-motion.mjs';

const version = '0.1.9';
const checksum = '2be37de18483e1bb33d3e5256698207c286d5d75ef07cc548508a49b7e645fb5';
const image = 'gam3stack-bob-qemu:0.1.9';
const bin = join(homedir(), platform() === 'darwin' ? 'Library/Caches' : '.cache', 'gam3stack', 'bob', version, 'bob-linux-x86_64');
const native = platform() === 'linux' && arch() === 'x64';
const docker = () => ['/usr/local/bin/docker', '/opt/homebrew/bin/docker', '/Applications/Docker.app/Contents/Resources/bin/docker'].find(p => existsSync(p)) || 'docker';
const exec = promisify(execFile);

export async function setupBob() {
  if (platform() === 'win32') throw Error('Use the upstream Bob WSL installer and set BOB_BIN.');
  const response = await fetch(`https://github.com/Bndrwe/bob/releases/download/v${version}/bob-linux-x86_64`, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error(`Bob download failed (${response.status}).`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== checksum) throw Error('Unexpected Bob release checksum.');
  if (!native && arch() !== 'x64') {
    await new Promise((resolve, reject) => {
      const child = spawn(docker(), ['build', '-t', image, '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(Error('Start Docker and retry Bob setup.')));
      child.stdin.end('FROM alpine:3\nRUN apk add --no-cache qemu-x86_64\n');
    });
  } else if (!native) await exec(docker(), ['pull', '--platform', 'linux/amd64', 'alpine:3']);
  await mkdir(dirname(bin), { recursive: true });
  const temp = await mkdtemp(join(dirname(bin), 'install-'));
  try {
    await writeFile(join(temp, 'bob'), data, { mode: 0o755 });
    await rename(join(temp, 'bob'), bin);
  } finally { await rm(temp, { recursive: true, force: true }); }
  return runBob(['version']);
}

export async function runBob(args, cwd = process.cwd()) {
  let tool = process.env.BOB_BIN;
  if (!tool && existsSync(bin)) {
    tool = bin;
    if (!native) {
      tool = docker();
      // Scope the container to the asset folder. Even 'spec' needs no access to the rest of the project.
      const mount = args[0] === 'eval' ? ['-v', `${cwd}:/work`, '-w', '/work'] : [];
      const runtime = arch() === 'x64' ? ['--platform', 'linux/amd64', 'alpine:3'] : [image, 'qemu-x86_64'];
      args = ['run', '--rm', '--network', 'none', '--init', '-u', `${process.getuid()}:${process.getgid()}`,
        '-v', `${bin}:/bin/bob:ro`, ...mount, ...runtime, '/bin/bob', ...args];
    }
  }
  tool ||= existsSync(join(homedir(), '.local/bin/bob')) ? join(homedir(), '.local/bin/bob') : 'bob';
  try {
    const { stdout } = await exec(tool, args, { cwd, timeout: 300000, maxBuffer: 4 * 1024 * 1024 });
    return stdout.trim();
  } catch (e) {
    if (e.code === 'ENOENT') throw Error('Bob is missing. Run gam3 assets setup-bob or set BOB_BIN. On Mac, start Docker.');
    throw Error(`Bob failed. ${(e.stderr || e.stdout || e.message).slice(-1200)}`);
  }
}

// During motion edits keep a pristine, static source. Repeated changes never
// append accessors to the previous clip or launch the geometry renderer.
export async function rekeyBob(dir, rig = false) {
  if (rig) {
    const temp = await mkdtemp(join(dir, 'rig-'));
    try {
      const model = join(temp, 'asset.glb');
      const report = await rigBob(join(dir, 'bind.glb'), join(dir, 'rig.json'), model);
      await rename(model, join(dir, 'asset.glb'));
      return { animated: true, ...report };
    } finally { await rm(temp, { recursive: true, force: true }); }
  }
  const source = await readFile(join(dir, 'bind.glb'));
  const motion = JSON.parse(await readFile(join(dir, 'motion.json'), 'utf8'));
  const data = animateBob(source, motion);
  const temp = await mkdtemp(join(dir, 'pose-'));
  try {
    await writeFile(join(temp, 'asset.glb'), data);
    await rename(join(temp, 'asset.glb'), join(dir, 'asset.glb'));
    return { animated: true, tracks: motion.tracks.length, bytes: data.length };
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export async function buildBob(dir, animated, run = runBob, { quick = false, rig = false } = {}) {
  // Private build paths also prevent stale exports passing a failed rebuild.
  const temp = await mkdtemp(join(dir, 'build-'));
  try {
    const prefix = temp.slice(dir.length + 1);
    const report = JSON.parse(await run(['eval', '--scene', '--json', '--out', `${prefix}/asset.glb`,
      ...(quick ? [] : ['--preview', '--render', `${prefix}/preview.png`]), 'model.pipe'], dir));
    if (!report.ok || !Object.keys(report.parts || {}).length) throw Error(`Bob found no valid geometry. ${JSON.stringify(report).slice(0, 1200)}`);
    const model = join(temp, 'asset.glb');
    const data = await readFile(model);
    readBob(data);
    let rigReport;
    if (rig) {
      const bind = join(temp, 'bind.glb');
      await rename(model, bind);
      rigReport = await rigBob(bind, join(dir, 'rig.json'), model);
    } else if (animated) {
      await writeFile(model, animateBob(data, JSON.parse(await readFile(join(dir, 'motion.json'), 'utf8'))));
      await writeFile(join(temp, 'bind.glb'), data);
    }
    for (const file of [...(quick ? [] : ['preview.png']), ...(animated || rig ? ['bind.glb'] : []), 'asset.glb']) await rename(join(temp, file), join(dir, file));
    return { parts: report.parts, warnings: report.warnings || [], animated: animated || rig, ...rigReport };
  } finally { await rm(temp, { recursive: true, force: true }); }
}
