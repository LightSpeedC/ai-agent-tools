/*
	prepare-test のテスト。

	試験の前に、許可リスト (etc/prepare-test.ini の [allow]) にある exe を止める道具。
	計画: notes/10_plan/i261203-02-prepare-test.html

	- ini の読み・引数の検査・--ini の置き場・止める手順は、部品を直接呼んで確かめる (止める部分は差し替える)
	- 実際の止まり方は、ping.exe を試験だけの名前でコピーして起動し、止めて確かめる (利用者の実プロセスには触れない)
	- 試験で見られない部分: 窓を閉じる要求で穏やかに閉じる経路・権限不足・PID の再利用・別のユーザの同名のプロセス
*/

import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIni } from '../../src/prepare-test/ini.ts';
import { isUnderTmp, isWindows, parseArgs } from '../../src/prepare-test/args.ts';
import { prepare, type Deps } from '../../src/prepare-test/core.ts';
import { parseTasklistCsv } from '../../src/prepare-test/deps.ts';
import { runCli } from '../../src/prepare-test/cli.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const tool = path.join(root, 'src', 'prepare-test', 'main.ts');

let pass = 0;
let fail = 0;

function ok(name: string): void {
	pass++;
	console.log('  [OK] ' + name);
}

function ng(name: string, detail: string): void {
	fail++;
	console.log('  [NG] ' + name + '  ' + detail);
}

function assertEqual(name: string, expected: unknown, actual: unknown): void {
	const e = JSON.stringify(expected);
	const a = JSON.stringify(actual);
	if (e === a) { ok(name); } else { ng(name, '期待 ' + e + ' / 実際 ' + a); }
}

function assertTrue(name: string, value: boolean, detail: string): void {
	if (value) { ok(name); } else { ng(name, detail); }
}

console.log('');
console.log('=== prepare-test のテスト ===');
console.log('');

// ---- ini の読み ----
console.log('--- ini の読み ---');
{
	const r = parseIni('; コメント\n[allow]\nexe = fm.exe\n');
	assertEqual('正しい形: exe が 1 つ', { ok: true, exes: ['fm.exe'] }, r);
}
{
	assertEqual('# のコメントと空行を無視する', { ok: true, exes: ['fm.exe'] }, parseIni('# a\n\n[allow]\n# b\nexe=fm.exe\n'));
	assertEqual('BOM 付きと CRLF を受ける', { ok: true, exes: ['fm.exe'] }, parseIni('\uFEFF[allow]\r\nexe = fm.exe\r\n'));
	assertEqual('= の前後の空白を無視する', { ok: true, exes: ['fm.exe'] }, parseIni('[allow]\nexe   =   fm.exe  \n'));
	assertEqual('セクション名と鍵の大小を区別しない', { ok: true, exes: ['fm.exe'] }, parseIni('[ALLOW]\nEXE = fm.exe\n'));
	assertEqual('値の大小は小文字にそろえる', { ok: true, exes: ['fm.exe'] }, parseIni('[allow]\nexe = FM.EXE\n'));
	assertEqual('同じ exe の重複は 1 つにする', { ok: true, exes: ['fm.exe'] }, parseIni('[allow]\nexe = fm.exe\nexe = FM.exe\n'));
	assertEqual('exe を複数並べる', { ok: true, exes: ['fm.exe', 'b.exe'] }, parseIni('[allow]\nexe = fm.exe\nexe = b.exe\n'));
	assertEqual('ほかのセクションは無視する', { ok: true, exes: ['fm.exe'] }, parseIni('[settings]\ngrace = 3\n[allow]\nexe = fm.exe\n'));
}
{
	assertTrue('空のファイルは失敗', !parseIni('').ok, '');
	assertTrue('コメントだけは失敗', !parseIni('; a\n# b\n').ok, '');
	assertTrue('[allow] が無いと失敗', !parseIni('exe = fm.exe\n').ok, '');
	assertTrue('[allow] に exe が 1 つも無いと失敗', !parseIni('[allow]\n').ok, '');
	assertTrue('[allow] に exe 以外の鍵があると失敗', !parseIni('[allow]\nexe = fm.exe\nname = x.exe\n').ok, '');
	assertTrue('.exe で終わらない値は失敗', !parseIni('[allow]\nexe = fm\n').ok, '');
	assertTrue('パスの区切りを含む値は失敗', !parseIni('[allow]\nexe = C:/a/fm.exe\n').ok, '');
	assertTrue('ワイルドカードを含む値は失敗', !parseIni('[allow]\nexe = f*.exe\n').ok, '');
}

// ---- 引数の検査 ----
console.log('--- 引数の検査 ---');
{
	assertEqual('exe 名と --dry-run --json', { ok: true, names: ['fm.exe'], dryRun: true, json: true }, parseArgs(['fm.exe', '--dry-run', '--json']));
	assertEqual('同じ名前を 2 回書いても 1 回', ['fm.exe'], (parseArgs(['fm.exe', 'FM.exe']) as { names: string[] }).names);
	assertEqual('--ini を受ける', 'tmp/a.ini', (parseArgs(['fm.exe', '--ini', 'tmp/a.ini']) as { ini?: string }).ini);
	assertTrue('引数なしは失敗', !parseArgs([]).ok, '');
	assertTrue('知らないオプションは失敗', !parseArgs(['fm.exe', '--nothing']).ok, '');
	assertTrue('--ini に値が無いと失敗', !parseArgs(['fm.exe', '--ini']).ok, '');
	assertTrue('パスの区切りを含む名前は失敗', !parseArgs(['a/fm.exe']).ok && !parseArgs(['a\\fm.exe']).ok, '');
	assertTrue('ワイルドカードを含む名前は失敗', !parseArgs(['f*.exe']).ok && !parseArgs(['f?.exe']).ok, '');
	assertTrue('.exe で終わらない名前は失敗', !parseArgs(['fm']).ok, '');
	assertEqual('Windows は受ける', true, isWindows('win32'));
	assertEqual('Windows 以外は断る', false, isWindows('linux'));
}

// ---- --ini の置き場 ----
console.log('--- --ini の置き場 ---');
{
	const r = path.join(root, 'tmp');
	assertEqual('tmp/ の下は受ける', true, isUnderTmp(path.join(r, 'a', 'x.ini'), root));
	assertEqual('相対パスの tmp/x.ini は受ける (カレントがルートのとき)', true, isUnderTmp(path.join(r, 'x.ini'), root));
	assertEqual('tmp/../etc/x.ini は断る', false, isUnderTmp(path.join(r, '..', 'etc', 'x.ini'), root));
	assertEqual('/ と \\ が混ざった tmp/../ も断る', false, isUnderTmp(r.replace(/\\/g, '/') + '\\..\\etc/x.ini', root));
	assertEqual('tmp/ の外は断る', false, isUnderTmp(path.join(root, 'etc', 'x.ini'), root));
	assertEqual('tmp-other/ は断る (前方一致で通さない)', false, isUnderTmp(path.join(root, 'tmp-other', 'x.ini'), root));
	assertEqual('tmp そのもの (ファイルでない) は断る', false, isUnderTmp(r, root));
}

// ---- tasklist の出力の読み ----
console.log('--- tasklist の出力の読み ---');
{
	const csv = '"fm.exe","1234","Console","1","12,345 K"\r\n"FM.EXE","5678","Console","1","9,000 K"\r\n"other.exe","42","Console","1","1 K"\r\n';
	assertEqual('名前が一致する行の PID を取る (大小は区別しない)', [1234, 5678], parseTasklistCsv(csv, 'fm.exe'));
	assertEqual('該当なしの案内の行 (英語) は読まない', [], parseTasklistCsv('INFO: No tasks are running which match the specified criteria.\r\n', 'fm.exe'));
	assertEqual('該当なしの案内の行 (化けた日本語) は読まない', [], parseTasklistCsv('���: �w�肳�ꂽ\r\n', 'fm.exe'));
	assertEqual('空の出力は 0 件', [], parseTasklistCsv('', 'fm.exe'));
	assertEqual('PID が数でない行は読まない', [], parseTasklistCsv('"fm.exe","abc","Console"\r\n', 'fm.exe'));
}

// ---- 止める手順 (止める部分を差し替える) ----
console.log('--- 止める手順 ---');

type Calls = { close: number[][]; kill: number[][]; slept: number };

/** 偽の部品。procs は「いま動いている PID」の関数。requestClose / forceKill の効き方は、試験ごとに決める */
function fakeDeps(opts: {
	all: () => number[];
	mine: () => number[];
	onClose?: (pids: number[]) => void;
	onKill?: (pids: number[]) => void;
}): { deps: Deps; calls: Calls } {
	const calls: Calls = { close: [], kill: [], slept: 0 };
	const deps: Deps = {
		listAll: () => opts.all(),
		listMine: () => opts.mine(),
		requestClose: (pids) => { calls.close.push(pids); opts.onClose?.(pids); },
		forceKill: (pids) => { calls.kill.push(pids); opts.onKill?.(pids); },
		sleep: async (ms) => { calls.slept += ms; },
	};
	return { deps, calls };
}

await (async () => {
	// 窓を持つ exe: 閉じる要求で止まる (強制終了は呼ばれない)
	let alive = [10, 11];
	const f = fakeDeps({ all: () => alive, mine: () => alive, onClose: () => { alive = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('閉じる要求で止まれば、強制終了を呼ばない', [], f.calls.kill);
	assertEqual('止めた PID を報告する', [10, 11], r.stopped);
	assertEqual('残りは無い', [], r.remaining);
})();

await (async () => {
	// 窓を持たない exe: 閉じる要求が効かず、強制終了で止まる
	let alive = [10, 11];
	const f = fakeDeps({ all: () => alive, mine: () => alive, onKill: () => { alive = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('強制終了に、残っている PID を渡す', [[10, 11]], f.calls.kill);
	assertEqual('強制終了で止まった PID を報告する', [10, 11], r.stopped);
	assertTrue('閉じる要求のあと、最大 3 秒待つ', f.calls.slept >= 3000 && f.calls.slept <= 3000 + 5000, 'slept=' + f.calls.slept);
})();

await (async () => {
	// 閉じる要求のあと、一部だけ消える: 残りだけを強制終了する
	let alive = [10, 11];
	const f = fakeDeps({ all: () => alive, mine: () => alive, onClose: () => { alive = [11]; }, onKill: () => { alive = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('強制終了は、残った PID だけ', [[11]], f.calls.kill);
	assertEqual('両方止まる', [10, 11], r.stopped);
})();

await (async () => {
	// 0 個: 何も呼ばない
	const f = fakeDeps({ all: () => [], mine: () => [] });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('0 個のときは、閉じる要求も強制終了も呼ばない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
	assertEqual('見つけた PID は無い', [], r.found);
	assertEqual('残りは無い', [], r.remaining);
})();

await (async () => {
	// --dry-run: 止めずに対象を出す
	const f = fakeDeps({ all: () => [10], mine: () => [10] });
	const r = await prepare('fm.exe', f.deps, { dryRun: true });
	assertEqual('--dry-run は、見つけた PID を出す', [10], r.found);
	assertEqual('--dry-run は、止めない', { close: [], kill: [], stopped: [] }, { close: f.calls.close, kill: f.calls.kill, stopped: r.stopped });
})();

await (async () => {
	// 強制終了しても残る (権限不足など): 残りに数える
	const f = fakeDeps({ all: () => [10], mine: () => [10] });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('止められなかった PID は、残りに数える', [10], r.remaining);
	assertEqual('止められなかった PID は、止めた分に入れない', [], r.stopped);
})();

await (async () => {
	// 別のユーザの分: 絞らない一覧と絞った一覧の PID の差。止めない・残りに数えない
	let mine = [10];
	const other = [99];
	const f = fakeDeps({ all: () => [...mine, ...other], mine: () => mine, onClose: () => { mine = []; } });
	const r = await prepare('fm.exe', f.deps, { dryRun: false });
	assertEqual('別のユーザの分の PID は、止める対象に入れない', [[10]], f.calls.close);
	assertEqual('別のユーザの分を、数だけ報告する', 1, r.others);
	assertEqual('別のユーザの分は、残りに数えない', [], r.remaining);
})();

await (async () => {
	// 2 回呼ぶ間に PID が入れ替わっても、差は PID の集合で取る (負の数にならない)
	const f = fakeDeps({ all: () => [10], mine: () => [10, 12], onClose: () => {} });
	const r = await prepare('fm.exe', f.deps, { dryRun: true });
	assertTrue('別のユーザの分は 0 以上', r.others >= 0, 'others=' + r.others);
})();

await (async () => {
	// 待ちの切り上げは「集めた PID が全部消えたら」。待ちの間に新しく起動されたものがあっても止まらない
	let phase = 'before';
	const f = fakeDeps({
		all: () => (phase === 'before' ? [10, 11] : [20]),
		mine: () => (phase === 'before' ? [10, 11] : [20]),
		onClose: () => { phase = 'after'; },
		onKill: () => { phase = 'killed'; },
	});
	const r = await prepare('fm.exe', f.deps, { dryRun: false, graceMs: 3000, verifyMs: 5000, stepMs: 500 });
	assertEqual('集めた PID が消えたら、強制終了を呼ばない', [], f.calls.kill);
	assertTrue('集めた PID が消えたら、待ちを切り上げる (3 秒を使い切らない)', f.calls.slept < 3000 + 5000, 'slept=' + f.calls.slept);
	assertEqual('確かめの間に起動された PID は、残りに数える', [20], r.remaining);
	assertEqual('その PID を「新しい PID」として分けて報告する', [20], r.newPids);
	assertEqual('集めた分は、止めた分に入れる', [10, 11], r.stopped);
})();

// ---- 終了コード (runCli。部品は差し替える) ----
console.log('--- 終了コードと検査の順 ---');

const tmpRoot = path.join(root, 'tmp', 'prepare-test-tests-' + process.pid + '-' + Date.now());
fs.mkdirSync(tmpRoot, { recursive: true });
const iniOk = path.join(tmpRoot, 'ok.ini');
fs.writeFileSync(iniOk, '[allow]\nexe = fm.exe\n');
const iniBad = path.join(tmpRoot, 'bad.ini');
fs.writeFileSync(iniBad, '[allow]\n');
const iniNone = path.join(tmpRoot, 'none.ini');

async function cli(argv: string[], deps?: Deps, platform = 'win32'): Promise<{ code: number; out: string; err: string }> {
	let out = '';
	let err = '';
	const code = await runCli(argv, { root, platform, out: (s) => { out += s + '\n'; }, err: (s) => { err += s + '\n'; } }, deps);
	return { code, out, err };
}

const idleDeps = (): { deps: Deps; calls: Calls } => fakeDeps({ all: () => [], mine: () => [] });

await (async () => {
	assertEqual('0 個は 0', 0, (await cli(['fm.exe', '--ini', iniOk], idleDeps().deps)).code);
	assertEqual('ini が無いと 3', 3, (await cli(['fm.exe', '--ini', iniNone], idleDeps().deps)).code);
	assertEqual('許可リストが空だと 3', 3, (await cli(['fm.exe', '--ini', iniBad], idleDeps().deps)).code);
	assertEqual('許可リストに無い名前は 4', 4, (await cli(['other.exe', '--ini', iniOk], idleDeps().deps)).code);
	assertEqual('--ini が tmp/ の外だと 4', 4, (await cli(['fm.exe', '--ini', path.join(root, 'etc', 'x.ini')], idleDeps().deps)).code);
	assertEqual('--ini の tmp/../ の抜けは 4', 4, (await cli(['fm.exe', '--ini', path.join(root, 'tmp', '..', 'etc', 'x.ini')], idleDeps().deps)).code);
	// 検査の順: OS → 引数の形 → ini の読み (3) → 許可の照合 (4)
	assertEqual('ini が無い + 許可外の名前 は 3', 3, (await cli(['other.exe', '--ini', iniNone], idleDeps().deps)).code);
	assertEqual('引数なし + ini が無い は 4', 4, (await cli(['--ini', iniNone], idleDeps().deps)).code);
	assertEqual('Windows 以外 + ini が無い は 4', 4, (await cli(['fm.exe', '--ini', iniNone], idleDeps().deps, 'linux')).code);
	// 許可外の名前を --dry-run と同時に指定しても 4 で、対象は出さない
	const d = await cli(['other.exe', '--dry-run', '--ini', iniOk], idleDeps().deps);
	assertEqual('--dry-run + 許可外の名前 は 4', 4, d.code);
	assertTrue('--dry-run + 許可外の名前は、対象を出さない', !d.out.includes('PID'), d.out);
	// 一部だけ許可リストにある場合は、何も止めない
	const f = fakeDeps({ all: () => [10], mine: () => [10] });
	const p = await cli(['fm.exe', 'other.exe', '--ini', iniOk], f.deps);
	assertEqual('一部だけ許可リストにあると 4', 4, p.code);
	assertEqual('一部だけ許可リストにあるときは、何も止めない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
})();

await (async () => {
	// 残りがあると 5
	const f = fakeDeps({ all: () => [10], mine: () => [10] });
	const r = await cli(['fm.exe', '--ini', iniOk], f.deps);
	assertEqual('止めたあとに残りがあると 5', 5, r.code);
	assertTrue('残りの PID を出す', r.out.includes('10'), r.out);
	// 内部の失敗は 6 (1 にならない)
	const boom: Deps = {
		listAll: () => { throw new Error('tasklist が起動できない'); },
		listMine: () => { throw new Error('tasklist が起動できない'); },
		requestClose: () => {}, forceKill: () => {}, sleep: async () => {},
	};
	const e = await cli(['fm.exe', '--ini', iniOk], boom);
	assertEqual('道具の内部の失敗は 6', 6, e.code);
	assertTrue('何を失敗したかを 1 行で出す', e.err.includes('tasklist が起動できない'), e.err);
})();

// ---- --json の形 ----
await (async () => {
	let mine = [10];
	const f = fakeDeps({ all: () => [...mine, 99], mine: () => mine, onClose: () => { mine = []; } });
	const r = await cli(['fm.exe', '--json', '--ini', iniOk], f.deps);
	let j: any = null;
	try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
	assertTrue('--json は JSON を出す', j !== null, r.out);
	assertEqual('--json の results[0] の項目', { name: 'fm.exe', found: [10], stopped: [10], remaining: [], others: 1, newPids: [] }, j?.results?.[0]);
	assertEqual('--json の ok', true, j?.ok);
})();

// ---- 自分のユーザで見つからないとき ・ 途中の失敗 ・ 新しい PID ----
const iniTwo = path.join(tmpRoot, 'two.ini');
fs.writeFileSync(iniTwo, '[allow]\nexe = fm.exe\nexe = b.exe\n');

await (async () => {
	// 自分のユーザで 0 件で、別のユーザの分だけある: 0 のまま、警告を出す (絞り込みが合わないのを、黙って通さない)
	const f = fakeDeps({ all: () => [99], mine: () => [] });
	const r = await cli(['fm.exe', '--ini', iniOk], f.deps);
	assertEqual('別のユーザの分だけのときは 0', 0, r.code);
	assertTrue('別のユーザの分だけのときは、警告を出す', r.err.includes('[警告]') && r.err.includes('1 件'), r.err);
	assertEqual('別のユーザの分は止めない', { close: [], kill: [] }, { close: f.calls.close, kill: f.calls.kill });
	// 何も無いときは、警告を出さない
	const z = await cli(['fm.exe', '--ini', iniOk], idleDeps().deps);
	assertTrue('何も無いときは、警告を出さない', !z.err.includes('[警告]'), z.err);
})();

await (async () => {
	// 2 つめの名前で内部の失敗: 1 つめを止めた報告は出し、6 で終える
	let mine = [10];
	const d: Deps = {
		listAll: (n) => { if (n === 'b.exe') { throw new Error('tasklist が応答しない'); } return mine; },
		listMine: (n) => { if (n === 'b.exe') { throw new Error('tasklist が応答しない'); } return mine; },
		requestClose: () => { mine = []; }, forceKill: () => {}, sleep: async () => {},
	};
	const r = await cli(['fm.exe', 'b.exe', '--ini', iniTwo], d);
	assertEqual('途中の名前の内部の失敗は 6', 6, r.code);
	assertTrue('それまでに止めた分の報告を出す', r.out.includes('fm.exe') && r.out.includes('10'), r.out);
	assertTrue('失敗の文を出す', r.err.includes('応答しない'), r.err);
})();

await (async () => {
	// 確かめの間に新しく起動されたものが残る: 5。「新しく起動された」と分けて報告する
	let mine = [10];
	const f = fakeDeps({ all: () => mine, mine: () => mine, onClose: () => { mine = [20]; } });
	const r = await cli(['fm.exe', '--ini', iniOk], f.deps);
	assertEqual('確かめの間に新しく起動されたものが残ると 5', 5, r.code);
	assertTrue('新しい PID を、分けて報告する', r.out.includes('新しく起動された') && r.out.includes('20'), r.out);
})();

// ---- 実プロセス (ping.exe のコピー) ----
console.log('--- 実プロセス ---');

const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const pingSrc = path.join(system32, 'ping.exe');
const dummyName = 'prepare-test-dummy-' + process.pid + '-' + Date.now() + '.exe';
const dummy = path.join(tmpRoot, dummyName);
const iniDummy = path.join(tmpRoot, 'dummy.ini');
const started: number[] = [];

function tasklistCount(name: string): number {
	const r = spawnSync('tasklist', ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq ' + name], { encoding: 'utf8', timeout: 10000 });
	return (r.stdout ?? '').split(/\r?\n/).filter((l) => l.startsWith('"')).length;
}

function startDummy(): void {
	// 止めないと残る長さ (60 回 ≒ 1 分)
	const c = spawn(dummy, ['-n', '60', '127.0.0.1'], { stdio: 'ignore', detached: true, windowsHide: true });
	c.unref();
	if (c.pid) { started.push(c.pid); }
}

function runTool(args: string[]): { code: number; out: string; err: string } {
	const r = spawnSync(process.argv[0], [tool, ...args], { encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

try {
	fs.copyFileSync(pingSrc, dummy);
	fs.writeFileSync(iniDummy, '[allow]\nexe = ' + dummyName + '\n');

	// 起動していない名前: 0 で終わる (tasklist の該当なしの案内の行を PID と取り違えない)
	{
		const r = runTool([dummyName, '--json', '--ini', iniDummy]);
		assertEqual('起動していない名前は 0', 0, r.code);
		let j: any = null;
		try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
		assertEqual('案内の行を PID として数えない (見つけた PID が 0 件)', [], j?.results?.[0]?.found);
	}

	// --dry-run: 止めない
	startDummy();
	startDummy();
	await new Promise((r) => setTimeout(r, 800));
	assertEqual('試験の準備: 2 つ起動している', 2, tasklistCount(dummyName));
	{
		const r = runTool([dummyName, '--dry-run', '--ini', iniDummy]);
		assertEqual('--dry-run は 0', 0, r.code);
		assertEqual('--dry-run は、止めない', 2, tasklistCount(dummyName));
	}

	// 実際に止める: 2 つ同時に、全部止まる
	{
		const r = runTool([dummyName, '--json', '--ini', iniDummy]);
		assertEqual('実際に止めると 0', 0, r.code);
		assertEqual('2 つとも止まる', 0, tasklistCount(dummyName));
		let j: any = null;
		try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
		assertEqual('止めた PID に、起動した 2 つが全部入る (強制終了の経路でも「止めた」に入る)', [...started].sort((x, y) => x - y), [...(j?.results?.[0]?.stopped ?? [])].sort((x: number, y: number) => x - y));
	}

	// 入口 (bin/prepare-test.cmd) を通す: 中身の終了コードがそのまま返り、引数がそのまま渡る
	{
		const binCmd = path.join(root, 'bin', 'prepare-test.cmd');
		const e1 = spawnSync('cmd.exe', ['/d', '/c', binCmd], { encoding: 'utf8', timeout: 60000 });
		assertEqual('入口 (cmd): 引数なしは 4 (中身の終了コードが返る)', 4, e1.status);
		const e2 = spawnSync('cmd.exe', ['/d', '/c', binCmd, dummyName, '--dry-run', '--json', '--ini', iniDummy], { encoding: 'utf8', timeout: 60000 });
		let j: any = null;
		try { j = JSON.parse(e2.stdout ?? ''); } catch { /* 下で NG にする */ }
		assertEqual('入口 (cmd): 引数がそのまま渡る', { code: 0, name: dummyName }, { code: e2.status, name: j?.results?.[0]?.name });
	}

	// 許可リストに無い名前は、起動中でも止めない
	startDummy();
	await new Promise((r) => setTimeout(r, 800));
	{
		const other = 'prepare-test-other-' + process.pid + '.exe';
		const r = runTool([other, '--ini', iniDummy]);
		assertEqual('許可リストに無い名前は 4', 4, r.code);
		assertEqual('許可リストに無い名前では、起動中のものを止めない', 1, tasklistCount(dummyName));
	}

	// --json (実プロセス)
	{
		const r = runTool([dummyName, '--json', '--ini', iniDummy]);
		let j: any = null;
		try { j = JSON.parse(r.out); } catch { /* 下で NG にする */ }
		assertTrue('実プロセスの --json が読める', j !== null, r.out);
		assertEqual('実プロセスの --json: 1 つ止めた', 1, j?.results?.[0]?.stopped?.length);
	}
} finally {
	// 後始末の前に、試験が起動したものが残っていないかを数える (後始末で止める前の値を見る)
	assertEqual('試験の後に、試験が起動したプロセスが残っていない (後始末の前に数えた値)', 0, tasklistCount(dummyName));
	// 後始末: 残っていれば止め、0 個になるまで集め直してから、コピーと一時の置き場を消す
	for (const pid of started) { spawnSync('taskkill', ['/F', '/PID', String(pid), '/FI', 'IMAGENAME eq ' + dummyName], { timeout: 10000 }); }
	for (let i = 0; i < 10 && tasklistCount(dummyName) > 0; i++) { await new Promise((r) => setTimeout(r, 300)); }
	try {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	} catch (e) {
		ng('試験の一時の置き場を消せない (試験の置き場が tmp/ に残った)', e instanceof Error ? e.message : String(e));
	}
}

console.log('');
if (fail === 0) {
	console.log('=== ' + pass + ' 件すべて成功 ===');
	process.exit(0);
} else {
	console.log('=== ' + fail + ' 件失敗（成功 ' + pass + ' 件）===');
	process.exit(1);
}
