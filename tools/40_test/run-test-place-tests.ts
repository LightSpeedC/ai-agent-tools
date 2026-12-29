/*
	「試験中」の印と、置き場の指定の試験 (i261227-01 の決定 370-A)。

	・印があって指定が無ければ、本物の置き場に書く道具 (issue ・ cc-register ・ ag-trusted ・ ui-lock ・
	  agent-launch ・ codex-trusted。後の 2 つは決定 372-A) が、何も書かずに止まる
	・印が無いときの動きは変わらない
	・印が、env を渡さない子にも、cmd を挟んだ子にも届く
	・試験のファイルの全部が、始めに印を付けている (付け忘れの検査)

	本物のホームには触らない。どの道具も、偽のホーム (tmp/ の下) に向けて流す。
	ホームを偽にできない処理系なら、道具を流す前に止まる。bun でも node でも走る。
*/
import { MarkName, PlaceNames } from './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'test-place-tests-' + process.pid);
const src = (...p: string[]): string => path.join(root, 'src', ...p);

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: unknown = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 1500)); }
}

type Result = { code: number; out: string; err: string };
type Env = Record<string, string | undefined>;

/** 偽のホームと、作業フォルダを 1 組作る */
function place(name: string): { home: string; dir: string; env: (more: Env) => Env } {
	const base = path.join(work, name);
	const home = path.join(base, 'home');
	const dir = path.join(base, 'project');
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(dir, { recursive: true });
	const env = (more: Env): Env => {
		const e: Env = { ...process.env, USERPROFILE: home, HOME: home, LOCALAPPDATA: path.join(home, 'local') };
		for (const n of [MarkName, ...PlaceNames]) delete e[n];
		return { ...e, ...more };
	};
	return { home, dir, env };
}
function run(cmd: string, args: string[], cwd: string, env: Env): Result {
	const r = spawnSync(cmd, args, { cwd, env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}
const ts = (file: string, args: string[], cwd: string, env: Env): Result => run(process.execPath, [file, ...args], cwd, env);
/** フォルダの中の全部の名前と中身。bun がホームに作る自分のキャッシュ (.bun/) は、道具の書き込みではないので除く */
function snapshot(dir: string): string {
	const rows: string[] = [];
	const walk = (d: string): void => {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			if (d === dir && e.name === '.bun') continue;
			const p = path.join(d, e.name);
			if (e.isDirectory()) { rows.push(path.relative(dir, p) + '/'); walk(p); }
			else rows.push(path.relative(dir, p) + '=' + fs.readFileSync(p, 'utf8'));
		}
	};
	walk(dir);
	return rows.sort().join('\n');
}
const Mark: Env = { [MarkName]: '1' };
/** 止まり方: 終了コードと、文 (印のこと ・ 変数の名前 ・ 絶対パスを出さない) */
function stopped(r: Result, code: number, variable: string): boolean {
	return r.code === code && r.err.includes('試験中の印') && r.err.includes(variable) && !/[A-Za-z]:[\\/]/.test(r.err) && !r.err.includes('    at ');
}

fs.mkdirSync(work, { recursive: true });
console.log('');
console.log('=== 試験中の印と置き場の試験 ===');

{
	const p = place('home-check');
	const r = run(process.execPath, ['-e', "console.log(require('node:os').homedir())"], p.dir, p.env({}));
	if (path.resolve(r.out.trim()).toLowerCase() !== p.home.toLowerCase()) {
		console.log('  ❌ [NG] ホームを偽にできないので、道具を流さずに止める');
		removeDirRetry(work);
		process.exit(1);
	}
}

console.log('--- issue');
const issue = src('issue', 'main.ts');
const uuidFile = (dir: string): string => path.join(dir, 'notes', '40_issues', 'items', 'project-uuid.txt');
function makeProject(dir: string): void {
	fs.mkdirSync(path.dirname(uuidFile(dir)), { recursive: true });
	fs.writeFileSync(uuidFile(dir), 'schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: place\n');
}
const newArgs = ['new', '--title', 'x', '--group', 'g'];
const decideArgs = ['decide', 'new', '--parent', 'i261227-01', '--title', '問い', '--option', 'a', '--chosen', 'A'];
{
	const operations: [string, string[], boolean][] = [
		['新しいフォルダへの new', [...newArgs], false],
		['new', [...newArgs], true],
		['decide new', decideArgs, true],
		['choice next', ['choice', 'next'], true],
		['init --new-id', ['init', '--new-id'], true],
	];
	operations.forEach(([name, args, made], i) => {
		const p = place('issue-' + i);
		if (made) makeProject(p.dir);
		const before = snapshot(p.dir);
		const r = ts(issue, [...args, '--root', p.dir], p.dir, p.env(Mark));
		check(`${name}: 印があって指定が無ければ、1 で止まる`, stopped(r, 1, 'AI_AGENT_TOOLS_NUMBERS_DIR'), r);
		check(`${name}: 止まったとき、ホームにもプロジェクトにも書かない`, snapshot(p.home) === '' && snapshot(p.dir) === before, snapshot(p.home) + snapshot(p.dir));
	});
}
{
	const p = place('issue-empty');
	makeProject(p.dir);
	const r = ts(issue, ['choice', 'next', '--root', p.dir], p.dir, p.env({ ...Mark, AI_AGENT_TOOLS_NUMBERS_DIR: '', ISSUE_TEST_TODAY: '' }));
	check('空の指定は、印があるとき、指定が無いとみなす', stopped(r, 1, 'AI_AGENT_TOOLS_NUMBERS_DIR') && snapshot(p.home) === '', r);
}
{
	const p = place('issue-ok');
	const numbers = path.join(p.dir, '..', 'numbers');
	const a = ts(issue, [...newArgs, '--root', p.dir], p.dir, p.env({ ...Mark, AI_AGENT_TOOLS_NUMBERS_DIR: numbers }));
	check('印があっても、置き場の指定があれば動く', a.code === 0 && fs.existsSync(numbers) && snapshot(p.home) === '', a);
	const b = ts(issue, ['choice', 'next', '--root', p.dir], p.dir, p.env({ ...Mark, ISSUE_TEST_TODAY: '2026-11-05' }));
	check('印があっても、ISSUE_TEST_TODAY があれば、プロジェクトの _numbers/ に予約する', b.code === 0 && fs.existsSync(path.join(p.dir, '_numbers')) && snapshot(p.home) === '', b);
	const c = ts(issue, ['list', '--root', p.dir], p.dir, p.env(Mark));
	check('予約を使わない操作 (list) は、印があって指定が無くても動く', c.code === 0, c);
}
{
	const p = place('issue-init');
	const r = ts(issue, ['init', '--root', p.dir], p.dir, p.env(Mark));
	check('予約を使わない init (--new-id なし) は、印があって指定が無くても動く', r.code === 0 && fs.existsSync(uuidFile(p.dir)) && snapshot(p.home) === '', r);
}
{
	const p = place('issue-nomark');
	makeProject(p.dir);
	const r = ts(issue, ['choice', 'next', '--root', p.dir], p.dir, p.env({}));
	check('印が無ければ、ホームの下に予約する (今までどおり)', r.code === 0 && fs.existsSync(path.join(p.home, '.ai-agent-tools', 'numbers')), r);
	const top = path.join(p.home, '.ai-agent-tools', 'numbers');
	const key = fs.existsSync(top) ? fs.readdirSync(top)[0] : '';
	const rootOf = (...f: string[]): string => { try { return String((JSON.parse(fs.readFileSync(path.join(top, key, ...f), 'utf8')) as { root?: string }).root ?? ''); } catch { return ''; } };
	check('予約の info.json と、置き場の key.json に、プロジェクトの場所 (root) が残る', path.resolve(rootOf('choices', '1', 'info.json') || '.') === p.dir && path.resolve(rootOf('key.json') || '.') === p.dir, rootOf('choices', '1', 'info.json') + ' / ' + rootOf('key.json'));
}

console.log('--- cc-register');
const cc = src('cc-register', 'main.ts');
{
	const p = place('cc');
	const real = path.join(p.home, '.claude.json');
	fs.writeFileSync(real, '{\n  "projects": {}\n}\n');
	const before = snapshot(p.home);
	const r = ts(cc, [p.dir], p.dir, p.env(Mark));
	check('印があって指定が無ければ、3 で止まり、~/.claude.json を変えない', stopped(r, 3, 'CC_REGISTER_TEST_CLAUDE_JSON') && snapshot(p.home) === before, r);
	const e = ts(cc, [p.dir], p.dir, p.env({ CC_REGISTER_TEST_CLAUDE_JSON: '' }));
	check('印が無いときの空の指定は、今までどおり飛ばして 0 (本物に書かない)', e.code === 0 && snapshot(p.home) === before, e);
	const n = ts(cc, [p.dir], p.dir, p.env({}));
	check('印が無ければ、~/.claude.json に登録する (今までどおり)', n.code === 0 && snapshot(p.home) !== before, n);
}

console.log('--- ag-trusted');
const ag = src('ag-trusted', 'main.ts');
{
	const p = place('ag');
	const real = path.join(p.home, '.gemini', 'antigravity-cli', 'settings.json');
	fs.mkdirSync(path.dirname(real), { recursive: true });
	fs.writeFileSync(real, '{\n  "trustedWorkspaces": []\n}\n');
	const before = snapshot(p.home);
	// 本物の agy を起こさないよう、PATH を空のフォルダだけにする
	const empty = path.join(p.dir, 'empty');
	fs.mkdirSync(empty);
	const noAgy: Env = { PATH: empty, Path: empty };
	const r = ts(ag, [], p.dir, p.env({ ...Mark, ...noAgy }));
	check('印があって指定が無ければ、3 で止まり、設定を変えない', stopped(r, 3, 'AG_TRUSTED_TEST_FILE') && snapshot(p.home) === before, r);
	const e = ts(ag, [], p.dir, p.env({ ...noAgy, AG_TRUSTED_TEST_FILE: '' }));
	check('印が無いときの空の指定は、今までどおり 3 で止まる (本物に書かない)', e.code === 3 && snapshot(p.home) === before, e);
	ts(ag, [], p.dir, p.env(noAgy));
	check('印が無ければ、設定に信頼を書き足す (今までどおり)', snapshot(p.home) !== before, snapshot(p.home));
}

console.log('--- agent-launch (cc ・ cx ・ ag の入口)');
{
	const main = src('agent-launch', 'main.ts');
	// 置き場は、ホームでなく固定の場所 (C:\\work) なので、偽にできない。判定が無い版を流すと、本物に書いてエージェントを起こすので、流さない
	const guarded = fs.readFileSync(main, 'utf8').includes("missingTestPlace(['AGENT_LAUNCH_TEST_ROOT'])");
	check('置き場の指定を見る判定がある (無ければ、本物に書くので流さない)', guarded);
	if (guarded) {
		const p = place('launch');
		// 判定が効かなくなっても害が小さいように、既にあるフォルダの名前を渡し、窓を出さず、PATH を空にする
		const empty = path.join(p.dir, 'empty');
		fs.mkdirSync(empty);
		const safe: Env = { PATH: empty, Path: empty, AGENT_LAUNCH_TEST_HIDE: '1', AGENT_LAUNCH_TEST_HOME: p.home };
		for (const agent of ['cc', 'cx', 'ag']) {
			const r = ts(main, [agent, path.basename(root)], p.dir, p.env({ ...Mark, ...safe }));
			check(agent + ': 印があって指定が無ければ、3 で止まり、起動しない', stopped(r, 3, 'AGENT_LAUNCH_TEST_ROOT') && !r.out.includes('で起動します') && snapshot(p.home) === '', r);
		}
		const e = ts(main, ['cx', path.basename(root)], p.dir, p.env({ ...Mark, ...safe, AGENT_LAUNCH_TEST_ROOT: '' }));
		check('空の指定は、印があるとき、指定が無いとみなす', stopped(e, 3, 'AGENT_LAUNCH_TEST_ROOT'), e);
		const n = ts(main, ['cx', path.basename(root)], p.dir, p.env({ ...safe, AGENT_LAUNCH_TEST_ROOT: '' }));
		check('印が無いときの空の指定は、今までどおり 1 で止まる (本物に書かない)', n.code === 1 && !n.out.includes('で起動します'), n);
		const b = ts(main, ['xx', 'a'], p.dir, p.env(Mark));
		check('引数の誤りは、印があっても今までどおり 2', b.code === 2, b);
	}
}

console.log('--- codex-trusted');
{
	const p = place('codex');
	const script = path.join(root, 'bin', 'codex-trusted.ps1');
	const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
	// 本物の codex を起こさないよう、PATH を代役のフォルダだけにする
	const stub = path.join(p.dir, 'stub');
	fs.mkdirSync(stub);
	fs.writeFileSync(path.join(stub, 'codex.cmd'), '@exit /b 7\r\n');
	const codex = (more: Env): Result => run(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], p.dir, p.env({ PATH: stub, Path: stub, ...more }));
	const config = path.join(p.home, '.codex');
	const r = codex(Mark);
	check('印があれば、必ず 3 で止まる (置き場を差し替える変数が無いため)。~/.codex を作らず、codex を起こさない', stopped(r, 3, '~/.codex/config.toml') && !fs.existsSync(config), r);
	if (/^(?:c:\\work|w:)\\/i.test(p.dir)) {
		const n = codex({});
		check('印が無ければ、設定に信頼を書き足して codex を起こす (今までどおり)', n.code === 7 && fs.existsSync(path.join(config, 'config.toml')), n);
	} else console.log('  ⬜ このリポジトリが codex-trusted の対象の場所に無いので、印が無いときの動きは確かめていない');
}

// ui-lock は、ts 版と、ビルドしてあれば Rust 版の両方を見る
const lockExe = src('ui-lock-rs', 'target', 'release', 'ui-lock.exe');
const locks: [string, (args: string[], cwd: string, env: Env) => Result][] = [
	['ui-lock (ts)', (args, cwd, env) => ts(src('ui-lock', 'main.ts'), args, cwd, env)],
];
if (fs.existsSync(lockExe)) locks.push(['ui-lock (exe。落ちたら tools/20_build/build-ui-lock-rs.cmd で作り直す)', (args, cwd, env) => run(lockExe, args, cwd, env)]);
else console.log('  ⬜ ui-lock の exe が無いので、Rust 版は確かめていない (tools/20_build/build-ui-lock-rs.cmd で作る)');
locks.forEach(([title, lock], i) => {
	console.log('--- ' + title);
	const p = place('lock-' + i);
	const name = 'Local\\ui-lock-place-test-' + process.pid + '-' + i;
	const mine = path.join(p.dir, 'lock');
	for (const args of [['status'], ['run', '--', 'exit', '0'], ['hold', '--kind', 'user', '--pid', '1'], ['release']]) {
		const r = lock(args, p.dir, p.env({ ...Mark, UI_LOCK_NAME: name }));
		check(`${args[0]}: 印があって UI_LOCK_DIR が無ければ、5 で止まり、使い方は出さない`, stopped(r, 5, 'UI_LOCK_DIR') && !r.err.includes('使い方') && snapshot(p.home) === '', r);
	}
	const n = lock(['status'], p.dir, p.env({ ...Mark, UI_LOCK_DIR: mine }));
	check('印があって UI_LOCK_NAME が無くても止まる (本物のロックを取らない)', stopped(n, 5, 'UI_LOCK_NAME'), n);
	const ok = lock(['run', '--', 'exit', '7'], p.dir, p.env({ ...Mark, UI_LOCK_NAME: name, UI_LOCK_DIR: mine }));
	check('印があっても、両方の指定があれば動く', ok.code === 7 && snapshot(p.home) === '', ok);
	check('--help は、印があっても出る', lock(['--help'], p.dir, p.env(Mark)).code === 0);
	const real = lock(['run', '--', 'exit', '7'], p.dir, p.env({ UI_LOCK_NAME: name }));
	check('印が無ければ、LOCALAPPDATA の下に記録を置く (今までどおり)', real.code === 7 && fs.existsSync(path.join(p.home, 'local', 'ai-interactive-desktop')), real);
});

console.log('--- 印が子に届く');
{
	// 一括実行の中では、印は親からも届いている。後から足した値が届くかは、別の名前で見る
	process.env.TEST_PLACE_PROBE = '1';
	const show = "process.stdout.write(String(process.env['TEST_PLACE_PROBE']))";
	const file = path.join(work, 'show.mjs');
	fs.writeFileSync(file, show + '\n');
	const a = spawnSync(process.execPath, [file], { encoding: 'utf8' });
	check('process.env に後から足した値が、env を渡さない子に届く', a.stdout === '1', a.stdout);
	const b = spawnSync('cmd', ['/d', '/c', 'echo %TEST_PLACE_PROBE%'], { encoding: 'utf8' });
	check('cmd を挟んだ子に届く', (b.stdout ?? '').trim() === '1', b.stdout ?? '');
	const bare: Env = { ...process.env, UI_LOCK_DIR: 'x', UI_LOCK_TEST_TARGET: 'y' };
	delete bare[MarkName];
	const inherited = spawnSync(process.execPath, ['-e', 'import(' + JSON.stringify('file:///' + path.join(here, 'test-mark.ts').replace(/\\/g, '/')) + ").then(() => console.log(JSON.stringify([process.env.AI_AGENT_TOOLS_TESTING ?? null, process.env.UI_LOCK_DIR ?? null, process.env.UI_LOCK_TEST_TARGET ?? null])))"], {
		encoding: 'utf8', env: bare as NodeJS.ProcessEnv,
	});
	check('印が無い所から印を付け、受け継いだ置き場の指定は消し、試す exe の指定は残す', (inherited.stdout ?? '').trim() === '["1",null,"y"]', (inherited.stdout ?? '') + (inherited.stderr ?? ''));
}

console.log('--- 付け忘れの検査');
{
	// Leo の側が足すまで除く (m261230-17)。足したら、この行の名前を消す
	const later = ['run-safe-push-tests.ts'];
	const read = (f: string): string => fs.readFileSync(path.join(here, f), 'utf8');
	const all = fs.readdirSync(here);
	const suites = [...read('run-all-tests.ps1').matchAll(/Script = '([^']+)'/g)].map((m) => m[1]);
	const tests = [...new Set([...all.filter((f) => /^run-.*tests\.(ts|ps1)$/.test(f) && f !== 'run-all-tests.ps1'), ...suites])].filter((f) => !later.includes(f));
	check('検査の相手がある (0 件で通さない)', suites.length > 50 && tests.filter((f) => f.endsWith('.ts')).length > 50 && tests.filter((f) => f.endsWith('.ps1')).length >= 4, { suites: suites.length, tests: tests.length });
	// ts: 最初の import が test-mark.ts。import の無いファイルも付け忘れ
	const badTs = tests.filter((f) => f.endsWith('.ts')).filter((f) => !/^import (?:\{[^}]*\} from )?'\.\/test-mark\.ts';/.test(read(f).split(/\r?\n/).find((l) => /^import\b/.test(l)) ?? ''));
	check('ts の試験は、最初の import で印を付けている', badTs.length === 0, badTs);
	// ps1: 印を付け、finally で元へ戻す (窓で直に流しても、印を残さない)
	const badPs = tests.filter((f) => f.endsWith('.ps1')).filter((f) => {
		const lines = read(f).split(/\r?\n/);
		const at = (l: string): number => lines.indexOf(l);
		return !(at(". (Join-Path $PSScriptRoot 'test-mark.ps1')") >= 0 && at('$TestMark = Set-TestMark') > 0 && at('} finally { Restore-TestMark $TestMark }') > at('$TestMark = Set-TestMark'));
	});
	check('ps1 の試験は、始めに印を付け、finally で元へ戻す', badPs.length === 0, badPs);
	const psNames = all.includes('test-mark.ps1') ? [...read('test-mark.ps1').matchAll(/'([A-Z][A-Z_]+)'/g)].map((m) => m[1]) : [];
	check('ts と ps1 で、印と置き場の変数の一覧が同じ', JSON.stringify([...new Set(psNames)].sort()) === JSON.stringify([MarkName, ...PlaceNames].sort()), psNames);
}

removeDirRetry(work);
console.log('');
console.log(fail === 0 ? '=== ' + pass + ' 件すべて成功 ===' : '=== ' + fail + ' 件失敗 (成功 ' + pass + ' 件) ===');
process.exit(fail === 0 ? 0 : 1);
