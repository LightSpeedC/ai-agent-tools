/*
	safe-push（複数の場所から書き換えられるリポジトリを、壊さずに GitHub と同期する）のテスト。
	計画は i261018-01。

	本物のリポジトリには触らない。tmp/ の下に、裸のリポジトリ（origin）と、
	その clone を 2 つ（a ・ b。別の PC の代わり）作る。

	人を表す値は tester1 ・ example.com のような仮の値にする（共通ルール「テストのルール」）。
	ホスト名は、出力のどこにも出さない決めなので、出ていないことも見る。

	時間のかかる動き（git の時間切れ ・ 全体の上限 ・ 同時に 2 本）は、
	push の前に動く pre-push フックで遅らせて作る。待ちの長さはテストだけが環境変数で縮める。

	遅い PC では、全件の試験 (run-all-tests.ps1) が RUN_ALL_TESTS_TIME_FACTOR で倍率 (1〜4) を渡す (i261226-01 の決定 341-A)。
	待ち ・ フックの眠り ・ 判定を、同じ倍率で延ばす。判定だけを延ばすと、フックを待つ不具合を見逃す。
	眠っているフックは、git を止めても残る。後始末は、眠りが終わるまで再試行する。
*/
import './test-mark.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
/** 番号で絞った回は、置き場を分ける。互いに影響しない番号を、同時に流せるようにする */
const part = (process.argv[2] ?? '').replace(/[^0-9]+/g, '-');
const work = path.join(root, 'tmp', 'safe-push-tests' + (part === '' ? '' : '-' + part + (process.versions.bun == null ? '-node' : '-bun')));
/** 直す前の本体で ❌ になるかを見るときだけ、SAFE_PUSH_TESTS_MAIN で別の本体を渡す */
const main = path.resolve(process.env.SAFE_PUSH_TESTS_MAIN || path.join(root, 'src', 'safe-push', 'main.ts'));

let pass = 0;
let fail = 0;
/** 遅くて狙った所まで届かず、確かめられなかった数。結果に出す */
let skip = 0;
function unchecked(name: string): void {
	skip++;
	console.log('  ⬜ [確かめていない] ' + name + '  (フックまで届かずに打ち切られました)');
}
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

function fwd(p: string): string {
	return p.split('\\').join('/');
}

// ---- 道具 ----

const given = Number(process.env.RUN_ALL_TESTS_TIME_FACTOR);
const Factor = given >= 1 && given <= 4 ? given : 1;
/** 遅い PC では延ばす時間 (ミリ秒) */
const scaled = (ms: number): number => Math.ceil(ms * Factor);
/** フックの眠り (秒)。sh の sleep は小数も受ける */
const hookSleep = (sec: number): string => 'sleep ' + (sec * Factor).toFixed(1);
/** 作業フォルダを消す。残ったフックの眠り (最長 5 秒 × 倍率) より長く待つ */
const clean = (): void => removeDirRetry(work, Math.ceil(20 * Factor));

const IdentityEnv = {
	GIT_AUTHOR_NAME: 'Tester One', GIT_AUTHOR_EMAIL: 'tester1@example.com',
	GIT_COMMITTER_NAME: 'Tester One', GIT_COMMITTER_EMAIL: 'tester1@example.com',
	GIT_TERMINAL_PROMPT: '0',
};
const BaseEnv = { ...process.env, ...IdentityEnv } as Record<string, string>;
// ロックの取り直しの間隔を縮める（本番は 3 秒）。回数は本番と同じ 4 回
const Fast = { SAFE_PUSH_TEST_LOCK_INTERVAL_MS: '150' };

/** 眠らせる試験で、一続きの上限と、ロックが古くなるまで (片付けの期限の元) に先に届かないようにする */
const LongRun = { SAFE_PUSH_TEST_RUN_MS: String(scaled(3 * 60 * 1000)), SAFE_PUSH_TEST_LOCK_STALE_MS: String(scaled(5 * 60 * 1000)), SAFE_PUSH_TEST_KILL_MS: String(scaled(15 * 1000)) };

type Result = { code: number; out: string; err: string };

function git(cwd: string, ...args: string[]): Result {
	const r = spawnSync('git', args, { cwd, env: BaseEnv, encoding: 'utf8', timeout: scaled(60000) });
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

/**
 * safe-push を流す。外側の打ち切りは、固まったときのためだけのもの。中の上限 (片付けも含めて 4 分半) より長くする。
 * 短いと、遅い PC で、まだ動いている回を止めて、終了コード -1 になる (12/30)
 */
function run(args: string[], env: Record<string, string> = {}): Result {
	const r = spawnSync(process.execPath, [main, ...args], { cwd: work, env: { ...BaseEnv, ...Fast, ...env }, encoding: 'utf8', timeout: scaled(5 * 60 * 1000) });
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

function runAsync(args: string[], env: Record<string, string> = {}): Promise<Result> {
	return new Promise((resolve) => {
		const c = spawn(process.execPath, [main, ...args], { cwd: work, env: { ...BaseEnv, ...Fast, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		let err = '';
		c.stdout.setEncoding('utf8');
		c.stderr.setEncoding('utf8');
		c.stdout.on('data', (d: string) => { out += d; });
		c.stderr.on('data', (d: string) => { err += d; });
		c.on('close', (code) => resolve({ code: code ?? -1, out: out.trim(), err: err.trim() }));
	});
}

type Env = { dir: string; origin: string; a: string; b: string };

/**
 * 裸のリポジトリと、clone 2 つを git で作る。最初の commit は a から送る。
 * 1 つでも失敗したら止める (壊れたものを、全部の試験へ配らない)
 */
function build(dir: string): Env & { refs: string } {
	const must = (cwd: string, ...args: string[]): string => {
		const r = git(cwd, ...args);
		if (r.code !== 0) { throw new Error('試験の材料を作れません: git ' + args[0] + ' (終了コード ' + r.code + ') ' + r.err); }
		return r.out;
	};
	fs.mkdirSync(dir, { recursive: true });
	const origin = fwd(path.join(dir, 'origin.git'));
	must(dir, 'init', '--bare', '-b', 'develop', origin);
	must(dir, 'clone', '-c', 'core.autocrlf=false', origin, 'a');
	const a = fwd(path.join(dir, 'a'));
	for (const f of ['x.txt', 'y.txt', 'z.txt']) { fs.writeFileSync(path.join(a, f), f + ' の最初の内容\n'); }
	fs.writeFileSync(path.join(a, 'README.txt'), '共通の 1 行目\n2 行目\n');
	must(a, 'add', '-A');
	must(a, 'commit', '-m', '最初');
	must(a, 'push', '-u', 'origin', 'develop');
	// 改行の変換は、clone の時点で切る。あとから切ると、b の全ファイルが CRLF で「変更あり」になる
	must(dir, 'clone', '-c', 'core.autocrlf=false', origin, 'b');
	const b = fwd(path.join(dir, 'b'));
	return { dir, origin, a, b, refs: must(dir, '--git-dir', origin, 'for-each-ref') };
}

/** fresh() が写す元。最初の 1 回だけ、git で作る */
let template: (Env & { refs: string }) | null = null;

/**
 * 裸のリポジトリと、clone 2 つ。毎回 git で作ると起動が 7 回要り、遅い PC で時間の多くを使うので、1 度作ったものを写す
 * (i261226-01 の 362。12/30 に 80 秒 → 0.1 秒)
 */
function fresh(name: string): Env {
	template ??= build(path.join(work, 'template'));
	const from = template.origin;
	const dir = path.join(work, name);
	fs.cpSync(template.dir, dir, { recursive: true, preserveTimestamps: true });
	const e = { dir, origin: fwd(path.join(dir, 'origin.git')), a: fwd(path.join(dir, 'a')), b: fwd(path.join(dir, 'b')) };
	for (const repo of [e.a, e.b]) {
		// 写しの上流が、写す元の origin を指したままにならないようにする
		const cfg = path.join(repo, '.git', 'config');
		const after = fs.readFileSync(cfg, 'utf8').replaceAll(from, () => e.origin);
		if (!after.includes(e.origin) || after.includes(from)) { throw new Error('写した clone の上流を書き換えられません: ' + name); }
		fs.writeFileSync(cfg, after);
		// reflog の説明 (clone: from …) にも残る。動きには関わらないが、写す元の場所を 1 つも残さない
		for (const f of fs.readdirSync(path.join(repo, '.git', 'logs'), { recursive: true, withFileTypes: true })) {
			if (!f.isFile()) { continue; }
			const p = path.join(f.parentPath, f.name);
			const text = fs.readFileSync(p, 'utf8');
			if (text.includes(from)) { fs.writeFileSync(p, text.replaceAll(from, () => e.origin)); }
		}
	}
	return e;
}

function write(repo: string, file: string, body: string): void {
	fs.writeFileSync(path.join(repo, file), body);
}
/** 無ければ空でない印を返す。例外にすると、消えたときに残りの試験が全部止まる */
function read(repo: string, file: string): string {
	try { return fs.readFileSync(path.join(repo, file), 'utf8'); } catch { return '(読めない)'; }
}

/** b から、別の PC が先に push した状態を作る */
function bPushes(e: Env, file: string, body: string): void {
	write(e.b, file, body);
	git(e.b, 'add', '-A');
	git(e.b, 'commit', '-m', 'b の変更 ' + file);
	git(e.b, 'push');
}

function originShow(e: Env, file: string): string {
	return git(e.dir, '--git-dir', e.origin, 'show', 'develop:' + file).out;
}

function hook(repo: string, name: string, script: string): void {
	const p = path.join(repo, '.git', 'hooks', name);
	fs.writeFileSync(p, '#!/bin/sh\n' + script + '\n');
	fs.chmodSync(p, 0o755);
}

/**
 * 5 秒 (× 倍率) 眠る pre-push フック。戻り値は、フックを待たずに終わったかの検査。
 * push の前の git の起動が遅い分を、判定に入れない。長さは、フックが始まってから測る。
 * フックまで届かずに打ち切られた回は、フックを待ったかを確かめたことにならないので、✅ にも ❌ にもせず、そう出す
 */
function slowHook(e: Env): { notWaited: (name: string) => void; reached: () => boolean } {
	const mark = path.join(e.dir, 'hook-started.txt');
	hook(e.a, 'pre-push', 'echo x > "' + fwd(mark) + '"\n' + hookSleep(5));
	const reached = (): boolean => fs.existsSync(mark);
	const notWaited = (name: string): void => {
		const now = Date.now();
		if (!reached()) { unchecked(name); return; }
		const ms = now - fs.statSync(mark).mtimeMs;
		check(name, ms < scaled(4500), 'フックの始めから ' + Math.round(ms) + ' ミリ秒');
	};
	return { notWaited, reached };
}

/** 名前が git の node を置いたフォルダ。1 回だけ作る (git-shim.ts) */
let shimDir = '';
function realGit(): string {
	const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['git'], { encoding: 'utf8' });
	return (r.stdout ?? '').split('\n')[0].trim();
}
function nodePath(): string {
	const r = spawnSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' });
	return (r.stdout ?? '').trim();
}
/** 狙った git だけを、眠らせる ・ 失敗させる環境変数。match は引数を空白でつないだものに当てる */
function shim(e: Env, mode: 'sleep' | 'fail' | 'empty' | 'pass', match: string, nth: number = 1): { env: Record<string, string>; hits: () => number } {
	if (shimDir === '') {
		shimDir = path.join(work, 'shim');
		fs.mkdirSync(shimDir, { recursive: true });
		fs.copyFileSync(nodePath(), path.join(shimDir, process.platform === 'win32' ? 'git.exe' : 'git'));
	}
	const log = path.join(e.dir, 'shim-log.txt');
	// Windows の環境変数の名前は Path のことがある。同じ名前で上書きしないと、2 つ並んで元のほうが使われうる
	const pathKey = Object.keys(BaseEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
	const env: Record<string, string> = {
		[pathKey]: shimDir + path.delimiter + BaseEnv[pathKey],
		NODE_OPTIONS: '--import ' + pathToFileURL(path.join(here, 'git-shim.ts')).href,
		GIT_SHIM_REAL: realGit(), GIT_SHIM_MATCH: match, GIT_SHIM_NTH: String(nth), GIT_SHIM_MODE: mode, GIT_SHIM_LOG: log,
	};
	// 眠らせた 1 回だけが時間切れになる長さ。ほかの git は、当て木の起動 (node) を足しても収まるようにする。
	// 4 倍の PC で git push が 20 秒、git pull が 35 秒を超えた (12/28)。倍率より多めに延ばす (1 倍で 5 秒、4 倍で 50 秒)
	// 眠りの間に一続きの上限 (本番は 3 分) に先に届かないよう、そちらも延ばす
	Object.assign(env, LongRun);
	if (mode === 'sleep') { env.SAFE_PUSH_TEST_CALL_MS = String(5000 + Math.ceil((Factor - 1) * 15000)); }
	return { env, hits: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0) };
}

/**
 * s.txt を通す filter を a に付け、nth 回目だけ、stop() を呼ぶまで止まらせる (最長 5 分)。
 * clean は git add、smudge は取り込みの切り替え (1 回目) と、手元の commit の載せ直し (2 回目) で動く
 */
function holdFilter(e: Env, kind: 'clean' | 'smudge', nth: number): { env: Record<string, string>; reached: () => boolean; stop: () => void } {
	const at = (n: string): string => fwd(path.join(e.dir, n));
	fs.writeFileSync(at('filter.sh'), [
		'echo x >> "' + at('filter-count.txt') + '"',
		'if [ "$(wc -l < "' + at('filter-count.txt') + '")" -eq ' + nth + ' ]; then',
		'  echo x > "' + at('filter-reached.txt') + '"',
		'  i=0; while [ ! -e "' + at('filter-stop.txt') + '" ] && [ $i -lt 150 ]; do sleep 2; i=$((i+1)); done',
		'fi',
		'cat',
	].join('\n') + '\n');
	git(e.a, 'config', 'filter.hold.' + kind, 'sh "' + at('filter.sh') + '"');
	fs.writeFileSync(path.join(e.a, '.git', 'info', 'attributes'), 's.txt filter=hold\n');
	return {
		env: { SAFE_PUSH_TEST_CALL_MS: String(5000 + Math.ceil((Factor - 1) * 15000)), ...LongRun },
		reached: () => fs.existsSync(at('filter-reached.txt')),
		stop: () => fs.writeFileSync(at('filter-stop.txt'), 'x'),
	};
}
/**
 * a の取得の途中で、別のセッションが同じ HEAD から rebase を始めた形 (orig-head だけの rebase-merge) を作る。
 * hold なら、stop() を呼ぶまで取得を止める (最長 5 分)。other が偽なら、rebase は作らずに止めるだけ
 */
function duringFetch(e: Env, hold: boolean, other: boolean): { env: Record<string, string>; reached: () => boolean; stop: () => void; orig: string } {
	const at = (n: string): string => fwd(path.join(e.dir, n));
	const dir = fwd(path.join(e.a, '.git', 'rebase-merge'));
	fs.writeFileSync(at('upload.sh'), [
		...(other ? ['mkdir -p "' + dir + '"', 'echo ' + git(e.a, 'rev-parse', 'HEAD').out + ' > "' + dir + '/orig-head"'] : []),
		'echo x > "' + at('fetch-reached.txt') + '"',
		...(hold ? ['i=0; while [ ! -e "' + at('fetch-stop.txt') + '" ] && [ $i -lt 150 ]; do sleep 2; i=$((i+1)); done'] : []),
		'exec git-upload-pack "$@"',
	].join('\n') + '\n');
	git(e.a, 'config', 'remote.origin.uploadpack', 'sh "' + at('upload.sh') + '"');
	return {
		// 止めない回は、遅い PC でも時間切れにならないようにする (12/30 に、4 倍の PC で本番の 60 秒を超えた)
		env: { SAFE_PUSH_TEST_CALL_MS: String(hold ? 5000 + Math.ceil((Factor - 1) * 15000) : scaled(60000)), ...LongRun },
		reached: () => fs.existsSync(at('fetch-reached.txt')),
		stop: () => fs.writeFileSync(at('fetch-stop.txt'), 'x'),
		orig: path.join(dir, 'orig-head'),
	};
}
/** 30 行の s.txt。離れた行を変えれば、ぶつからない */
const Lines = (changed: Record<number, string>): string => Array.from({ length: 30 }, (_, i) => changed[i] ?? 'line ' + i).join('\n') + '\n';
function rebaseLeft(repo: string): boolean {
	return fs.existsSync(path.join(repo, '.git', 'rebase-merge')) || fs.existsSync(path.join(repo, '.git', 'rebase-apply'));
}
function indexLock(repo: string): string {
	return path.join(repo, '.git', 'index.lock');
}

function lockPath(repo: string): string {
	return path.join(repo, '.git', 'safe-push.lock');
}
function writeLock(repo: string, host: string, pid: number, startedMs: number): void {
	fs.writeFileSync(lockPath(repo), JSON.stringify({ host, pid, startedMs, started: 'テスト' }));
}

function sha(p: string): string {
	return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function jstLabel(offsetMs: number): string {
	const parts = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
		.formatToParts(new Date(Date.now() + offsetMs));
	const v = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
	return v('month') + '/' + v('day') + ' ' + v('hour') + ':' + v('minute');
}

const Host = os.hostname();

/** 流す番号。引数が無ければ全部 (例: node run-safe-push-tests.ts 21,22) */
const only = (process.argv[2] ?? '').split(',').filter((v) => v !== '').map(Number);
const want = (...numbers: number[]): boolean => only.length === 0 || numbers.some((v) => only.includes(v));

// ---- 準備 ----
clean();
fs.mkdirSync(work, { recursive: true });

console.log('=== safe-push のテスト ===');
if (only.length > 0) { console.log('  (' + only.join(',') + ' 番だけを流します)'); }
if (Factor > 1) { console.log('  (遅い PC なので、待ちと判定の時間を ' + Factor + ' 倍にしています)'); }

// ---- 1 ----
console.log('\n[1 変更も取り込むものも無い]');
if (want(1)) {
	const e = fresh('t01');
	const r = run([e.a, '--all']);
	check('何もせず終了コード 0', r.code === 0, JSON.stringify(r));
	check('出力は 1 行で「変更なし」', r.out.split('\n').length === 1 && r.out.includes('変更なし'), r.out);
	check('ロックが残らない', !fs.existsSync(lockPath(e.a)));
}

// ---- 2 / 17 ----
console.log('\n[2 --all ・ 引数の組み合わせ ・ 17 commit のメッセージ]');
if (want(2, 17)) {
	const e = fresh('t02');
	write(e.a, 'x.txt', 'x を変えた\n');
	const before = git(e.a, 'rev-parse', 'HEAD').out;
	const bad1 = run([e.a]);
	const bad2 = run([e.a, '--all', 'x.txt']);
	check('パスも --all も無ければ終了コード 5', bad1.code === 5, JSON.stringify(bad1));
	check('--all とパスの両方を渡しても終了コード 5', bad2.code === 5, JSON.stringify(bad2));
	check('止めたときは何も載せない', git(e.a, 'rev-parse', 'HEAD').out === before && git(e.a, 'status', '--porcelain').out.includes('x.txt'));
	const r = run([e.a, '--all']);
	check('--all で終了コード 0', r.code === 0, JSON.stringify(r));
	check('a の変更が裸のリポジトリに載る', originShow(e, 'x.txt') === 'x を変えた', originShow(e, 'x.txt'));
	const subject = git(e.dir, '--git-dir', e.origin, 'log', '-1', '--format=%s', 'develop').out;
	check('commit のメッセージは safe-push yyyy/mm/dd hh:mm:ss（JST）', /^safe-push \d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d$/.test(subject), subject);
}

// ---- 3 ----
console.log('\n[3 名指し]');
if (want(3)) {
	const e = fresh('t03');
	write(e.a, 'x.txt', 'x を変えた\n');
	write(e.a, 'y.txt', 'y を変えた（書きかけ）\n');
	const r = run([e.a, 'x.txt']);
	check('終了コード 0', r.code === 0, JSON.stringify(r));
	check('指したパスだけが載る', originShow(e, 'x.txt') === 'x を変えた' && originShow(e, 'y.txt') === 'y.txt の最初の内容');
	// git() は出力の前後の空白を削る。先頭の行の「 M」の空白も落ちるので、「M y.txt」で見る
	check('ほかの変更は未 commit のまま残る', git(e.a, 'status', '--porcelain').out.includes('M y.txt'));
	check('書きかけの中身も同じ', read(e.a, 'y.txt') === 'y を変えた（書きかけ）\n');
}

// ---- 4 ----
console.log('\n[4 取り込んでから送る]');
if (want(4)) {
	const e = fresh('t04');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	write(e.a, 'x.txt', 'a が x を変えた\n');
	const r = run([e.a, '--all']);
	check('終了コード 0', r.code === 0, JSON.stringify(r));
	check('両方の変更が裸のリポジトリにある', originShow(e, 'x.txt') === 'a が x を変えた' && originShow(e, 'z.txt') === 'b が z を変えた');
	check('履歴は一直線（マージの commit が無い）', git(e.a, 'rev-list', '--merges', '--count', 'HEAD').out === '0');
	check('a の作業フォルダにも b の変更が入る', read(e.a, 'z.txt') === 'b が z を変えた\n');
}

// ---- 5 / 15 ----
console.log('\n[5 名指しで書きかけが残る（取り込まずに push だけ試す）・ 15 push は やり直さない]');
if (want(5, 15)) {
	const e = fresh('t05a');
	write(e.a, 'x.txt', 'x を変えた\n');
	write(e.a, 'y.txt', '書きかけ\n');
	const r = run([e.a, 'x.txt']);
	check('別の clone が先に push していなければ通る（終了コード 0）', r.code === 0, JSON.stringify(r));
	check('取り込まなかったことを出力に書く', r.out.includes('取り込みは行いませんでした'), r.out);
	check('書きかけは残る', git(e.a, 'status', '--porcelain').out.includes('M y.txt'));
}
if (want(5, 15)) {
	const e = fresh('t05b');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	const counter = fwd(path.join(e.dir, 'push-count.txt'));
	hook(e.a, 'pre-push', 'echo x >> "' + counter + '"');
	write(e.a, 'x.txt', 'x を変えた\n');
	write(e.a, 'y.txt', '書きかけ\n');
	const r = run([e.a, 'x.txt']);
	check('別の clone が先に push していたら、終了コード 4', r.code === 4, JSON.stringify(r));
	check('push は 1 回だけ（やり直さない）', fs.existsSync(counter) && fs.readFileSync(counter, 'utf8').trim().split('\n').length === 1);
	check('a の commit は手元に残る', git(e.a, 'log', '-1', '--format=%s').out.startsWith('safe-push '));
	check('裸のリポジトリは変わらない', originShow(e, 'x.txt') === 'x.txt の最初の内容');
	check('書きかけは消えない', read(e.a, 'y.txt') === '書きかけ\n');
	check('エラーは標準エラーに出る', r.err.includes('push に失敗'), r.err);
}

// ---- 6 ----
console.log('\n[6 同じ箇所でぶつかる]');
if (want(6)) {
	const e = fresh('t06');
	bPushes(e, 'README.txt', 'b が 1 行目を変えた\n2 行目\n');
	write(e.a, 'README.txt', 'a が 1 行目を変えた\n2 行目\n');
	const r = run([e.a, '--all']);
	check('終了コード 3', r.code === 3, JSON.stringify(r));
	check('ぶつかったファイル名を出す', r.err.includes('README.txt'), r.err);
	check('rebase の途中の状態が残らない', !fs.existsSync(path.join(e.a, '.git', 'rebase-merge')) && !fs.existsSync(path.join(e.a, '.git', 'rebase-apply')));
	check('a の commit は消えず、中身も a のまま', git(e.a, 'log', '-1', '--format=%s').out.startsWith('safe-push ') && read(e.a, 'README.txt') === 'a が 1 行目を変えた\n2 行目\n');
	check('ロックが残らない', !fs.existsSync(lockPath(e.a)));
}

// ---- 7 ----
console.log('\n[7 追跡していない新しいファイルだけが残る]');
if (want(7)) {
	const e = fresh('t07');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	write(e.a, 'u.txt', '新しいファイル\n');
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, 'x.txt']);
	check('ふつうに取り込んで同期できる（終了コード 0）', r.code === 0, JSON.stringify(r));
	check('b の変更も a の変更も裸のリポジトリにある', originShow(e, 'x.txt') === 'x を変えた' && originShow(e, 'z.txt') === 'b が z を変えた');
	check('新しいファイルは追跡されないまま残る', git(e.a, 'status', '--porcelain').out.includes('?? u.txt'));
}

// ---- 8 ----
console.log('\n[8 同じ clone で 2 本を同時に呼ぶ]');
if (want(8)) await (async () => {
	const e = fresh('t08');
	write(e.a, 'f1.txt', '1\n');
	write(e.a, 'f2.txt', '2\n');
	const log = fwd(path.join(e.dir, 'hook-log.txt'));
	hook(e.a, 'pre-push', 'echo start >> "' + log + '"\n' + hookSleep(1) + '\necho end >> "' + log + '"');
	// 待ちの間隔を長くして、2 本目が 1 本目の終わりまで待てるようにする (1 本目は、ロックを持つ間に git を 10 回起動する)。
	// 4 倍の PC で、16 秒おきの 3 回 (48 秒) では足りなかった (12/28)。1 倍で 4 秒、4 倍で 40 秒
	const env = { SAFE_PUSH_TEST_LOCK_INTERVAL_MS: String(4000 + Math.ceil((Factor - 1) * 12000)) };
	const [r1, r2] = await Promise.all([runAsync([e.a, 'f1.txt'], env), runAsync([e.a, 'f2.txt'], env)]);
	check('どちらも終了コード 0', r1.code === 0 && r2.code === 0, JSON.stringify([r1, r2]));
	const seq = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').join(',') : '';
	check('一続きが重ならない（start, end が交互）', seq === 'start,end,start,end', seq + ' ' + JSON.stringify([r1, r2]));
	check('どちらの変更も裸のリポジトリにある', originShow(e, 'f1.txt') === '1' && originShow(e, 'f2.txt') === '2');
	check('ロックが残らない', !fs.existsSync(lockPath(e.a)));
})();

// ---- 9 ----
console.log('\n[9 ロックが取れない]');
if (want(9)) {
	const e = fresh('t09');
	write(e.a, 'x.txt', 'x を変えた\n');
	writeLock(e.a, Host, process.pid, Date.now());
	const lockBefore = fs.readFileSync(lockPath(e.a), 'utf8');
	const t0 = Date.now();
	const r = run([e.a, '--all']);
	const ms = Date.now() - t0;
	check('待ちを使い切って、飛ばして終了コード 0', r.code === 0 && r.out.includes('飛ばしました'), JSON.stringify(r));
	check('3 秒おきの 3 回ぶんの待ちを取る（テストでは 150 ミリ秒 × 3）', ms >= 400, ms + ' ミリ秒');
	check('ロックを壊さない', fs.existsSync(lockPath(e.a)) && fs.readFileSync(lockPath(e.a), 'utf8') === lockBefore);
	check('何も載せない', git(e.a, 'status', '--porcelain').out.includes('x.txt'));
}

// ---- 10 ----
console.log('\n[10 残ったロック]');
if (want(10)) {
	const dead = spawnSync(process.execPath, ['-e', '0']).pid ?? 0;
	const e1 = fresh('t10a');
	write(e1.a, 'x.txt', 'x を変えた\n');
	writeLock(e1.a, Host, dead, Date.now());
	const r1 = run([e1.a, '--all']);
	check('同じホストで pid が無いロックは、期限を待たず取り除いて進む', r1.code === 0 && originShow(e1, 'x.txt') === 'x を変えた', JSON.stringify(r1));
	check('取り除いたことを報告する（ホスト名は出さない）', r1.out.includes('古いロック') && !r1.out.includes(Host), r1.out);
	check('終わったらロックが無い', !fs.existsSync(lockPath(e1.a)));

	const e2 = fresh('t10b');
	write(e2.a, 'x.txt', 'x を変えた\n');
	writeLock(e2.a, 'other-host-1', 1, Date.now());
	const r2 = run([e2.a, '--all']);
	check('別のホストのロックは、期限内なら取り除かない（飛ばして 0）', r2.code === 0 && r2.out.includes('飛ばしました') && fs.existsSync(lockPath(e2.a)), JSON.stringify(r2));

	const e3 = fresh('t10c');
	write(e3.a, 'x.txt', 'x を変えた\n');
	writeLock(e3.a, 'other-host-1', 1, Date.now() - 6 * 60 * 1000);
	const r3 = run([e3.a, '--all']);
	check('別のホストのロックは、5 分を過ぎたら取り除く', r3.code === 0 && originShow(e3, 'x.txt') === 'x を変えた' && r3.out.includes('古いロック'), JSON.stringify(r3));

	const e4 = fresh('t10d');
	write(e4.a, 'x.txt', 'x を変えた\n');
	writeLock(e4.a, Host, process.pid, Date.now() - 6 * 60 * 1000);
	const r4 = run([e4.a, '--all']);
	check('同じホストで pid が生きていても、5 分を過ぎたら取り除く', r4.code === 0 && originShow(e4, 'x.txt') === 'x を変えた' && r4.out.includes('古いロック'), JSON.stringify(r4));

	const e5 = fresh('t10e');
	write(e5.a, 'x.txt', 'x を変えた\n');
	const other = '{"host":"other-host-2","pid":1,"startedMs":' + Date.now() + ',"started":"テスト"}';
	hook(e5.a, 'pre-push', 'printf \'%s\' \'' + other + '\' > "$(git rev-parse --absolute-git-dir)/safe-push.lock"');
	const r5 = run([e5.a, '--all']);
	check('放すのは自分のロックだけ（持ち主が変わっていたら消さない）', r5.code === 0 && fs.existsSync(lockPath(e5.a)) && fs.readFileSync(lockPath(e5.a), 'utf8') === other, JSON.stringify(r5));
}

// ---- 11 / 18 ----
console.log('\n[11 git の時間切れ ・ 18 一続き全体の上限]');
if (want(11, 18)) {
	const e = fresh('t11');
	const slow = slowHook(e);
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all'], { SAFE_PUSH_TEST_CALL_MS: String(scaled(1000)) });
	slow.notWaited('待ちすぎない（5 秒のフックを待たずに終わる）');
	check('git が時間切れになったら、終了コード 1', r.code === 1 && r.err.includes('時間切れ'), JSON.stringify(r));
	check('ロックが残らない', !fs.existsSync(lockPath(e.a)));
	// push より前の add や commit で打ち切られた回は、commit が無いのが正しい
	if (slow.reached()) { check('commit は手元に残る', git(e.a, 'log', '-1', '--format=%s').out.startsWith('safe-push ')); }
	else { unchecked('commit は手元に残る'); }
}
if (want(11, 18)) {
	const e = fresh('t18');
	const slow = slowHook(e);
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all'], { SAFE_PUSH_TEST_RUN_MS: String(scaled(1500)) });
	slow.notWaited('上限で打ち切る（5 秒のフックを待たずに終わる）');
	check('一続き全体が上限を超えたら、終了コード 1', r.code === 1 && r.err.includes('上限'), JSON.stringify(r));
	check('ロックが残らない', !fs.existsSync(lockPath(e.a)));
}

// ---- 12 ----
console.log('\n[12 使わない操作]');
if (want(12)) {
	const e = fresh('t12');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	write(e.a, 'x.txt', 'x を変えた\n');
	const cfg = path.join(e.a, '.git', 'config');
	const before = sha(cfg);
	const r = run([e.a, '--all']);
	check('終了コード 0', r.code === 0, JSON.stringify(r));
	check('.git/config が変わらない', sha(cfg) === before);
	check('stash が空', git(e.a, 'stash', 'list').out === '');
	// 説明のコメントには、使わない操作の名前が出てくる。コメントを除いたコードだけを見る
	// 本体は、同じフォルダの .ts に分けてある
	const srcDir = path.dirname(main);
	const src = fs.readdirSync(srcDir).filter((n) => n.endsWith('.ts')).map((n) => fs.readFileSync(path.join(srcDir, n), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	const forbidden = [/'stash'/, /--hard/, /'checkout'/, /'reset'/, /'clean'/];
	const hits = forbidden.filter((re) => re.test(src)).map(String);
	check('ソースに reset --hard ・ stash ・ checkout -- を呼ぶ記述が無い', hits.length === 0, hits.join(' '));
	const cfgCalls = src.match(/'config'[^\n]*/g) ?? [];
	check('git config は読むだけ（--get）', cfgCalls.every((l) => l.includes('--get')), cfgCalls.join(' | '));
}

// ---- 13 ----
console.log('\n[13 引数や置き場の誤り]');
if (want(13)) {
	const e = fresh('t13');
	const plain = path.join(work, 'plain-dir');
	fs.mkdirSync(plain, { recursive: true });
	const noUp = path.join(work, 'no-upstream');
	fs.mkdirSync(noUp, { recursive: true });
	git(noUp, 'init', '-b', 'develop');
	write(noUp, 'a.txt', 'a\n');
	git(noUp, 'add', '-A');
	git(noUp, 'commit', '-m', 'init');
	const detached = fresh('t13d');
	git(detached.a, 'checkout', '--detach');
	// 最上位でないフォルダ（親のリポジトリの中）を渡しても、親を同期してしまわないこと
	const sub = path.join(e.a, 'sub-dir');
	fs.mkdirSync(sub, { recursive: true });
	// 上流の片方だけがある ・ 値が無い形
	const half = (name: string, key: string): string => {
		const c = fresh(name);
		git(c.a, 'config', '--unset', 'branch.develop.' + key);
		return c.a;
	};
	// 正しい remote の後に、値の無い remote がある。最後の値を使うので、上流は無い
	const noValue = fresh('t13v').a;
	fs.appendFileSync(path.join(noValue, '.git', 'config'), '[branch "develop"]\n\tremote\n');
	// 大文字と小文字だけが違う名前の上流を、取り違えない
	const otherCase = half('t13c', 'remote');
	git(otherCase, 'config', 'branch.Develop.remote', 'origin');
	const NoUpstream = 'ブランチに上流がありません。';
	const NotWorkTree = 'git の作業フォルダではありません。';
	const cases: [string, string[], string][] = [
		['引数なし', [], 'リポジトリを最初の引数に渡してください。'],
		['リポジトリが無い', [path.join(work, 'missing-dir'), '--all'], 'リポジトリのフォルダがありません。'],
		['git の作業フォルダでない', [plain, '--all'], ''],
		['裸のリポジトリ', [e.origin, '--all'], NotWorkTree],
		['.git の中', [path.join(e.a, '.git'), '--all'], NotWorkTree],
		['リポジトリの最上位でないフォルダ', [sub, '--all'], 'リポジトリの最上位のフォルダを渡してください。'],
		['上流が無いブランチ', [noUp, '--all'], NoUpstream],
		['上流の remote だけが無い', [half('t13r', 'remote'), '--all'], NoUpstream],
		['上流の merge だけが無い', [half('t13m', 'merge'), '--all'], NoUpstream],
		['上流の remote に値が無い', [noValue, '--all'], NoUpstream],
		['大文字と小文字だけが違う名前の上流', [otherCase, '--all'], NoUpstream],
		['ブランチの先頭を指していない（detached）', [detached.a, '--all'], 'ブランチの先頭を指していません (detached HEAD)。'],
		['リポジトリの外のパス', [e.a, '../outside.txt'], 'リポジトリの外のパスです: ../outside.txt'],
		['存在せず、追跡もしていないパス', [e.a, 'nope.txt'], '存在せず、追跡もしていないパスです: nope.txt'],
		['知らないオプション', [e.a, '--all', '--message', 'x'], '知らないオプションです: --message'],
	];
	const codes: number[] = [];
	for (const [name, args, text] of cases) {
		const r = run(args);
		codes.push(r.code);
		// 文は、日時の後が全部同じかを見る。空のものは、置き場 (tmp が親のリポジトリの中か) で文が変わるので、終了コードだけを見る
		check(name + ' → 終了コード 5' + (text === '' ? '' : ' と、決まった文'), r.code === 5 && r.out === '' && (text === '' || r.err.replace(/^❌\d\d\/\d\d \d\d:\d\d /, '') === text), JSON.stringify(r));
		if (args.length > 0 && fs.existsSync(path.join(args[0], '.git'))) { check(name + ' → ロックが残らない', !fs.existsSync(lockPath(args[0]))); }
	}
	// 別の回が取り込んでいる間は、HEAD がブランチから外れる。誤りとせず、ロックを待つ
	writeLock(detached.a, Host, process.pid, Date.now());
	const busy = run([detached.a, '--all']);
	check('別の回がロックを持っている間は、ブランチから外れていても飛ばす（終了コード 0）', busy.code === 0 && busy.out.includes('飛ばしました'), JSON.stringify(busy));
	// Stop フックは 2 を「続ける」と読む。どの誤りでも 2 を返さないこと
	check('どの場合も 2 を返さない', codes.every((code) => code !== 2), codes.join(','));
}

// ブランチと上流は、.git/HEAD と、上流の設定の一覧から調べる (i261230-01)
if (want(13)) for (const [what, id, prepare, branch] of [
	['名前に大文字 ・ 斜線 ・ ピリオド ・ 日本語がある', 'n', (a: string): void => {
		git(a, 'checkout', '-b', 'Feature/a.b+c枝');
		git(a, 'push', '-u', 'origin', 'Feature/a.b+c枝');
	}, 'Feature/a.b+c枝'],
	// ファイルから読めない形は、git に聞き直す
	['.git/HEAD の行末が CRLF', 'c', (a: string): void => { fs.writeFileSync(path.join(a, '.git', 'HEAD'), 'ref: refs/heads/develop\r\n'); }, 'develop'],
	['参照を reftable に置く', 'r', (a: string): void => {
		// 古い git では、ここで失敗して、ふつうの置き場のまま残る。下の確かめで分かる
		git(a, 'refs', 'migrate', '--ref-format=reftable');
		// 上流の控えも移るので、そのまま同期できる
	}, 'develop'],
	['同じキーが複数あり、最後だけが正しい', 'k', (a: string): void => {
		const cfg = path.join(a, '.git', 'config');
		fs.writeFileSync(cfg, '[branch "develop"]\n\tremote = missing\n\tmerge = refs/heads/missing\n' + fs.readFileSync(cfg, 'utf8'));
	}, 'develop'],
	['ブランチと同じ名前のタグがある', 't', (a: string): void => { git(a, 'tag', 'develop'); }, 'develop'],
	['まだ commit が無いブランチ', 'u', (a: string): void => {
		git(a, 'checkout', '--orphan', 'fresh-start');
		git(a, 'config', 'branch.fresh-start.remote', 'origin');
		git(a, 'config', 'branch.fresh-start.merge', 'refs/heads/fresh-start');
	}, ''],
] as [string, string, (a: string) => void, string][]) {
	const e = fresh('t13-' + id);
	prepare(e.a);
	if (id === 'r' && !read(e.a, '.git/HEAD').includes('.invalid')) { skip++; console.log('  ⬜ [確かめていない] ' + what + '  (この git では、reftable の置き場を作れません)'); continue; }
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all']);
	if (branch === '') {
		// 取り込む先が無いので失敗するが、ブランチも上流も見つけて、commit までは進む
		check('上流を見つけて、commit まで進む（' + what + '）', r.code === 1 && r.err.includes('取り込みに失敗しました') && git(e.a, 'log', '-1', '--format=%s', 'refs/heads/fresh-start').out.startsWith('safe-push '), JSON.stringify(r));
		continue;
	}
	const sent = git(e.dir, '--git-dir', e.origin, 'show', 'refs/heads/' + branch + ':x.txt').out;
	check('上流を見つけて送る（' + what + '）', r.code === 0 && r.out.includes('push 済') && sent === 'x を変えた', sent + ' ' + JSON.stringify(r));
}

// ---- 14 ----
console.log('\n[14 出力]');
if (want(14)) {
	const e = fresh('t14');
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all']);
	const lines = r.out.split('\n');
	check('成功の出力は 1 行', lines.length === 1, r.out);
	const label = /^✅(\d\d\/\d\d \d\d:\d\d) /.exec(r.out);
	check('先頭に ✅ と JST の月/日 時:分', label != null && (label[1] === jstLabel(0) || label[1] === jstLabel(-60000)), r.out + ' / 期待 ' + jstLabel(0));
	check('ホスト名を含まない', !r.out.includes(Host) && !r.err.includes(Host));
	const e2 = fresh('t14b');
	bPushes(e2, 'README.txt', 'b が変えた\n2 行目\n');
	write(e2.a, 'README.txt', 'a が変えた\n2 行目\n');
	const r2 = run([e2.a, '--all']);
	check('失敗の出力も 1 行で、先頭に ❌', r2.err.split('\n').length === 1 && r2.err.startsWith('❌'), r2.err);
}

// ---- 16 / 19 ----
console.log('\n[16 浅い clone ・ 19 取り込みが 2 回失敗する]');
if (want(16, 19)) {
	const e = fresh('t16');
	const shallow = fwd(path.join(e.dir, 's'));
	git(e.dir, 'clone', '-c', 'core.autocrlf=false', '--depth', '1', 'file:///' + e.origin, 's');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	// 1 回目の rebase だけ、フックで失敗させる（git 自身の失敗として起こす）
	hook(shallow, 'pre-rebase', 'm="$(git rev-parse --absolute-git-dir)/pre-rebase-ran"\nif [ ! -e "$m" ]; then : > "$m"; exit 1; fi\nexit 0');
	write(shallow, 'x.txt', 'x を変えた\n');
	const was = git(shallow, 'rev-parse', '--is-shallow-repository').out;
	const r = run([shallow, '--all']);
	check('はじめは浅い clone', was === 'true', was);
	check('1 回目の取り込みが失敗しても、unshallow して 1 回やり直して通る（終了コード 0）', r.code === 0, JSON.stringify(r));
	check('浅い clone でなくなる', git(shallow, 'rev-parse', '--is-shallow-repository').out === 'false');
	check('両方の変更が裸のリポジトリにある', originShow(e, 'x.txt') === 'x を変えた' && originShow(e, 'z.txt') === 'b が z を変えた');
}
if (want(16, 19)) {
	const e = fresh('t19');
	const shallow = fwd(path.join(e.dir, 's'));
	git(e.dir, 'clone', '-c', 'core.autocrlf=false', '--depth', '1', 'file:///' + e.origin, 's');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	hook(shallow, 'pre-rebase', 'exit 1');
	write(shallow, 'x.txt', 'x を変えた\n');
	const r = run([shallow, '--all']);
	check('2 回目も失敗したら、終了コード 1 でエラーにする', r.code === 1 && r.err.includes('取り込み'), JSON.stringify(r));
	check('やり直しは 1 回だけ（unshallow のあと止まる）', git(shallow, 'rev-parse', '--is-shallow-repository').out === 'false');
	check('commit は手元に残り、ロックは残らない', git(shallow, 'log', '-1', '--format=%s').out.startsWith('safe-push ') && !fs.existsSync(lockPath(shallow)));
}

// ---- commit が失敗する ----
console.log('\n[commit が失敗する]');
if (want(20)) {
	const e = fresh('t20');
	hook(e.a, 'pre-commit', 'exit 1');
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all']);
	check('commit が失敗したら、終了コード 1', r.code === 1 && r.err.includes('commit'), JSON.stringify(r));
	check('push しない（裸のリポジトリは変わらない）', originShow(e, 'x.txt') === 'x.txt の最初の内容');
	check('変更は手元に残り、ロックは残らない', read(e.a, 'x.txt') === 'x を変えた\n' && !fs.existsSync(lockPath(e.a)));
}

// ---- 21 〜 26 (i261227-02 の数え方) ----
console.log('\n[21 送るものを数えられない]');
const Ahead = '^rev-list --count origin/develop\\.\\.HEAD$';
if (want(21)) {
	const e = fresh('t21b');
	write(e.a, 'x.txt', 'x を変えた\n');
	const s = shim(e, 'sleep', Ahead);
	const r = run([e.a, '--all'], s.env);
	check('数えるのが時間切れになったら、成功と言わず終了コード 1', r.code === 1 && r.err.includes('時間切れ') && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
	check('この回は送っていない', originShow(e, 'x.txt') === 'x.txt の最初の内容');
	check('commit は手元に残り、ロックは残らない', git(e.a, 'log', '-1', '--format=%s').out.startsWith('safe-push ') && !fs.existsSync(lockPath(e.a)));
	const again = run([e.a, '--all']);
	check('次の回が送る', again.code === 0 && originShow(e, 'x.txt') === 'x を変えた', JSON.stringify(again));
}

// 終了コード 0 でも、数字でない出力は 0 件とみなさない。失敗 (128) も同じ
if (want(21)) for (const mode of ['empty', 'fail'] as const) {
	const e = fresh('t21c-' + mode);
	write(e.a, 'x.txt', 'x を変えた\n');
	const s = shim(e, mode, Ahead);
	const r = run([e.a, '--all'], s.env);
	check('この回は送っていない（' + mode + '）', originShow(e, 'x.txt') === 'x.txt の最初の内容');
	check('数えた結果が' + (mode === 'empty' ? '空' : '失敗') + 'なら、成功と言わず終了コード 1', r.code === 1 && r.err.includes('数えられませんでした') && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
}

// 上流の控えが無いとき (360-A)。数えずに push を試す
if (want(21)) {
	// 控えが無く、書きかけがあって取り込まないとき
	const e = fresh('t21a');
	git(e.a, 'update-ref', '-d', 'refs/remotes/origin/develop');
	write(e.a, 'x.txt', 'x を変えた\n');
	write(e.a, 'y.txt', '書きかけ\n');
	const r = run([e.a, 'x.txt']);
	check('控えが無くても、push を試して送れる（終了コード 0）', r.code === 0 && originShow(e, 'x.txt') === 'x を変えた', JSON.stringify(r));
	check('送る件数が分からないことを書き、「push 済」と言い切らない', r.out.includes('push を試しました') && !r.out.includes('push 済'), r.out);
	check('書きかけは消えず、送られもしない', read(e.a, 'y.txt') === '書きかけ\n' && originShow(e, 'y.txt') === 'y.txt の最初の内容');
}
if (want(21)) {
	// 1 つのブランチだけの clone で、別のブランチにいる。取り込みは通るが、控えは出来ない
	const e = fresh('t21d');
	git(e.b, 'push', 'origin', 'develop:work');
	git(e.dir, 'clone', '-c', 'core.autocrlf=false', '--single-branch', '-b', 'develop', e.origin, 'one');
	const one = fwd(path.join(e.dir, 'one'));
	git(one, 'switch', '-c', 'work');
	git(one, 'config', 'branch.work.remote', 'origin');
	git(one, 'config', 'branch.work.merge', 'refs/heads/work');
	write(one, 'x.txt', 'x を変えた\n');
	const r = run([one, '--all']);
	check('控えが出来ない置き場でも、上流へ送れる', r.code === 0 && git(e.dir, '--git-dir', e.origin, 'show', 'work:x.txt').out === 'x を変えた', JSON.stringify(r));
}
if (want(21)) {
	const e = fresh('t21e');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	git(e.a, 'update-ref', '-d', 'refs/remotes/origin/develop');
	write(e.a, 'x.txt', 'x を変えた\n');
	write(e.a, 'y.txt', '書きかけ\n');
	const r = run([e.a, 'x.txt']);
	check('上流が先に進んでいれば拒否され、終了コード 4。上流は変わらない', r.code === 4 && originShow(e, 'x.txt') === 'x.txt の最初の内容' && originShow(e, 'z.txt') === 'b が z を変えた', JSON.stringify(r));
}

console.log('\n[22 上流の控えがまだ無い (取り込めば出来る)]');
if (want(22)) {
	const e = fresh('t22');
	git(e.a, 'update-ref', '-d', 'refs/remotes/origin/develop');
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all']);
	check('ふつうに同期できる（終了コード 0）', r.code === 0 && originShow(e, 'x.txt') === 'x を変えた', JSON.stringify(r));
}

console.log('\n[23 取り込みの前後の上流を読むのが時間切れ (件数の表示にしか使わない)]');
const Unknown = '取り込みの件数は数えられませんでした';
if (want(23)) for (const [nth, when] of [[1, '前'], [2, '後']] as [number, string][]) {
	const e = fresh('t23-' + nth);
	write(e.a, 'x.txt', 'x を変えた\n');
	const s = shim(e, 'sleep', '^rev-parse --verify --quiet origin/develop$', nth);
	const r = run([e.a, '--all'], s.env);
	check('取り込みの' + when + 'が時間切れでも、送る（終了コード 0）', r.code === 0 && originShow(e, 'x.txt') === 'x を変えた', JSON.stringify(r));
	check('件数が分からないと書く（取り込みの' + when + '）', r.out.includes(Unknown) && s.hits() === 2, s.hits() + ' ' + r.out);
}

console.log('\n[24 取り込んだ件数だけが数えられない]');
if (want(24)) for (const own of [true, false]) {
	const e = fresh('t24-' + own);
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	if (own) { write(e.a, 'x.txt', 'x を変えた\n'); }
	const s = shim(e, 'fail', '^rev-list --count [0-9a-f]+\\.\\.[0-9a-f]+$');
	const r = run([e.a, '--all'], s.env);
	const name = own ? '（手元の変更あり）' : '（取り込みだけ）';
	check('push は止めない' + name, r.code === 0 && s.hits() === 1 && (!own || originShow(e, 'x.txt') === 'x を変えた'), s.hits() + ' ' + JSON.stringify(r));
	check('件数が分からないと書き、「変更なし」と言わない' + name, r.out.includes(Unknown) && !r.out.includes('変更なし'), r.out);
}

console.log('\n[25 ぶつかったあと、rebase を取り消せない]');
if (want(25)) {
	const e = fresh('t25');
	bPushes(e, 'README.txt', 'b が 1 行目を変えた\n2 行目\n');
	write(e.a, 'README.txt', 'a が 1 行目を変えた\n2 行目\n');
	const s = shim(e, 'fail', '^rebase --abort$');
	const r = run([e.a, '--all'], s.env);
	check('終了コード 3 で、取り消せなかったことを書く', r.code === 3 && r.err.includes('README.txt') && r.err.includes('取り消せませんでした') && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
	check('rebase は途中のまま。「残してあります」とは言わず、次の手を書く', fs.existsSync(path.join(e.a, '.git', 'rebase-merge')) && !r.err.includes('残してあります') && /リポジトリの外へ控えて.*git rebase --abort/.test(r.err), r.err);
}

console.log('\n[26 浅い clone かを調べるのが時間切れ]');
if (want(26)) {
	const e = fresh('t26');
	hook(e.a, 'pre-rebase', 'exit 1');
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	write(e.a, 'x.txt', 'x を変えた\n');
	const s = shim(e, 'sleep', '^rev-parse --is-shallow-repository$');
	const r = run([e.a, '--all'], s.env);
	check('時間切れと書いて、終了コード 1', r.code === 1 && r.err.includes('時間切れ') && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
}

// ---- 27 〜 30 (361-A) ----
console.log('\n[27 始めに rebase の途中の残りがある]');
if (want(27)) for (const detached of [true, false]) {
	const name = detached ? '（HEAD が外れた形）' : '（ブランチのままの形）';
	const e = fresh('t27-' + detached);
	bPushes(e, 'README.txt', 'b が 1 行目を変えた\n2 行目\n');
	write(e.a, 'README.txt', 'a が 1 行目を変えた\n2 行目\n');
	git(e.a, 'commit', '-am', 'a の変更');
	git(e.a, 'pull', '--rebase');
	// 切り替えの途中で止まった残りは、HEAD がブランチを指したまま
	if (!detached) { fs.writeFileSync(path.join(e.a, '.git', 'HEAD'), 'ref: refs/heads/develop\n'); }
	write(e.a, 'x.txt', '止まった後に書いた\n');
	write(e.a, 'new.txt', '新しいノート\n');
	const head = git(e.a, 'rev-parse', 'HEAD', 'develop').out;
	const status = git(e.a, 'status', '--porcelain').out;
	const r = run([e.a, '--all']);
	check('終了コード 3 で止まり、先に控えることと取り消し方を書く' + name, r.code === 3 && /リポジトリの外へ控えて.*git rebase --abort/.test(r.err), JSON.stringify(r));
	check('add も commit も abort もしない' + name, rebaseLeft(e.a) && git(e.a, 'rev-parse', 'HEAD', 'develop').out === head && git(e.a, 'status', '--porcelain').out === status, git(e.a, 'status', '--porcelain').out);
	check('書いた変更は残り、ロックは残らない' + name, read(e.a, 'x.txt') === '止まった後に書いた\n' && read(e.a, 'new.txt') === '新しいノート\n' && !fs.existsSync(lockPath(e.a)));
}

console.log('\n[28 git add の途中で時間切れ]');
if (want(28)) {
	const e = fresh('t28');
	write(e.a, 's.txt', Lines({}));
	const h = holdFilter(e, 'clean', 1);
	const r = run([e.a, '--all'], h.env);
	check('終了コード 1 で、時間切れと書く', r.code === 1 && r.err.includes('時間切れ') && h.reached(), JSON.stringify(r));
	check('commit の前なので「commit は手元に」と言わない', !r.err.includes('commit は手元に') && r.err.includes('変更は手元に残してあります'), r.err);
	check('index.lock が残らず、片付けたことを書く', !fs.existsSync(indexLock(e.a)) && r.err.includes('片付けました'), r.err);
	h.stop();
	const again = run([e.a, '--all']);
	check('次の回が送る', again.code === 0 && originShow(e, 's.txt') === Lines({}).trim(), JSON.stringify(again));
}

console.log('\n[29 取り込みの途中で時間切れ]');
if (want(29)) for (const [nth, stage] of [[1, '切り替え'], [2, '載せ直し']] as [number, string][]) {
	const name = '（' + stage + '）';
	const e = fresh('t29-' + nth);
	write(e.a, 's.txt', Lines({}));
	git(e.a, 'add', '-A'); git(e.a, 'commit', '-m', 's'); git(e.a, 'push');
	git(e.b, 'pull');
	// 切り替えでは、名前の順で s.txt より前の新しいファイルが、先に書き出される
	write(e.b, 'new-b.txt', 'b の新しいファイル\n');
	bPushes(e, 's.txt', Lines({ 2: 'b が変えた' }));
	const mine = Lines({ 25: 'a が変えた' });
	write(e.a, 's.txt', mine);
	const h = holdFilter(e, 'smudge', nth);
	const r = run([e.a, '--all'], h.env);
	const reflog = git(e.a, 'reflog').out;
	check('終了コード 1 で、時間切れと片付けたことを書く' + name, r.code === 1 && r.err.includes('時間切れ') && r.err.includes('片付けました') && h.reached(), JSON.stringify(r));
	check('index.lock も rebase の途中も残らない' + name, !fs.existsSync(indexLock(e.a)) && !rebaseLeft(e.a) && git(e.a, 'symbolic-ref', '--short', '-q', 'HEAD').out === 'develop');
	check('手元の commit もファイルも元のまま' + name, git(e.a, 'log', '-1', '--format=%s').out.startsWith('safe-push ') && read(e.a, 's.txt') === mine && git(e.a, 'status', '--porcelain', '--untracked-files=no').out === '', git(e.a, 'status', '--porcelain').out);
	const stray = git(e.a, 'status', '--porcelain').out;
	check('取り込み側のファイルが追跡されずに残ったら、文に書く' + name, stray === '' ? !r.err.includes('new-b.txt') : stray === '?? new-b.txt' && r.err.includes('new-b.txt'), stray + ' / ' + r.err);
	h.stop();
	// 止めたはずの git が動き続けていれば、filter が進んだ後に rebase を終わらせる
	await new Promise((resolve) => setTimeout(resolve, scaled(4000)));
	check('止めた git は、後から動かない' + name, git(e.a, 'reflog').out === reflog, git(e.a, 'reflog').out);
	const again = run([e.a, '--all']);
	check('次の回が、両方の変更を送る' + name, again.code === 0 && originShow(e, 's.txt') === Lines({ 2: 'b が変えた', 25: 'a が変えた' }).trim(), JSON.stringify(again));
}

if (want(29)) {
	// 残ったファイルを調べられなければ、「残りなし」とみなさない
	const e = fresh('t29-unknown');
	write(e.a, 's.txt', Lines({}));
	git(e.a, 'add', '-A'); git(e.a, 'commit', '-m', 's'); git(e.a, 'push');
	git(e.b, 'pull');
	bPushes(e, 's.txt', Lines({ 2: 'b が変えた' }));
	write(e.a, 's.txt', Lines({ 25: 'a が変えた' }));
	const h = holdFilter(e, 'smudge', 1);
	const s = shim(e, 'fail', '^ls-files --others ');
	const r = run([e.a, '--all'], { ...s.env, ...h.env });
	h.stop();
	check('残ったファイルを調べられなければ、そう書く', r.code === 1 && r.err.includes('片付けました') && r.err.includes('確かめられませんでした') && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
}

console.log('\n[30 自分のものでない index.lock は消さない]');
if (want(30)) {
	const e = fresh('t30a');
	write(e.a, 'x.txt', 'x を変えた\n');
	fs.writeFileSync(indexLock(e.a), '');
	const r = run([e.a, '--all']);
	check('前からある index.lock は消さず、終了コード 1', r.code === 1 && fs.existsSync(indexLock(e.a)), JSON.stringify(r));
	check('add の失敗の文に、index.lock が残っていることと、消す前に確かめることを書く', r.err.includes('.git/index.lock が残っています') && r.err.includes('git status'), r.err);
}
if (want(30)) {
	// 名指しの commit は、中身のある index.lock を持ったままフックを待つ。止めると残る
	const e = fresh('t30d');
	const h = holdFilter(e, 'clean', 0);
	hook(e.a, 'pre-commit', 'i=0; while [ ! -e "' + fwd(path.join(e.dir, 'filter-stop.txt')) + '" ] && [ $i -lt 150 ]; do sleep 2; i=$((i+1)); done');
	write(e.a, 'x.txt', 'x を変えた\n');
	// safe-push の止める命令を、git が先の順に替える。フックが先に止まると、git が自分で index.lock を消す (i261231-02)
	let env: Record<string, string> = h.env;
	if (process.platform === 'win32') {
		fs.copyFileSync(nodePath(), path.join(e.dir, 'taskkill.exe'));
		const pathKey = Object.keys(BaseEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
		env = { ...env, [pathKey]: e.dir + path.delimiter + BaseEnv[pathKey], NODE_OPTIONS: '--import ' + pathToFileURL(path.join(here, 'git-shim.ts')).href, GIT_SHIM_TASKKILL: 'gitfirst' };
	}
	const r = run([e.a, 'x.txt'], env);
	const size = fs.existsSync(indexLock(e.a)) ? fs.statSync(indexLock(e.a)).size : -1;
	check('名指しの commit がフックで止まった残りは、消さずに、消し方を書く', r.code === 1 && r.err.includes('git commit') && size > 0 && r.err.includes('消していません') && r.err.includes('消してください'), size + ' バイト ' + JSON.stringify(r));
	if (process.platform === 'win32') {
		const mark = path.join(e.dir, 'gitfirst.txt');
		check('材料の確かめ: git を先に止める当て木を通った', fs.existsSync(mark) && Number(fs.readFileSync(mark, 'utf8')) >= 1, fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : '印がありません');
	}
	h.stop();
}
if (want(30)) {
	// push の間に、別の git が index.lock を作った
	const e = fresh('t30b');
	const h = holdFilter(e, 'clean', 0);
	hook(e.a, 'pre-push', ': > "' + fwd(indexLock(e.a)) + '"\ni=0; while [ ! -e "' + fwd(path.join(e.dir, 'filter-stop.txt')) + '" ] && [ $i -lt 150 ]; do sleep 2; i=$((i+1)); done');
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all'], h.env);
	check('push の間に出来た index.lock は消さない', r.code === 1 && r.err.includes('git push') && fs.existsSync(indexLock(e.a)) && !r.err.includes('片付けました'), JSON.stringify(r));
	h.stop();
}

if (want(30)) {
	// add がロックを取る前に、別の git がロックを取った。中身あり ・ 起動の前からあって後で書かれた (0 バイト)
	for (const [name, text, before] of [['中身がある', 'DIRC', false], ['起動の前からあった', '', true]] as [string, string, boolean][]) {
		const e = fresh('t30c-' + before);
		write(e.a, 'x.txt', 'x を変えた\n');
		if (before) { fs.writeFileSync(indexLock(e.a), ''); }
		const s = shim(e, 'sleep', '^add -A$');
		const r = run([e.a, '--all'], { ...s.env, GIT_SHIM_WRITE: indexLock(e.a), GIT_SHIM_TEXT: text });
		check('add の間でも、' + name + ' index.lock は消さず、そう書く', r.code === 1 && fs.existsSync(indexLock(e.a)) && r.err.includes('消していません') && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
	}
}

console.log('\n[31 早送りの取り込みの途中で時間切れ ・ 36 取得の途中で時間切れ]');
if (want(31)) {
	// 手元に送るものが無いと、rebase でなく早送りになる。途中で止めると、rebase の途中は無いのに、作業フォルダが半端になる
	const e = fresh('t31');
	write(e.a, 's.txt', Lines({}));
	git(e.a, 'add', '-A'); git(e.a, 'commit', '-m', 's'); git(e.a, 'push');
	git(e.b, 'pull');
	const theirs = Lines({ 2: 'b が変えた' });
	bPushes(e, 's.txt', theirs);
	const h = holdFilter(e, 'smudge', 1);
	const r = run([e.a, '--all'], h.env);
	check('終了コード 3 で、作業フォルダが半端かもしれないと書く', r.code === 3 && r.err.includes('半端') && h.reached() && !rebaseLeft(e.a), JSON.stringify(r));
	check('index.lock を消さない（消すと、半端なファイルを次の回が送る）', fs.existsSync(indexLock(e.a)), git(e.a, 'status', '--porcelain').out);
	h.stop();
	const again = run([e.a, '--all']);
	check('次の回も、半端なファイルを commit も push もしない', again.code !== 0 && originShow(e, 's.txt') === theirs.trim() && git(e.a, 'rev-list', '--count', 'origin/develop..HEAD').out === '0', JSON.stringify(again));
}

if (want(36)) for (const known of [true, false]) {
	// 取得の途中で止まっただけなら、作業フォルダは変わっていない。調べられなければ、半端でないとは言わない
	const e = fresh('t36-' + known);
	const h = duringFetch(e, true, false);
	const s = shim(e, 'fail', known ? '$^' : '^status --porcelain --untracked-files=no$');
	const r = run([e.a, '--all'], { ...s.env, ...h.env });
	h.stop();
	const ok = known ? r.code === 1 && !r.err.includes('半端') : r.code === 3 && r.err.includes('半端') && s.hits() === 1;
	check(known ? '取得の途中で止まり、作業フォルダが変わっていなければ、終了コード 1' : '作業フォルダを調べられなければ、終了コード 3 で、半端かもしれないと書く', ok && h.reached(), s.hits() + ' ' + JSON.stringify(r));
}

console.log('\n[32 ・ 35 別のセッションの rebase が、途中で始まる]');
if (want(35)) for (const hold of [true, false]) {
	// orig-head は、取り込む直前の HEAD と同じ。値の一致だけで見分けると、別のセッションの rebase を取り消す
	const name = hold ? '（取得で時間切れ）' : '（pull が断られる）';
	const e = fresh('t35-' + hold);
	bPushes(e, 'z.txt', 'b が z を変えた\n');
	write(e.a, 'x.txt', 'x を変えた\n');
	git(e.a, 'commit', '-am', 'a の変更');
	const h = duringFetch(e, hold, true);
	const r = run([e.a, '--all'], h.env);
	h.stop();
	check('同じ HEAD から始まった別の rebase も、取り消さず、終了コード 3' + name, r.code === 3 && fs.existsSync(h.orig) && r.err.includes(hold ? '時間切れ' : '取り込めませんでした') && r.err.includes('確かめられない') && h.reached(), JSON.stringify(r));
	check('記録のファイルが残らない' + name, !fs.existsSync(path.join(e.a, '.git', 'safe-push-trace.txt')));
}
if (want(32)) for (const [when, mode, match] of [['add', 'sleep', '^add -A$'], ['取り込みの直前', 'pass', '^status ']] as [string, 'sleep' | 'pass', string][]) {
	const e = fresh('t32-' + mode);
	write(e.a, 'x.txt', 'x を変えた\n');
	const orig = path.join(e.a, '.git', 'rebase-merge', 'orig-head');
	const s = shim(e, mode, match);
	const r = run([e.a, '--all'], { ...s.env, GIT_SHIM_WRITE: orig, GIT_SHIM_TEXT: '0'.repeat(40) + '\n' });
	check(when + 'の間に始まった rebase を、取り消さない', r.code === (mode === 'sleep' ? 1 : 3) && fs.existsSync(orig) && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
	check('変更は残り、ロックは残らない（' + when + '）', read(e.a, 'x.txt') === 'x を変えた\n' && !fs.existsSync(lockPath(e.a)));
}

console.log('\n[33 片付けられない]');
if (want(33)) for (const how of ['取り消しが時間切れ', '片付けの期限が過ぎた'] as const) {
	const e = fresh('t33-' + (how === '取り消しが時間切れ' ? 'slow' : 'late'));
	bPushes(e, 'README.txt', 'b が 1 行目を変えた\n2 行目\n');
	write(e.a, 'README.txt', 'a が 1 行目を変えた\n2 行目\n');
	const s = shim(e, 'sleep', '^rebase --abort$');
	// ロックが古くなるまでが 30 秒より短ければ、片付けの期限は、始めから過ぎている
	const late: Record<string, string> = how === '取り消しが時間切れ' ? {} : { SAFE_PUSH_TEST_LOCK_STALE_MS: '20000' };
	const r = run([e.a, '--all'], { ...s.env, ...late });
	check(how + 'なら、終了コード 3 で、残っていることと手順を書く', r.code === 3 && r.err.includes('取り消せませんでした') && r.err.includes('git rebase --abort') && rebaseLeft(e.a) && s.hits() === (how === '取り消しが時間切れ' ? 1 : 0), s.hits() + ' ' + JSON.stringify(r));
	check('ロックが残らない（' + how + '）', !fs.existsSync(lockPath(e.a)));
}
if (want(33) && process.platform === 'win32') for (const [sub, match, code] of [['add', '^add -A$', 1], ['pull', '^pull --rebase$', 3]] as [string, string, number][]) {
	// 止める命令が効かない。止まったと確かめられないうちは、片付けない。取り込みなら、後から半端になりうるので人に渡す
	const e = fresh('t33-kill-' + sub);
	const s = shim(e, 'sleep', match);
	const dir = path.join(work, 'shim-kill-' + sub);
	fs.cpSync(shimDir, dir, { recursive: true });
	fs.copyFileSync(path.join(shimDir, 'git.exe'), path.join(dir, 'taskkill.exe'));
	const pathKey = Object.keys(s.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all'], { ...s.env, [pathKey]: dir + path.delimiter + s.env[pathKey], SAFE_PUSH_TEST_KILL_MS: String(scaled(3000)), GIT_SHIM_WRITE: indexLock(e.a), GIT_SHIM_TEXT: '' });
	// 眠ったままの git (当て木) が残ると、最長 5 分、後始末の削除を妨げる。この 1 本だけを止める
	const pidFile = path.join(e.dir, 'shim-log.txt.pid');
	if (fs.existsSync(pidFile)) { try { process.kill(Number(fs.readFileSync(pidFile, 'utf8'))); } catch { /* すでに終わっている */ } }
	check('git を止められなければ、片付けず、そう書く（' + sub + '）', r.code === code && r.err.includes('止められなかった') && fs.existsSync(indexLock(e.a)) && !fs.existsSync(lockPath(e.a)), JSON.stringify(r));
}

console.log('\n[37 止める命令が 255 を返しても、全部止まっていれば片付ける]');
if (want(37) && process.platform === 'win32') {
	const e = fresh('t37');
	const s = shim(e, 'sleep', '^add -A$');
	fs.copyFileSync(path.join(shimDir, 'git.exe'), path.join(e.dir, 'taskkill.exe'));
	const pathKey = Object.keys(s.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all'], { ...s.env, [pathKey]: e.dir + path.delimiter + s.env[pathKey], GIT_SHIM_TASKKILL: '255', GIT_SHIM_WRITE: indexLock(e.a), GIT_SHIM_TEXT: '' });
	check('残った index.lock を片付け、「止められなかった」と言わない', r.code === 1 && r.err.includes('片付けました') && !r.err.includes('止められなかった') && !fs.existsSync(indexLock(e.a)) && s.hits() === 1, s.hits() + ' ' + JSON.stringify(r));
}

/**
 * 別のプロセスが、index.lock を、削除を許さない開き方で持つ (消すと EBUSY になる)。node の開き方では作れないので PowerShell を使う。
 * ready のファイルと index.lock が出来たら開く。pidFile があれば、中の番号のプロセスが終わってから 4.5 秒で放す。無ければ stop() まで持つ (最長 10 分)
 */
function holdLock(e: Env, ready: string, pidFile: string = ''): { held: () => boolean; stop: () => void } {
	const at = (n: string): string => path.join(e.dir, n);
	fs.writeFileSync(at('hold-lock.ps1'), [
		'param($Ready, $Lock, $Held, $Stop, $PidFile)',
		'$end = (Get-Date).AddMinutes(10)',
		'while (-not ((Test-Path -LiteralPath $Ready) -and (Test-Path -LiteralPath $Lock)) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 100 }',
		"$h = [IO.File]::Open($Lock, 'Open', 'Read', 'ReadWrite')",
		"Set-Content -LiteralPath $Held 'x'",
		'if ($PidFile) { $id = [int](Get-Content -LiteralPath $PidFile); while ((Get-Process -Id $id -ErrorAction SilentlyContinue) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 100 }; Start-Sleep -Milliseconds 4500 }',
		'else { while (-not (Test-Path -LiteralPath $Stop) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 200 } }',
		'$h.Close()',
	].join('\r\n') + '\r\n');
	const ps = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
	spawn(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', at('hold-lock.ps1'), ready, indexLock(e.a), at('held.txt'), at('hold-stop.txt'), ...(pidFile === '' ? [] : [pidFile])], { stdio: 'ignore', windowsHide: true });
	return { held: () => fs.existsSync(at('held.txt')), stop: () => fs.writeFileSync(at('hold-stop.txt'), 'x') };
}

console.log('\n[39 止めた後の index.lock を、別のプロセスが開いていて消せない]');
if (want(39) && process.platform === 'win32') {
	// 数秒で放す。1 回で諦めず、消せるまで試す
	const e = fresh('t39-short');
	const s = shim(e, 'sleep', '^add -A$');
	const pidFile = path.join(e.dir, 'shim-log.txt.pid');
	const h = holdLock(e, pidFile, pidFile);
	write(e.a, 'x.txt', 'x を変えた\n');
	const r = run([e.a, '--all'], { ...s.env, GIT_SHIM_WRITE: indexLock(e.a), GIT_SHIM_TEXT: '' });
	check('数秒で放されれば、片付ける', r.code === 1 && r.err.includes('片付けました') && !fs.existsSync(indexLock(e.a)) && h.held(), h.held() + ' ' + JSON.stringify(r));
	h.stop();
}
if (want(39) && process.platform === 'win32') {
	// 放されない。取り込みの途中なら、rebase の取り消しにも進まず、理由を書いて人に渡す
	const e = fresh('t39-long');
	write(e.a, 's.txt', Lines({}));
	git(e.a, 'add', '-A'); git(e.a, 'commit', '-m', 's'); git(e.a, 'push');
	git(e.b, 'pull');
	bPushes(e, 's.txt', Lines({ 2: 'b が変えた' }));
	write(e.a, 's.txt', Lines({ 25: 'a が変えた' }));
	const f = holdFilter(e, 'smudge', 1);
	const h = holdLock(e, path.join(e.dir, 'filter-reached.txt'));
	const r = run([e.a, '--all'], f.env);
	check('放されなければ、消さずに理由を書いて、終了コード 3', r.code === 3 && r.err.includes('消せない: EBUSY') && r.err.includes('git rebase --abort') && fs.existsSync(indexLock(e.a)) && rebaseLeft(e.a) && h.held() && f.reached(), h.held() + ' ' + JSON.stringify(r));
	check('手元の commit は残り、ロックは残らない', git(e.a, 'log', '-1', '--format=%s', 'develop').out.startsWith('safe-push ') && !fs.existsSync(lockPath(e.a)));
	h.stop();
	f.stop();
}

console.log('\n[38 置き場や上流を調べる git が時間切れ]');
if (want(38)) {
	const e = fresh('t38c');
	write(e.a, 'x.txt', 'x を変えた\n');
	const s = shim(e, 'sleep', '^config -z --get-regexp ');
	const r = run([e.a, '--all'], s.env);
	check('上流が無い (5) と言わず、時間切れと書いて終了コード 1', r.code === 1 && r.err.includes('時間切れ') && r.err.includes('(git config)') && s.hits() === 1 && !fs.existsSync(lockPath(e.a)), s.hits() + ' ' + JSON.stringify(r));
}
if (want(38)) {
	const e = fresh('t38');
	write(e.a, 'x.txt', 'x を変えた\n');
	// 最上位と .git の場所を、1 回で調べる (i261230-01)
	const s = shim(e, 'sleep', '^rev-parse --show-toplevel --absolute-git-dir$');
	const r = run([e.a, '--all'], s.env);
	check('置き場の誤り (5) と言わず、時間切れと書いて終了コード 1',r.code === 1 && r.err.includes('時間切れ') && r.err.includes('まだ何もしていません') && s.hits() === 1 && !fs.existsSync(lockPath(e.a)), s.hits() + ' ' + JSON.stringify(r));
}

console.log('\n[34 残り時間が無く、git を起動しない]');
if (want(34)) {
	const e = fresh('t34');
	write(e.a, 'x.txt', 'x を変えた\n');
	fs.writeFileSync(indexLock(e.a), '');
	const r = run([e.a, '--all'], { SAFE_PUSH_TEST_RUN_MS: '1' });
	check('上限と書いて終了コード 1。片付けには入らない', r.code === 1 && r.err.includes('上限') && !/片付け|index\.lock/.test(r.err) && fs.existsSync(indexLock(e.a)) && !fs.existsSync(lockPath(e.a)), JSON.stringify(r));
}

// どれかの試験が、写す元へ push していないか。していれば、後の試験の材料が変わっている
// (番号が 1 つも流れなかったときは template が無い。1 件も流れない回を成功にしないよう、ここでは数えない)
{
	const t = template as (Env & { refs: string }) | null;
	if (t != null) {
		console.log('\n[試験の材料]');
		// develop だけでなく、全部のブランチの名前と commit を比べる (21 番は別のブランチへ送る)
		const refs = git(t.dir, '--git-dir', t.origin, 'for-each-ref').out;
		check('写す元の裸のリポジトリは、作った直後のまま', t.refs.includes('refs/heads/develop') && refs === t.refs, refs + ' / ' + t.refs);
	}
}

// ---- 結果 ----
console.log('\n=== 結果 ===');
if (pass + fail === 0) {
	console.log('  1 件も流れませんでした (番号: ' + only.join(',') + ')');
	process.exit(1);
}
if (fail === 0) {
	clean();
	console.log('=== ' + pass + ' 件すべて成功' + (only.length > 0 ? ' (' + only.join(',') + ' 番だけ)' : '') + (skip > 0 ? ' ・ ⬜ 確かめていない ' + skip + ' 件' : '') + ' ===');
	process.exit(0);
}
console.log('  成功 ' + pass + ' 件 ・ 失敗 ' + fail + ' 件 ・ 確かめていない ' + skip + ' 件（材料は tmp/' + path.basename(work) + ' に残してあります）');
process.exit(1);
