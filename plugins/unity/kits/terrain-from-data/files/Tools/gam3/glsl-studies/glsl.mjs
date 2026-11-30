// Evaluate `height(vec2)` from a GLSL ES 3.00 terrain study (gokayfem/glsl-studies).
// Only the subset those height functions use: floats, vec2/vec3, mat2, the usual math,
// if/for, and constructors. The fragment `main()` is never run.
const TYPES = new Set(['float', 'int', 'vec2', 'vec3', 'mat2', 'bool', 'void']);
const TWO = new Set(['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=']);

export class Vec2 {
  constructor(x = 0, y = 0) { this.x = +x; this.y = +y; }
}
export class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = +x; this.y = +y; this.z = +z; }
}
export class Mat2 {
  // column-major: columns (a,b) and (c,d)
  constructor(a, b, c, d) { this.a = +a; this.b = +b; this.c = +c; this.d = +d; }
}

const isVec2 = (v) => v instanceof Vec2;
const isVec3 = (v) => v instanceof Vec3;
const isMat2 = (v) => v instanceof Mat2;
const isNum = (v) => typeof v === 'number';

function comps(v) {
  if (isNum(v)) return [v];
  if (isVec2(v)) return [v.x, v.y];
  if (isVec3(v)) return [v.x, v.y, v.z];
  throw new Error(`not a vector: ${v}`);
}
function fromComps(n, c) {
  if (n === 1) return c[0];
  if (n === 2) return new Vec2(c[0], c[1]);
  if (n === 3) return new Vec3(c[0], c[1], c[2]);
  throw new Error(`bad component count ${n}`);
}
function map1(v, fn) { return fromComps(comps(v).length, comps(v).map(fn)); }
function map2(a, b, fn) {
  if (isNum(a) && !isNum(b)) return map1(b, (x) => fn(a, x));
  if (!isNum(a) && isNum(b)) return map1(a, (x) => fn(x, b));
  const ca = comps(a), cb = comps(b);
  if (ca.length !== cb.length) throw new Error('component mismatch');
  return fromComps(ca.length, ca.map((x, i) => fn(x, cb[i])));
}

function swizzleGet(v, s) {
  const src = isNum(v) ? { x: v, r: v } : v;
  const out = [];
  for (const ch of s) {
    if (ch === 'x' || ch === 'r' || ch === 's') out.push(src.x);
    else if (ch === 'y' || ch === 'g' || ch === 't') out.push(src.y);
    else if (ch === 'z' || ch === 'b' || ch === 'p') out.push(src.z);
    else throw new Error(`bad swizzle '${s}'`);
  }
  return fromComps(out.length, out);
}

function fract(x) { return x - Math.floor(x); }
function mix(a, b, t) {
  if (isNum(t)) return map2(a, b, (x, y) => x * (1 - t) + y * t);
  return map2(a, map2(b, t, (y, u) => y * u), (x, y) => x + y); // unused path
}
function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const BUILTIN = {
  abs: (x) => map1(x, Math.abs),
  sign: (x) => map1(x, Math.sign),
  floor: (x) => map1(x, Math.floor),
  ceil: (x) => map1(x, Math.ceil),
  fract: (x) => map1(x, fract),
  sin: (x) => map1(x, Math.sin),
  cos: (x) => map1(x, Math.cos),
  tan: (x) => map1(x, Math.tan),
  exp: (x) => map1(x, Math.exp),
  sqrt: (x) => map1(x, Math.sqrt),
  inversesqrt: (x) => map1(x, (n) => 1 / Math.sqrt(n)),
  pow: (a, b) => (isNum(a) && isNum(b) ? a ** b : map2(a, b, (x, y) => x ** y)),
  min: (a, b) => (isNum(a) && isNum(b) ? Math.min(a, b) : map2(a, b, Math.min)),
  max: (a, b) => (isNum(a) && isNum(b) ? Math.max(a, b) : map2(a, b, Math.max)),
  clamp: (x, lo, hi) => (isNum(x) ? Math.min(hi, Math.max(lo, x)) : map1(x, (n) => Math.min(hi, Math.max(lo, n)))),
  mix: (a, b, t) => mix(a, b, t),
  step: (edge, x) => (isNum(edge) && isNum(x) ? (x < edge ? 0 : 1) : map2(x, edge, (n, e) => (n < e ? 0 : 1))),
  smoothstep: (a, b, x) => (isNum(x) ? smoothstep(a, b, x) : map1(x, (n) => smoothstep(a, b, n))),
  mod: (a, b) => (isNum(a) && isNum(b) ? a - b * Math.floor(a / b) : map2(a, b, (x, y) => x - y * Math.floor(x / y))),
  length: (v) => {
    const c = comps(v);
    return Math.hypot(...c);
  },
  distance: (a, b) => BUILTIN.length(map2(a, b, (x, y) => x - y)),
  dot: (a, b) => comps(a).reduce((s, x, i) => s + x * comps(b)[i], 0),
  normalize: (v) => {
    const len = BUILTIN.length(v);
    return map1(v, (x) => x / (len || 1));
  },
  float: (x) => +comps(x)[0],
  int: (x) => Math.trunc(+comps(x)[0]),
  bool: (x) => !!x,
  vec2: (...a) => {
    if (a.length === 1 && isNum(a[0])) return new Vec2(a[0], a[0]);
    if (a.length === 1 && isVec2(a[0])) return new Vec2(a[0].x, a[0].y);
    if (a.length === 2) return new Vec2(+comps(a[0])[0], +comps(a[1])[0]);
    throw new Error(`vec2() wants 1 or 2 args, got ${a.length}`);
  },
  vec3: (...a) => {
    if (a.length === 1 && isNum(a[0])) return new Vec3(a[0], a[0], a[0]);
    if (a.length === 1 && isVec3(a[0])) return new Vec3(a[0].x, a[0].y, a[0].z);
    if (a.length === 3) return new Vec3(+comps(a[0])[0], +comps(a[1])[0], +comps(a[2])[0]);
    if (a.length === 2 && isVec2(a[0]) && isNum(a[1])) return new Vec3(a[0].x, a[0].y, a[1]);
    throw new Error(`vec3() wants 1 or 3 args, got ${a.length}`);
  },
  mat2: (...a) => {
    if (a.length === 4) return new Mat2(a[0], a[1], a[2], a[3]);
    throw new Error(`mat2() wants 4 args, got ${a.length}`);
  },
};

function mul(a, b) {
  if (isMat2(a) && isVec2(b)) return new Vec2(a.a * b.x + a.c * b.y, a.b * b.x + a.d * b.y);
  if (isVec2(a) && isMat2(b)) return new Vec2(a.x * b.a + a.y * b.b, a.x * b.c + a.y * b.d);
  if (isMat2(a) && isNum(b)) return new Mat2(a.a * b, a.b * b, a.c * b, a.d * b);
  if (isNum(a) && isMat2(b)) return mul(b, a);
  if (isNum(a) && isNum(b)) return a * b;
  return map2(a, b, (x, y) => x * y);
}
function add(a, b) {
  if (isNum(a) && isNum(b)) return a + b;
  return map2(a, b, (x, y) => x + y);
}
function sub(a, b) {
  if (isNum(a) && isNum(b)) return a - b;
  return map2(a, b, (x, y) => x - y);
}
function div(a, b) {
  if (isNum(a) && isNum(b)) return a / b;
  return map2(a, b, (x, y) => x / y);
}

function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += src[i] === '\n' ? '\n' : '';
      continue;
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i++;
      continue;
    }
    out += src[i];
  }
  return out;
}

function extractHeightSource(src) {
  const text = stripComments(src).replace(/^\s*#.*$/gm, '').replace(/^\s*(precision|uniform|out)\b.*;\s*$/gm, '');
  const re = /\bfloat\s+height\s*\(/g;
  let m, last;
  while ((m = re.exec(text))) last = m;
  if (!last) throw new Error('no float height(...) in shader');
  let i = last.index;
  while (i < text.length && text[i] !== '{') i++;
  if (text[i] !== '{') throw new Error('height() has no body');
  let depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return text.slice(0, i + 1);
    }
  }
  throw new Error('unclosed height()');
}

function tokenize(src) {
  const tokens = [];
  let i = 0, line = 1, col = 1;
  const push = (kind, value, l, c) => tokens.push({ kind, value, line: l, col: c });
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') { line++; col = 1; i++; continue; }
    if (ch <= ' ') { col++; i++; continue; }
    const l = line, c = col;
    const two = src.slice(i, i + 2);
    if (TWO.has(two)) { push('op', two, l, c); i += 2; col += 2; continue; }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      const w = src.slice(i, j);
      push(TYPES.has(w) || w === 'const' || w === 'return' || w === 'if' || w === 'else' || w === 'for' || w === 'true' || w === 'false' || w === 'inout' || w === 'in' || w === 'out' ? 'kw' : 'id', w, l, c);
      col += j - i; i = j; continue;
    }
    if (ch === '.' && /\d/.test(src[i + 1]) || /\d/.test(ch)) {
      const m = /^(?:\d+\.\d*|\.\d+|\d+)/.exec(src.slice(i));
      const raw = m[0];
      push('num', parseFloat(raw), l, c);
      col += raw.length; i += raw.length; continue;
    }
    push('op', ch, l, c); i++; col++;
  }
  push('eof', '', line, col);
  return tokens;
}

class Parser {
  constructor(tokens) { this.t = tokens; this.i = 0; }
  peek() { return this.t[this.i]; }
  at(kind, value) { const p = this.peek(); return p.kind === kind && (value === undefined || p.value === value); }
  eat() { return this.t[this.i++]; }
  expect(kind, value) {
    const p = this.peek();
    if (p.kind !== kind || (value !== undefined && p.value !== value)) {
      throw new Error(`glsl:${p.line}:${p.col}: expected ${value || kind}, got ${p.value}`);
    }
    return this.eat();
  }
  parseProgram() {
    const body = [];
    while (!this.at('eof')) body.push(this.parseTop());
    return { kind: 'program', body };
  }
  parseTop() {
    const isConst = this.at('kw', 'const');
    if (isConst) this.eat();
    if (!this.at('kw') || !TYPES.has(this.peek().value)) {
      throw new Error(`glsl:${this.peek().line}: expected type, got ${this.peek().value}`);
    }
    const type = this.eat().value;
    const name = this.expect('id').value;
    if (this.at('op', '(')) return this.parseFunction(type, name);
    return this.parseDeclRest(type, name, isConst);
  }
  parseFunction(type, name) {
    this.expect('op', '(');
    const params = [];
    if (!this.at('op', ')')) {
      while (true) {
        if (this.at('kw', 'in') || this.at('kw', 'out') || this.at('kw', 'inout')) this.eat();
        const pt = this.expect('kw').value;
        const pn = this.expect('id').value;
        params.push({ type: pt, name: pn });
        if (this.at('op', ',')) { this.eat(); continue; }
        break;
      }
    }
    this.expect('op', ')');
    const body = this.parseBlock();
    return { kind: 'fn', type, name, params, body };
  }
  parseDeclRest(type, first, isConst) {
    const names = [{ name: first, init: this.at('op', '=') ? (this.eat(), this.parseExpr()) : null }];
    while (this.at('op', ',')) {
      this.eat();
      const name = this.expect('id').value;
      const init = this.at('op', '=') ? (this.eat(), this.parseExpr()) : null;
      names.push({ name, init });
    }
    this.expect('op', ';');
    return { kind: 'decl', type, const: isConst, names };
  }
  parseBlock() {
    this.expect('op', '{');
    const stmts = [];
    while (!this.at('op', '}')) stmts.push(this.parseStmt());
    this.expect('op', '}');
    return { kind: 'block', stmts };
  }
  parseStmt() {
    if (this.at('op', '{')) return this.parseBlock();
    if (this.at('kw', 'return')) {
      this.eat();
      const expr = this.at('op', ';') ? null : this.parseExpr();
      this.expect('op', ';');
      return { kind: 'return', expr };
    }
    if (this.at('kw', 'if')) {
      this.eat();
      this.expect('op', '(');
      const cond = this.parseExpr();
      this.expect('op', ')');
      const then = this.parseStmt();
      const els = this.at('kw', 'else') ? (this.eat(), this.parseStmt()) : null;
      return { kind: 'if', cond, then, els };
    }
    if (this.at('kw', 'for')) {
      this.eat();
      this.expect('op', '(');
      let init = null;
      if (this.at('kw') && TYPES.has(this.peek().value)) {
        const type = this.eat().value;
        const name = this.expect('id').value;
        init = this.parseDeclRest(type, name, false);
      } else if (!this.at('op', ';')) {
        init = { kind: 'expr', expr: this.parseExpr() };
        this.expect('op', ';');
      } else this.expect('op', ';');
      const cond = this.at('op', ';') ? { kind: 'num', value: 1 } : this.parseExpr();
      this.expect('op', ';');
      const inc = this.at('op', ')') ? null : this.parseExpr();
      this.expect('op', ')');
      const body = this.parseStmt();
      return { kind: 'for', init, cond, inc, body };
    }
    if (this.at('kw', 'const') || (this.at('kw') && TYPES.has(this.peek().value))) {
      const isConst = this.at('kw', 'const');
      if (isConst) this.eat();
      const type = this.expect('kw').value;
      const name = this.expect('id').value;
      return this.parseDeclRest(type, name, isConst);
    }
    const expr = this.parseExpr();
    this.expect('op', ';');
    return { kind: 'expr', expr };
  }
  parseExpr() { return this.parseAssign(); }
  parseAssign() {
    const left = this.parseTernary();
    if (this.at('op', '=') || this.at('op', '+=') || this.at('op', '-=') || this.at('op', '*=') || this.at('op', '/=')) {
      const op = this.eat().value;
      return { kind: 'assign', op, left, right: this.parseAssign() };
    }
    return left;
  }
  parseTernary() {
    const cond = this.parseOr();
    if (!this.at('op', '?')) return cond;
    this.eat();
    const a = this.parseExpr();
    this.expect('op', ':');
    return { kind: 'ternary', cond, a, b: this.parseTernary() };
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.at('op', '||')) { this.eat(); left = { kind: 'bin', op: '||', left, right: this.parseAnd() }; }
    return left;
  }
  parseAnd() {
    let left = this.parseEq();
    while (this.at('op', '&&')) { this.eat(); left = { kind: 'bin', op: '&&', left, right: this.parseEq() }; }
    return left;
  }
  parseEq() {
    let left = this.parseRel();
    while (this.at('op', '==') || this.at('op', '!=')) {
      const op = this.eat().value;
      left = { kind: 'bin', op, left, right: this.parseRel() };
    }
    return left;
  }
  parseRel() {
    let left = this.parseAdd();
    while (this.at('op', '<') || this.at('op', '>') || this.at('op', '<=') || this.at('op', '>=')) {
      const op = this.eat().value;
      left = { kind: 'bin', op, left, right: this.parseAdd() };
    }
    return left;
  }
  parseAdd() {
    let left = this.parseMul();
    while (this.at('op', '+') || this.at('op', '-')) {
      const op = this.eat().value;
      left = { kind: 'bin', op, left, right: this.parseMul() };
    }
    return left;
  }
  parseMul() {
    let left = this.parseUnary();
    while (this.at('op', '*') || this.at('op', '/') || this.at('op', '%')) {
      const op = this.eat().value;
      left = { kind: 'bin', op, left, right: this.parseUnary() };
    }
    return left;
  }
  parseUnary() {
    if (this.at('op', '+') || this.at('op', '-') || this.at('op', '!') || this.at('op', '++') || this.at('op', '--')) {
      const op = this.eat().value;
      return { kind: 'unary', op, expr: this.parseUnary() };
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let left = this.parsePrimary();
    while (true) {
      if (this.at('op', '(')) {
        this.eat();
        const args = [];
        if (!this.at('op', ')')) {
          while (true) {
            args.push(this.parseExpr());
            if (this.at('op', ',')) { this.eat(); continue; }
            break;
          }
        }
        this.expect('op', ')');
        left = { kind: 'call', callee: left, args };
        continue;
      }
      if (this.at('op', '.') && this.t[this.i + 1]?.kind === 'id') {
        this.eat();
        left = { kind: 'swizzle', expr: left, swizzle: this.expect('id').value };
        continue;
      }
      if (this.at('op', '++') || this.at('op', '--')) {
        left = { kind: 'post', op: this.eat().value, expr: left };
        continue;
      }
      break;
    }
    return left;
  }
  parsePrimary() {
    if (this.at('num')) return { kind: 'num', value: this.eat().value };
    if (this.at('kw', 'true') || this.at('kw', 'false')) return { kind: 'bool', value: this.eat().value === 'true' };
    if (this.at('id')) return { kind: 'id', name: this.eat().value };
    if (this.at('kw') && TYPES.has(this.peek().value)) return { kind: 'id', name: this.eat().value }; // vec2(...) as call
    if (this.at('op', '(')) {
      this.eat();
      const e = this.parseExpr();
      this.expect('op', ')');
      return e;
    }
    throw new Error(`glsl:${this.peek().line}:${this.peek().col}: unexpected ${this.peek().value}`);
  }
}

class Env {
  constructor(parent = null) { this.parent = parent; this.vars = new Map(); }
  get(name) {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.parent) return this.parent.get(name);
    throw new Error(`undefined ${name}`);
  }
  set(name, value) {
    if (this.vars.has(name)) { this.vars.set(name, value); return; }
    if (this.parent) { this.parent.set(name, value); return; }
    throw new Error(`undefined ${name}`);
  }
  define(name, value) { this.vars.set(name, value); }
}

class ReturnJump { constructor(value) { this.value = value; } }

function truthy(v) { return isNum(v) ? v !== 0 : !!v; }

function evalNode(node, env, fns) {
  switch (node.kind) {
    case 'num': return node.value;
    case 'bool': return node.value ? 1 : 0;
    case 'id': return env.get(node.name);
    case 'unary': {
      const v = evalNode(node.expr, env, fns);
      if (node.op === '-') return isNum(v) ? -v : map1(v, (x) => -x);
      if (node.op === '+') return v;
      if (node.op === '!') return truthy(v) ? 0 : 1;
      if (node.op === '++' || node.op === '--') {
        const cur = evalNode(node.expr, env, fns);
        const next = node.op === '++' ? add(cur, 1) : sub(cur, 1);
        assign(node.expr, next, env, fns);
        return next;
      }
      throw new Error(`unary ${node.op}`);
    }
    case 'post': {
      const cur = evalNode(node.expr, env, fns);
      const next = node.op === '++' ? add(cur, 1) : sub(cur, 1);
      assign(node.expr, next, env, fns);
      return cur;
    }
    case 'bin': {
      if (node.op === '&&') return truthy(evalNode(node.left, env, fns)) ? evalNode(node.right, env, fns) : 0;
      if (node.op === '||') return truthy(evalNode(node.left, env, fns)) ? 1 : evalNode(node.right, env, fns);
      const a = evalNode(node.left, env, fns);
      const b = evalNode(node.right, env, fns);
      if (node.op === '+') return add(a, b);
      if (node.op === '-') return sub(a, b);
      if (node.op === '*') return mul(a, b);
      if (node.op === '/') return div(a, b);
      if (node.op === '%') return isNum(a) && isNum(b) ? a % b : map2(a, b, (x, y) => x % y);
      const na = isNum(a) ? a : a.x;
      const nb = isNum(b) ? b : b.x;
      if (node.op === '<') return na < nb ? 1 : 0;
      if (node.op === '>') return na > nb ? 1 : 0;
      if (node.op === '<=') return na <= nb ? 1 : 0;
      if (node.op === '>=') return na >= nb ? 1 : 0;
      if (node.op === '==') return na === nb ? 1 : 0;
      if (node.op === '!=') return na !== nb ? 1 : 0;
      throw new Error(`bin ${node.op}`);
    }
    case 'ternary': return truthy(evalNode(node.cond, env, fns)) ? evalNode(node.a, env, fns) : evalNode(node.b, env, fns);
    case 'call': {
      const name = node.callee.kind === 'id' ? node.callee.name : null;
      const args = node.args.map((a) => evalNode(a, env, fns));
      if (name && BUILTIN[name]) return BUILTIN[name](...args);
      if (name && fns.has(name)) return callFn(fns.get(name), args, env, fns);
      throw new Error(`unknown function ${name}`);
    }
    case 'swizzle': return swizzleGet(evalNode(node.expr, env, fns), node.swizzle);
    case 'assign': {
      let value = evalNode(node.right, env, fns);
      if (node.op !== '=') {
        const cur = evalNode(node.left, env, fns);
        if (node.op === '+=') value = add(cur, value);
        else if (node.op === '-=') value = sub(cur, value);
        else if (node.op === '*=') value = mul(cur, value);
        else if (node.op === '/=') value = div(cur, value);
      }
      assign(node.left, value, env, fns);
      return value;
    }
    default: throw new Error(`eval ${node.kind}`);
  }
}

function assign(target, value, env, fns) {
  if (target.kind === 'id') { env.set(target.name, value); return; }
  if (target.kind === 'swizzle' && target.expr.kind === 'id' && target.swizzle.length === 1) {
    const obj = env.get(target.expr.name);
    const ch = target.swizzle[0];
    const n = isNum(value) ? value : value.x;
    if (ch === 'x' || ch === 'r') obj.x = n;
    else if (ch === 'y' || ch === 'g') obj.y = n;
    else if (ch === 'z' || ch === 'b') obj.z = n;
    else throw new Error(`assign swizzle ${target.swizzle}`);
    return;
  }
  throw new Error('invalid assignment target');
}

function execStmt(node, env, fns) {
  switch (node.kind) {
    case 'block':
      for (const s of node.stmts) execStmt(s, env, fns);
      return;
    case 'decl':
      for (const n of node.names) env.define(n.name, n.init ? evalNode(n.init, env, fns) : 0);
      return;
    case 'return': throw new ReturnJump(node.expr ? evalNode(node.expr, env, fns) : 0);
    case 'if':
      if (truthy(evalNode(node.cond, env, fns))) execStmt(node.then, env, fns);
      else if (node.els) execStmt(node.els, env, fns);
      return;
    case 'for': {
      const local = new Env(env);
      if (node.init) execStmt(node.init, local, fns);
      while (truthy(evalNode(node.cond, local, fns))) {
        execStmt(node.body, local, fns);
        if (node.inc) evalNode(node.inc, local, fns);
      }
      return;
    }
    case 'expr': evalNode(node.expr, env, fns); return;
    default: throw new Error(`stmt ${node.kind}`);
  }
}

function rootEnv(env) {
  while (env.parent) env = env.parent;
  return env;
}

function callFn(fn, args, env, fns) {
  const local = new Env(rootEnv(env));
  fn.params.forEach((p, i) => local.define(p.name, args[i]));
  try {
    execStmt(fn.body, local, fns);
    return 0;
  } catch (e) {
    if (e instanceof ReturnJump) return e.value;
    throw e;
  }
}

export function compileHeight(source) {
  const extracted = extractHeightSource(source);
  const ast = new Parser(tokenize(extracted)).parseProgram();
  const global = new Env();
  const fns = new Map();
  for (const item of ast.body) {
    if (item.kind === 'fn') fns.set(item.name, item);
    else if (item.kind === 'decl') {
      for (const n of item.names) global.define(n.name, n.init ? evalNode(n.init, global, fns) : 0);
    }
  }
  if (!fns.has('height')) throw new Error('height() was parsed but not registered');
  return function height(x, z) {
    const v = callFn(fns.get('height'), [new Vec2(x, z)], global, fns);
    if (!isNum(v) || !Number.isFinite(v)) throw new Error(`height(${x}, ${z}) returned ${v}`);
    return v;
  };
}

export { extractHeightSource };
