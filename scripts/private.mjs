// check:private: the private Pi members pi-galette reads and the methods it patches.
// Every use carries a `pi-private: <id>` tag on its line or the line above, every id is in
// private-allowlist.json, and the allowlist has no entry missing from any baseline: HEAD, HEAD~1 when
// HEAD is on main, and the merge bases with main and origin/main (see ratchet below).
// src/pi-private.ts is the only file allowed any. Outside it, the TypeScript checker finds every
// way to reach a private member or patch Pi's objects:
// - a read, bracket read or destructuring that resolves to a private or protected member;
// - dynamic access, the ways to reach a member the types don't name: every `in` test, `for...in`
//   loop and type predicate (`x is T`, `asserts x is T`); a read of, destructuring of, or type given
//   to an `any` value (JSON.parse's result); and a read through an index signature under the name
//   of a member Pi declares private or protected (`const r: Record<string, unknown> = { ...m }`);
// - a type assertion (`as T`, `<T>x`, `as unknown as T`, `as any`; only `as const` is allowed),
//   `any`, or a `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` comment;
// - a value given a type that has members its own type lacks (`const o: object = x;
//   const y: { field?: T } = o`), the cast-free way to rename a private member;
// - Reflect, and Object's property reflection (getOwnPropertyDescriptor, defineProperty, keys, ...);
// - an assignment or delete on a `prototype`, or an assignment to a method (a patch).
// `node scripts/private.mjs [--list FILE] [--src DIR...]` checks another allowlist or other copies of
// src (the mutant test does).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '..');
const LIST = 'private-allowlist.json';
const SEAM = 'pi-private.ts';
const SUSPECT = [/\bas unknown as\b/, /\bas any\b/, /:\s*any\b/, /\.prototype\.\w+\s*=[^=]/, /\bdefineProperty\(/, /\bgetOwnPropertyDescriptor\(/];
const TAG = /pi-private: ([\w.:-]+(?:, [\w.:-]+)*)/g;
const REFLECTION = new Set(['getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getOwnPropertySymbols', 'defineProperty', 'defineProperties', 'keys', 'values', 'entries', 'assign', 'hasOwn', 'getPrototypeOf', 'setPrototypeOf', 'fromEntries']);

const args = process.argv.slice(2);
const listAt = args[0] === '--list' ? args.splice(0, 2)[1] : join(root, LIST);
const dirs = args[0] === '--src' ? args.slice(1).map(dir => resolve(dir)) : [join(root, 'src')];
const list = JSON.parse(readFileSync(listAt, 'utf8'));
const ids = new Set(list.map(entry => entry.id));
const problems = [];

const sources = dir => readdirSync(dir, { recursive: true }).filter(name => String(name).endsWith('.ts')).map(name => join(dir, String(name)));
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, root);
const program = ts.createProgram(dirs.flatMap(sources), config.options);
const checker = program.getTypeChecker();

/** Tags: every id listed, none outside the seam, and the seam's casts and patches tagged. */
function tags(file, used) {
  const name = relative(root, file);
  const seam = basename(file) === SEAM;
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const id of [...line.matchAll(TAG)].flatMap(match => match[1].split(', '))) {
      used.add(id);
      if (!ids.has(id)) problems.push(`${name}:${i + 1}: "${id}" is not in ${LIST}`);
      if (!seam) problems.push(`${name}:${i + 1}: private use outside src/${SEAM}`);
    }
    if (!seam || !SUSPECT.some(pattern => pattern.test(line))) return;
    const tagged = TAG.test(line) || TAG.test(lines[i - 1] ?? '');
    TAG.lastIndex = 0;
    if (!tagged) problems.push(`${name}:${i + 1}: untagged cast or patch: ${line.trim()}`);
  });
}

const ours = declaration => !declaration.getSourceFile().isDeclarationFile;
/** A private or protected member Pi declares (pi-galette's own are its business). */
const hidden = symbol => {
  const declaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0];
  if (!declaration || ours(declaration)) return false;
  if (declaration.name && ts.isPrivateIdentifier(declaration.name)) return true;
  return (ts.getCombinedModifierFlags(declaration) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0;
};
const isMethod = symbol => !!symbol && (symbol.flags & ts.SymbolFlags.Method) !== 0;
const keyOf = node => {
  const type = checker.getTypeAtLocation(node);
  return type.isStringLiteral() ? type.value : undefined;
};
const propertyOf = (type, name) => (name === undefined ? undefined : checker.getPropertyOfType(checker.getApparentType(checker.getNonNullableType(type)), name));
const named = (node, name) => ts.isIdentifier(node) && node.text === name && !checker.getSymbolAtLocation(node)?.declarations?.some(d => !d.getSourceFile().isDeclarationFile);

/** The member a property access, element access or binding element reads. */
function member(node) {
  if (ts.isPropertyAccessExpression(node)) return checker.getSymbolAtLocation(node.name) ?? propertyOf(checker.getTypeAtLocation(node.expression), node.name.text);
  if (ts.isElementAccessExpression(node)) return checker.getSymbolAtLocation(node) ?? propertyOf(checker.getTypeAtLocation(node.expression), keyOf(node.argumentExpression));
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
    const key = node.propertyName ? (ts.isComputedPropertyName(node.propertyName) ? keyOf(node.propertyName.expression) : node.propertyName.text) : node.name.text;
    return propertyOf(checker.getTypeAtLocation(node.parent), key);
  }
  return undefined;
}

/**
 * Members a type declared here promises that the value's own type doesn't have: the cast-free way
 * to give a private member a new name. Pi's own optional members (Component.handleInput) are fine.
 */
function gained(source, target) {
  if (!source || !target || source === target) return [];
  if (source.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike)) return [];
  const from = checker.getApparentType(checker.getNonNullableType(source));
  const to = checker.getNonNullableType(target);
  const extra = type => checker.getPropertiesOfType(type)
    .filter(p => !p.name.startsWith('__@') && p.declarations?.some(ours))
    .filter(p => { const own = checker.getPropertyOfType(from, p.name); return !own || hidden(own); })
    .map(p => p.name);
  // A union target: the value fits one of its object types without gaining a member, or it gains.
  const options = (to.isUnion() ? to.types : [to]).filter(type => type.flags & ts.TypeFlags.Object).map(extra);
  return options.length && options.every(names => names.length) ? options[0] : [];
}

const fresh = expression => {
  const inner = ts.skipOuterExpressions(expression);
  return ts.isObjectLiteralExpression(inner) || (ts.isConditionalExpression(inner) && fresh(inner.whenTrue) && fresh(inner.whenFalse));
};
const own = expression => checker.getTypeAtLocation(expression);

/** Each kind of site that gives a value a type: [where, the type it is given, its own type]. */
const SITES = [
  node => ts.isVariableDeclaration(node) && node.type && node.initializer ? [[node.initializer, checker.getTypeFromTypeNode(node.type), own(node.initializer)]] : [],
  node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? [[node.right, own(node.left), own(node.right)]] : [],
  node => {
    if (!(ts.isCallExpression(node) || ts.isNewExpression(node)) || !node.arguments) return [];
    const parameters = checker.getResolvedSignature(node)?.parameters ?? [];
    return node.arguments.flatMap((arg, i) => parameters[i] && !ts.isSpreadElement(arg) ? [[arg, checker.getTypeOfSymbolAtLocation(parameters[i], arg), own(arg)]] : []);
  },
  node => {
    const fn = ts.isReturnStatement(node) && node.expression ? ts.findAncestor(node, ts.isFunctionLike) : undefined;
    const signature = fn?.type && checker.getSignatureFromDeclaration(fn);
    return signature ? [[node.expression, checker.getReturnTypeOfSignature(signature), own(node.expression)]] : [];
  },
  // A callback's annotated parameter, against what its caller passes.
  node => {
    if (!ts.isParameter(node) || !node.type || !(ts.isArrowFunction(node.parent) || ts.isFunctionExpression(node.parent))) return [];
    const passed = checker.getContextualType(node.parent)?.getCallSignatures()[0]?.parameters[node.parent.parameters.indexOf(node)];
    return passed ? [[node, checker.getTypeFromTypeNode(node.type), checker.getTypeOfSymbolAtLocation(passed, node)]] : [];
  },
];

/** A patch: an assignment or delete on a prototype, or an assignment to a method. */
function patch(node) {
  const target = ts.isDeleteExpression(node) ? node.expression : ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind) ? node.left : undefined;
  if (!target || !(ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target))) return undefined;
  return /\bprototype\b/.test(target.expression.getText()) || isMethod(member(target)) ? `patch: ${target.getText()}` : undefined;
}

/** Reflect, or Object's property reflection, used or taken apart. */
function reflection(node) {
  if (ts.isIdentifier(node) && named(node, 'Reflect')) return 'Reflect';
  if (ts.isPropertyAccessExpression(node) && named(node.expression, 'Object') && REFLECTION.has(node.name.text)) return `Object.${node.name.text}`;
  if (ts.isElementAccessExpression(node) && named(node.expression, 'Object')) return 'Object[...]';
  const declaration = ts.isBindingElement(node) ? node.parent.parent : undefined;
  return declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && named(declaration.initializer, 'Object') ? 'Object reflection' : undefined;
}

const isAny = node => (checker.getTypeAtLocation(node).flags & ts.TypeFlags.Any) !== 0;
const receiver = node => (ts.isBindingElement(node) ? node.parent : node.expression);
const nameOf = node => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) return keyOf(node.argumentExpression);
  return node.propertyName && !ts.isComputedPropertyName(node.propertyName) ? node.propertyName.text : ts.isIdentifier(node.name) ? node.name.text : undefined;
};

/** The names of every member Pi declares private or protected, from its declaration files. */
const piHidden = new Set();
for (const file of program.getSourceFiles()) {
  if (!file.isDeclarationFile || !file.fileName.includes('@earendil-works')) continue;
  const visit = node => {
    if (ts.isClassElement(node) && node.name && (ts.isPrivateIdentifier(node.name) || ts.getCombinedModifierFlags(node) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))) piHidden.add(node.name.getText());
    ts.forEachChild(node, visit);
  };
  visit(file);
}

/** A read, bracket read or destructuring of a private Pi member, or one the types don't name. */
function privateRead(node) {
  if (!(ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isBindingElement(node))) return undefined;
  if (ts.isBindingElement(node) && !ts.isObjectBindingPattern(node.parent)) return undefined;
  if (isAny(receiver(node))) return `read of an any value: ${node.getText()}`;
  const symbol = member(node);
  if (hidden(symbol)) return `private member ${symbol.name}`;
  const name = nameOf(node);
  return piHidden.has(name) && !propertyOf(checker.getTypeAtLocation(receiver(node)), name) ? `index-signature read of Pi's private ${name}` : undefined;
}

/** Access by a name the types don't check: `in`, `for...in`, a type predicate. */
function dynamic(node) {
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) return `\`in\` test: ${node.getText()}`;
  if (ts.isForInStatement(node)) return '`for...in` loop';
  return ts.isTypePredicateNode(node) ? `type predicate: ${node.getText()}` : undefined;
}

/** A type assertion (only `as const` is allowed) or `any`. */
function escape(node) {
  if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && !ts.isConstTypeReference(node.type)) return `type assertion: ${node.getText()}`;
  return node.kind === ts.SyntaxKind.AnyKeyword ? 'any' : undefined;
}

/** A value given a type with members its own type lacks. Fresh object literals are checked by tsc. */
function renamed(node) {
  for (const [at, to, from] of SITES.flatMap(site => site(node))) {
    const extra = ts.isParameter(at) || !fresh(at) ? gained(from, to) : [];
    if (extra.length) return `type gains ${extra.join(', ')}: ${at.getText().split('\n')[0]}`;
  }
  return undefined;
}

/** What a node outside the seam does that only the seam may do, or undefined. */
const offence = node => escape(node) ?? privateRead(node) ?? dynamic(node) ?? reflection(node) ?? patch(node) ?? renamed(node);

function scan(file) {
  const source = program.getSourceFile(file);
  const name = relative(root, file);
  const report = (node, what) => problems.push(`${name}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${what} outside src/${SEAM}`);
  for (const match of source.text.matchAll(/@ts-(ignore|expect-error|nocheck)/g)) {
    problems.push(`${name}:${source.getLineAndCharacterOfPosition(match.index).line + 1}: @ts-${match[1]} outside src/${SEAM}`);
  }
  const visit = node => {
    const what = offence(node);
    if (what) report(node, what);
    ts.forEachChild(node, visit);
  };
  visit(source);
}

for (const dir of dirs) {
  const used = new Set();
  const files = sources(dir);
  for (const file of files) {
    tags(file, used);
    if (basename(file) !== SEAM) scan(file);
  }
  if (!existsSync(join(dir, SEAM))) problems.push(`${relative(root, dir)}: src/${SEAM} is missing`);
  for (const id of ids) if (!used.has(id)) problems.push(`${relative(root, dir)}: "${id}" is no longer used; remove it from ${LIST}`);
}

// The allowlist only shrinks. Every baseline that exists is checked, none chosen: HEAD (an
// uncommitted re-add), HEAD~1 when HEAD is on main (a committed re-add on main), and the merge
// bases with main and origin/main. With no baseline but HEAD's own commit, it fails loudly.
const git = (...command) => execFileSync('git', command, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (...command) => { try { return git(...command); } catch { return undefined; } };
const TRIED = 'HEAD~1 (when HEAD is on main), merge-base HEAD main, merge-base HEAD origin/main';

/** Each baseline that exists, as [name, commit]. */
function baselines() {
  const head = git('rev-parse', 'HEAD');
  const found = [['HEAD', head]];
  const bases = ['main', 'origin/main'].map(ref => [`merge-base with ${ref}`, tryGit('merge-base', 'HEAD', ref)]);
  const onMain = bases.some(([, base]) => base === head);
  if (onMain) found.push(['HEAD~1', tryGit('rev-parse', '--verify', '-q', `${head}~1`)]);
  return [...found, ...bases].filter(([, commit]) => commit);
}

/** Fails on an id missing from any baseline's allowlist; a commit from before the allowlist is skipped. */
function ratchet() {
  const lists = baselines().flatMap(([name, commit]) => {
    const before = tryGit('show', `${commit}:${LIST}`);
    return before === undefined ? [] : [[name, commit, new Set(JSON.parse(before).map(entry => entry.id))]];
  });
  const head = git('rev-parse', 'HEAD');
  if (!lists.some(([, commit]) => commit !== head)) {
    const shallow = tryGit('rev-parse', '--is-shallow-repository') === 'true' ? ' This clone is shallow: run git fetch --unshallow, or git fetch --depth=<n> origin main.' : '';
    problems.push(`${LIST}: no baseline besides HEAD to compare with (tried ${TRIED}); the allowlist only shrinks. Fetch main's history (git fetch origin main).${shallow}`);
  }
  for (const [name, commit, start] of lists) {
    for (const id of ids) if (!start.has(id)) problems.push(`${LIST}: "${id}" is not in the allowlist at ${name} (${commit.slice(0, 7)}); the allowlist only shrinks`);
  }
}
ratchet();

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`check:private failed (${problems.length})`);
  process.exit(1);
}
console.log(`check:private passed: ${ids.size} private uses`);
