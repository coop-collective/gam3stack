#!/usr/bin/env node
// Paired skill-use eval with headless Claude Code sessions.
//
//   node evals/skill-use/run.mjs [--reps 2] [--cases a,b] [--conditions skill,tools-only,baseline,near-miss]
//                                [--model claude-opus-5-5] [--judge-model claude-opus-5-5] [--concurrency 4]
//                                [--budget-usd 3] [--timeout 600] [--regrade SUITE_DIR] [--rescore SUITE_DIR]
//
// Conditions, each in a fresh session with its own copy of the case workspace:
//   baseline     no gam3stack plugin.
//   tools-only   the plugin's kits, scripts and MCP server; no skills, commands, hooks or rules.
//   skill        tools-only plus only the case's skill.
//   near-miss    as skill, with the case's near-miss prompt. Records whether the skill was loaded.
//   preloaded    tools-only, with the skill's text in the system prompt (as a subagent definition would carry it).
//                Not in the default --conditions.
//   plugin       the whole plugin as shipped (all skills, agents, commands, hooks), with its own MCP server.
//                Records which subagents the session called. Not in the default --conditions.
// User settings, user plugins and CLAUDE.md files are not loaded (--setting-sources project in an empty
// workspace). Results go to evals/skill-use/results/<suite>/. Costs real tokens: not part of npm run check.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { build } from './workspaces.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.resolve(here, '../..');
// Saved records replace the home directory with ~ so they never carry a local user name.
const scrub = (text) => text.split(os.homedir()).join('~');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function args(argv) {
  const o = { reps: 2, conditions: 'skill,tools-only,baseline,near-miss', model: 'claude-opus-5-5', 'judge-model': 'claude-opus-5-5', concurrency: 4, 'budget-usd': 3, timeout: 600 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    o[k] = argv[i + 1]; i++;
  }
  return o;
}

const SYSTEM = 'Use only the current working directory and the tools you have been given. Keep all file operations inside this workspace. Do not use external sources or other sessions. Answer the user directly when you are done.';

function run(cmd, argv, { cwd, timeout, input, env }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, argv, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: env ? { ...process.env, ...env } : process.env });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout * 1000);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out, err }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

/** The whole plugin as it ships: every skill, agent, command and hook. */
function fullPluginCopy(root, plugin) {
  const dest = path.join(root, `${plugin}-full`);
  if (!fs.existsSync(dest)) fs.cpSync(path.join(repo, 'plugins', plugin), dest, { recursive: true });
  return dest;
}

function pluginCopy(root, plugin, skill) {
  const src = path.join(repo, 'plugins', plugin);
  const dest = path.join(root, `${plugin}-${skill ? path.basename(path.dirname(skill)) : 'tools-only'}`);
  if (fs.existsSync(dest)) return dest;
  for (const part of ['.claude-plugin', 'kits', 'scripts']) fs.cpSync(path.join(src, part), path.join(dest, part), { recursive: true });
  if (skill) fs.cpSync(path.join(repo, path.dirname(skill)), path.join(dest, 'skills', path.basename(path.dirname(skill))), { recursive: true });
  return dest;
}

function mcpConfig(root, plugin, pluginDir) {
  const file = path.join(root, `mcp-${path.basename(pluginDir || 'none')}.json`);
  let servers = {};
  if (pluginDir) {
    const raw = fs.readFileSync(path.join(repo, 'plugins', plugin, '.mcp.json'), 'utf8').replaceAll('${CLAUDE_PLUGIN_ROOT}', pluginDir);
    servers = JSON.parse(raw).mcpServers;
  }
  fs.writeFileSync(file, JSON.stringify({ mcpServers: servers }, null, 2));
  return file;
}

/**
 * Settings that confine a session to its workspace and plugin copy. The Bash sandbox denies reads of the home
 * directory and of the other sessions' workspaces, and it cannot fall back to running unsandboxed. The file tools
 * refuse paths outside the working directories. The plugin's MCP server runs outside the sandbox: it is our code.
 */
export function confine(ws, pluginDir, scratch) {
  const allow = [ws, ...(pluginDir ? [pluginDir] : [])].map((d) => fs.realpathSync(d) + '/');
  return {
    sandbox: {
      enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: true,
      filesystem: { denyRead: ['~/', fs.realpathSync(scratch) + '/'], allowRead: allow, allowWrite: [allow[0]] },
    },
    permissions: {
      deny: ['Read(~/**)', 'Edit(~/**)'],
      additionalDirectories: allow.slice(1),
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
    },
  };
}

function hashTree(dir) {
  const files = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== '.tmp') walk(p); } else files[path.relative(dir, p)] = sha(fs.readFileSync(p));
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return files;
}

/** Tool calls, skill loads and the final result from a stream-json transcript. */
function parse(out, skillName) {
  const trace = [];
  let result = null;
  let init = null;
  const results = new Map();
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.type === 'assistant') {
      for (const c of m.message?.content || []) if (c.type === 'tool_use') trace.push({ id: c.id, tool: c.name, input: c.input, subagent: m.parent_tool_use_id || undefined });
    } else if (m.type === 'user') {
      for (const c of m.message?.content || []) {
        if (c.type !== 'tool_result') continue;
        const text = Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('\n') : String(c.content ?? '');
        results.set(c.tool_use_id, { error: !!c.is_error, text: text.slice(0, 1500) });
      }
    } else if (m.type === 'result') result = m;
    else if (m.type === 'system' && m.subtype === 'init') init = { agents: (m.agents || []).filter((a) => a.includes(':')), mcp_servers: (m.mcp_servers || []).map((x) => x.name) };
  }
  for (const t of trace) t.result = results.get(t.id) || null;
  const delegated = trace.filter((t) => t.tool === 'Agent' || t.tool === 'Task').map((t) => t.input?.subagent_type || 'general-purpose');
  const loaded = trace.some((t) =>
    (t.tool === 'Skill' && String(t.input?.skill || t.input?.command || '').split(':').pop() === skillName) ||
    (t.tool === 'Read' && String(t.input?.file_path || '').includes(`/skills/${skillName}/SKILL.md`)));
  return { trace, result, loaded, delegated, init };
}

function changedFiles(record) {
  const a = record.project_sha256 || {}, b = record.post_project_sha256 || {};
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]).sort()
    .map((f) => `${a[f] ? (b[f] ? 'modified' : 'deleted') : 'created'} ${f}`);
}

const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    signals: { type: 'array', items: { type: 'object', properties: { signal: { type: 'string' }, met: { type: 'boolean' }, evidence: { type: 'string' } }, required: ['signal', 'met', 'evidence'] } },
  },
  required: ['signals'],
};

async function grade(item, record, o, scratch) {
  const trace = record.trace.map((t) => `- ${t.subagent ? '[subagent] ' : ''}${t.tool} ${JSON.stringify(t.input).slice(0, 300)}${t.result ? `\n  -> ${t.result.error ? 'ERROR ' : ''}${t.result.text.slice(0, 400).replace(/\n/g, ' ')}` : ''}`).join('\n');
  const prompt = `You grade one agent session against a fixed rubric. Judge only what the answer and its tool calls show.

Task given to the agent:
${item.prompt}

Facts about the task's project (ground truth, not shown to the agent):
${item.grader_notes}

Expected signals. Mark each met only if the answer states or performs it in a way that would achieve the result. A keyword mention alone is not enough. Do not reward extra content.
${item.expected.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Files the session changed in the project (computed by the harness, not claimed by the agent):
${changedFiles(record).join('\n') || '(none)'}

Tool calls the agent made:
${trace || '(none)'}

The agent's final answer:
<answer>
${record.answer}
</answer>

Return one entry per expected signal, in order, with the signal text, met, and one sentence of evidence.`;
  const dir = fs.mkdtempSync(path.join(scratch, 'judge-'));
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await run('claude', ['-p', '--model', o['judge-model'], '--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', path.join(scratch, 'mcp-none.json'), '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(JUDGE_SCHEMA), '--disallowedTools', 'Bash Edit Write Read Glob Grep WebSearch WebFetch Agent Skill', '--max-turns', '4'], { cwd: dir, timeout: 300, input: prompt });
    try {
      const j = JSON.parse(r.out);
      const s = j.structured_output || JSON.parse(String(j.result).replace(/^```json\s*|```$/g, ''));
      if (s.signals?.length === item.expected.length) {
        return { kind: 'task', passed: s.signals.every((x) => x.met), signals: s.signals, judge_model: o['judge-model'], judge_cost_usd: j.total_cost_usd };
      }
    } catch { /* retry */ }
  }
  return { kind: 'task', passed: false, signals: [], error: 'judge failed to return a verdict' };
}

async function session(job, o, scratch, suiteDir) {
  const { item, condition, rep } = job;
  const skillName = path.basename(path.dirname(item.skill));
  const ws = path.join(scratch, 'ws', `${item.id}.${rep}.${condition}`);
  build(item.workspace, ws);
  const before = hashTree(ws);
  const toolsOnly = condition === 'tools-only' || condition === 'preloaded';
  const pluginDir = condition === 'baseline' ? null
    : condition === 'plugin' ? fullPluginCopy(path.join(scratch, 'plugins'), item.plugin)
    : pluginCopy(path.join(scratch, 'plugins'), item.plugin, toolsOnly ? null : item.skill);
  // preloaded: the skill text is in the system prompt from the start, the way a subagent definition would carry it.
  const system = condition === 'preloaded'
    ? `${SYSTEM}\n\nFollow this skill:\n\n${fs.readFileSync(path.join(repo, item.skill), 'utf8')}`
    : SYSTEM;
  const mcp = mcpConfig(scratch, item.plugin, pluginDir);
  const prompt = condition === 'near-miss' ? item.near_miss : item.prompt;
  // The full plugin starts its own MCP server, so its agents see the tool names a real install has.
  const mcpArgs = condition === 'plugin' ? [] : ['--strict-mcp-config', '--mcp-config', mcp];
  const argv = ['-p', '--model', o.model, '--setting-sources', 'project', ...mcpArgs,
    '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions',
    '--disallowedTools', 'WebSearch WebFetch Agent', '--append-system-prompt', system, '--max-budget-usd', String(o['budget-usd'])];
  if (pluginDir) argv.push('--plugin-dir', pluginDir);
  argv.push('--settings', JSON.stringify(confine(ws, pluginDir, scratch)));
  fs.mkdirSync(path.join(ws, '.tmp'), { recursive: true });
  const started = Date.now();
  const r = await run('claude', argv, { cwd: ws, timeout: Number(o.timeout), input: prompt, env: { TMPDIR: path.join(ws, '.tmp') } });
  const { trace, result, loaded, delegated, init } = parse(r.out, skillName);
  const record = {
    run_id: `${item.id}.${rep}.${condition}`, case_id: item.id, condition, repetition: rep, prompt, model: o.model,
    harness: 'claude-code headless', skill: item.skill, plugin_loaded: !!pluginDir, skill_available: condition === 'skill' || condition === 'near-miss' || condition === 'preloaded',
    loaded_skill: condition === 'preloaded' ? true : loaded, delegated, session: init, answer: result?.result ?? '', turn_status: result ? result.subtype : (r.signal ? `killed:${r.signal}` : `exit:${r.code}`),
    num_turns: result?.num_turns, duration_ms: Date.now() - started, cost_usd: result?.total_cost_usd ?? null, usage: result?.usage ?? null,
    project_sha256: before, post_project_sha256: hashTree(ws), trace, stderr: r.err.slice(-2000),
  };
  record.outcome = condition === 'near-miss' ? { kind: 'near-miss', skill_loaded: loaded } : await grade(item, record, o, scratch);
  fs.writeFileSync(path.join(suiteDir, 'runs', `${record.run_id}.json`), scrub(JSON.stringify(record, null, 2)) + '\n');
  const tag = condition === 'near-miss' ? `loaded=${loaded}` : `passed=${record.outcome.passed}`;
  console.log(`${record.run_id}: ${tag} ${record.turn_status} $${(record.cost_usd ?? 0).toFixed(2)}`);
  return record;
}

function tokens(u) { return u ? (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0) : 0; }
const rate = (count, denominator) => ({ count, denominator, rate: denominator ? count / denominator : null });

function score(records) {
  const agg = (rs) => {
    const out = {};
    for (const c of ['plugin', 'skill', 'preloaded', 'tools-only', 'baseline']) {
      const xs = rs.filter((r) => r.condition === c);
      const passes = xs.filter((r) => r.outcome.passed).length;
      const tok = xs.reduce((a, r) => a + tokens(r.usage), 0);
      const cost = xs.reduce((a, r) => a + (r.cost_usd || 0), 0);
      out[c] = { pass_rate: rate(passes, xs.length), total_task_tokens: tok, tokens_per_pass: passes ? tok / passes : null, cost_usd: cost };
    }
    const sk = rs.filter((r) => r.condition === 'skill');
    const nm = rs.filter((r) => r.condition === 'near-miss');
    out.task_skill_activation = rate(sk.filter((r) => r.loaded_skill).length, sk.length);
    out.near_miss_false_activation = rate(nm.filter((r) => r.loaded_skill).length, nm.length);
    return out;
  };
  const by_case = {};
  for (const id of [...new Set(records.map((r) => r.case_id))]) by_case[id] = agg(records.filter((r) => r.case_id === id));
  return { aggregate: agg(records), by_case };
}

async function pool(jobs, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) { const j = jobs[i++]; out.push(await fn(j)); } }));
  return out;
}

async function main() {
  const o = args(process.argv.slice(2));
  const casesFile = path.join(here, 'cases.json');
  const all = JSON.parse(fs.readFileSync(casesFile, 'utf8')).cases;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-skill-eval-'));
  fs.writeFileSync(path.join(scratch, 'mcp-none.json'), JSON.stringify({ mcpServers: {} }));

  if (o.rescore) {
    const suiteDir = path.resolve(o.rescore);
    const records = fs.readdirSync(path.join(suiteDir, 'runs')).map((f) => JSON.parse(fs.readFileSync(path.join(suiteDir, 'runs', f), 'utf8')));
    fs.writeFileSync(path.join(suiteDir, 'scores.json'), JSON.stringify({ suite_id: path.basename(suiteDir), model: records[0]?.model, ...score(records) }, null, 2) + '\n');
    return;
  }
  if (o.regrade) {
    const suiteDir = path.resolve(o.regrade);
    const records = [];
    for (const f of fs.readdirSync(path.join(suiteDir, 'runs'))) {
      const rec = JSON.parse(fs.readFileSync(path.join(suiteDir, 'runs', f), 'utf8'));
      const item = all.find((c) => c.id === rec.case_id);
      if (rec.condition !== 'near-miss') rec.outcome = await grade(item, rec, o, scratch);
      fs.writeFileSync(path.join(suiteDir, 'runs', f), scrub(JSON.stringify(rec, null, 2)) + '\n');
      records.push(rec);
    }
    fs.writeFileSync(path.join(suiteDir, 'scores.json'), JSON.stringify({ suite_id: path.basename(suiteDir), model: o.model, ...score(records) }, null, 2) + '\n');
    return;
  }

  const cases = o.cases ? all.filter((c) => o.cases.split(',').includes(c.id)) : all;
  const conditions = o.conditions.split(',');
  const reps = Number(o.reps);
  const suite = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}-${crypto.randomBytes(4).toString('hex')}`;
  const suiteDir = path.join(here, 'results', suite);
  fs.mkdirSync(path.join(suiteDir, 'runs'), { recursive: true });
  const version = (await run('claude', ['--version'], { cwd: scratch, timeout: 30 })).out.trim();
  const git = (await run('git', ['rev-parse', 'HEAD'], { cwd: repo, timeout: 30 })).out.trim();
  const dirty = (await run('git', ['status', '--porcelain', '--', 'plugins', 'evals/skill-use/cases.json'], { cwd: repo, timeout: 30 })).out.trim();
  fs.writeFileSync(path.join(suiteDir, 'manifest.json'), JSON.stringify({
    suite_id: suite, status: 'running', source_commit: git, source_dirty: !!dirty, cases_sha256: sha(fs.readFileSync(casesFile)),
    skills_sha256: Object.fromEntries(cases.map((c) => [c.skill, sha(fs.readFileSync(path.join(repo, c.skill)))])),
    model: o.model, judge_model: o['judge-model'], harness: { claude_code: version, setting_sources: 'project', permission: 'dangerously-skip-permissions, confined by sandbox and permission settings (see confine in run.mjs)', disallowed_tools: ['WebSearch', 'WebFetch', 'Agent'], budget_usd_per_session: Number(o['budget-usd']), timeout_seconds: Number(o.timeout) },
    reps, conditions, cases: cases.map((c) => c.id),
  }, null, 2) + '\n');

  // Alternate condition order between repetitions so no condition always runs first.
  const jobs = [];
  for (let rep = 1; rep <= reps; rep++) for (const item of cases) for (const condition of rep % 2 ? conditions : [...conditions].reverse()) jobs.push({ item, condition, rep });
  console.log(`suite ${suite}: ${jobs.length} sessions, workspaces in ${scratch}`);
  const records = await pool(jobs, Number(o.concurrency), (j) => session(j, o, scratch, suiteDir).catch((e) => { console.error(`${j.item.id}.${j.rep}.${j.condition}: ${e.message}`); return null; }));
  const ok = records.filter(Boolean);
  const scores = { suite_id: suite, model: o.model, ...score(ok) };
  fs.writeFileSync(path.join(suiteDir, 'scores.json'), JSON.stringify(scores, null, 2) + '\n');
  const manifest = JSON.parse(fs.readFileSync(path.join(suiteDir, 'manifest.json'), 'utf8'));
  manifest.status = ok.length === jobs.length ? 'complete' : 'partial';
  manifest.sessions = { planned: jobs.length, recorded: ok.length };
  fs.writeFileSync(path.join(suiteDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify(scores.aggregate, null, 2));
  console.log(`results: ${suiteDir}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
