/*
	safe-push が取り込みの途中で止まった後の試験の、材料と道具。
	run-safe-push-stop-tests.ts (次の回が止まるか) と run-safe-push-recover-tests.ts (戻すコマンド) が使う。

	強制終了は taskkill で作るので、Windows だけで流す。
	本物には触らない。リポジトリは tmp/ の下の、試験のファイルと番号と処理系ごとに別の置き場に作る。
	SAFE_PUSH_TESTS_MAIN で、試す本体を替えられる (既定は src/safe-push/main.ts)。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';
import { killGitFirst } from './kill-git-first.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const part = (process.argv[2] ?? '').replace(/[^0-9]+/g, '-');
/** 流している試験の名前から、頭の run- を除いたもの */
const suite = path.basename(process.argv[1] ?? '', '.ts').replace(/^run-/, '');
export const work = path.join(root, 'tmp', suite + (part === '' ? '' : '-' + part) + (process.versions.bun == null ? '-node' : '-bun'));
export const main = path.resolve(process.env.SAFE_PUSH_TESTS_MAIN || path.join(root, 'src', 'safe-push', 'main.ts'));
/** 同時に流す場面の数。待ちの多くは git の起動 */
const Lanes = 3;

export const given = Number(process.env.RUN_ALL_TESTS_TIME_FACTOR);
export const Factor = given >= 1 && given <= 4 ? given : 1;
export const scaled = (ms: number): number => Math.ceil(ms * Factor);
export const fwd = (p: string): string => p.split('\\').join('/');
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const Env: NodeJS.ProcessEnv = {
	...process.env,
	GIT_AUTHOR_NAME: 'Tester One', GIT_AUTHOR_EMAIL: 'tester1@example.com',
	GIT_COMMITTER_NAME: 'Tester One', GIT_COMMITTER_EMAIL: 'tester1@example.com',
	GIT_TERMINAL_PROMPT: '0',
	SAFE_PUSH_TEST_LOCK_INTERVAL_MS: '150', SAFE_PUSH_TEST_CALL_MS: String(scaled(60 * 1000)), SAFE_PUSH_TEST_RUN_MS: String(scaled(3 * 60 * 1000)),
	SAFE_PUSH_TEST_LOCK_STALE_MS: String(scaled(5 * 60 * 1000)), SAFE_PUSH_TEST_KILL_MS: String(scaled(15 * 1000)),
};

export type Result = { code: number; out: string; err: string };
/** 起動して終わりを待つ。場面を並べて流すので、同期の API は使わない */
export function exec(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = Env): Promise<Result> {
	return new Promise((resolve) => {
		const c = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
		let out = '';
		let err = '';
		c.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
		c.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
		const timer = setTimeout(() => { spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); }, scaled(5 * 60 * 1000));
		c.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: String(e) }); });
		c.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out, err }); });
	});
}
/** 材料を作る git。失敗したら場面ごと止める */
export async function git(cwd: string, ...args: string[]): Promise<string> {
	const r = await exec('git', args, cwd);
	if (r.code !== 0) { throw new Error('git ' + args.join(' ') + ' (終了コード ' + r.code + ') ' + r.err.trim()); }
	return r.out.trimEnd();
}
/** 名前と中身を見るだけの git。無ければ空 */
export const ask = async (cwd: string, ...args: string[]): Promise<string> => (await exec('git', args, cwd, { ...Env, GIT_OPTIONAL_LOCKS: '0' })).out.trimEnd();

export const put = (repo: string, f: string, t: string): void => fs.writeFileSync(path.join(repo, f), t);
export const read = (p: string): string => { try { return fs.readFileSync(p, 'utf8'); } catch { return '(読めない)'; } };

// ---- 材料 ----

/** 空白 ・ かっこ ・ 日本語の入った名前。一覧が、名前をそのまま書くかを見る */
export const NewName = '新 しい [1].md';
export const NewText = '上流の新しい\n二行目\n';
export const day = (first: string, last: string = ''): string => first + '\n' + Array.from({ length: 8 }, (_, i) => '行 ' + (i + 2) + '\n').join('') + last;
export const base = path.join(work, 'base');
export let head0 = '';
export let head1 = '';

/** 手元は 1 つ目の commit、リモートは 2 つ目まで進んだ形。2 つ目は、書き換え ・ 削除 ・ 新しいファイルを含む */
export async function build(): Promise<void> {
	fs.mkdirSync(base, { recursive: true });
	await git(base, 'init', '-q', '--bare', '-b', 'develop', 'o.git');
	await git(base, 'clone', '-q', '-c', 'core.autocrlf=false', fwd(path.join(base, 'o.git')), 'a');
	const a = path.join(base, 'a');
	for (const f of ['c.md', 's.md', 'd.md', 'z.md', 'other.md']) { put(a, f, f + ' 1\n'); }
	put(a, 'day.md', day('行 1'));
	await git(a, 'add', '-A'); await git(a, 'commit', '-qm', '1'); await git(a, 'push', '-qu', 'origin', 'develop');
	head0 = await git(a, 'rev-parse', 'HEAD');
	for (const f of ['c.md', 's.md', 'z.md']) { put(a, f, f + ' 2 上流\n'); }
	put(a, 'day.md', day('行 1 上流')); put(a, NewName, NewText); put(a, 'b-new.md', '上流の b\n'); fs.rmSync(path.join(a, 'd.md'));
	await git(a, 'add', '-A'); await git(a, 'commit', '-qm', '2'); await git(a, 'push', '-q');
	head1 = await git(a, 'rev-parse', 'HEAD');
	await git(a, 'switch', '-qC', 'develop', head0); await git(a, 'branch', '-q', '-u', 'origin/develop');
	await git(a, 'update-ref', 'refs/remotes/origin/develop', head0);
	// 取得と上流の控えの跡を消す。前の取得の値が残ると、この回で分かったのかを見分けられない
	fs.rmSync(path.join(a, '.git', 'logs', 'refs', 'remotes'), { recursive: true, force: true });
	fs.rmSync(path.join(a, '.git', 'FETCH_HEAD'), { force: true });
}

export type Scene = { dir: string; a: string; git: string; common: string; log: string[] };
export let pass = 0;
export let fail = 0;
export function check(s: Scene, name: string, ok: boolean, detail: unknown = ''): void {
	if (ok) { pass++; s.log.push('  ✅ [OK] ' + name); }
	else { fail++; s.log.push('  ❌ [NG] ' + name + '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)); }
}
/** 材料か、止めた後の置き場を写す。写す元の場所を、設定に 1 つも残さない */
export function copy(name: string, from: string = base): Scene {
	const dir = path.join(work, name);
	fs.cpSync(from, dir, { recursive: true, preserveTimestamps: true });
	const a = path.join(dir, 'a');
	const cfg = path.join(a, '.git', 'config');
	fs.writeFileSync(cfg, read(cfg).replaceAll(fwd(from) + '/', () => fwd(dir) + '/'));
	return { dir, a, git: path.join(a, '.git'), common: path.join(a, '.git'), log: [] };
}

// ---- 流す ・ 止める ----

export type Run = Result & { git: string[] };
/** safe-push を流す。直に起動した git の名前も並べる。本体が使う GIT_TRACE2_EVENT とは別の口で数える */
export let runs = 0;
export async function run(s: Scene, args: string[] = ['--all'], env: NodeJS.ProcessEnv = {}): Promise<Run> {
	const perf = path.join(s.dir, 'perf-' + (++runs) + '.txt');
	const r = await exec(process.execPath, [main, s.a, ...args], work, { ...Env, ...env, GIT_TRACE2_PERF: perf, GIT_TRACE2_PERF_BRIEF: '1' });
	const lines = fs.existsSync(perf) ? read(perf).split('\n').map((l) => l.split('|').map((c) => c.trim())) : [];
	// 引数の中にも | があるので、最後の欄でなく、git で始まる最初の欄を見る
	return { ...r, git: lines.filter((c) => c[0] === 'd0' && c[2] === 'start').map((c) => (c.slice(3).find((v) => /^\S*git(\.exe)?\s/i.test(v)) ?? '').split(/\s+/)[1] ?? '?') };
}

/** 止める所。どれも、最長 5 分 × 倍率で自分で進む */
export type Stage = 'smudge' | 'fetch' | 'ref' | 'pre-rebase';
/** 狙った所で止まるように仕掛ける。戻り値は、届いた印 (-reached) と、進める印 (-stop) の名前の元 */
export async function arm(s: Scene, stage: Stage, filterOn: string = 's.md'): Promise<string> {
	const f = fwd(path.join(s.dir, 'hold-' + stage));
	fs.rmSync(f + '-stop', { force: true }); fs.rmSync(f + '-reached', { force: true });
	const hold = 'if [ ! -e "' + f + '-stop" ]; then echo x > "' + f + '-reached"; i=0; while [ ! -e "' + f + '-stop" ] && [ $i -lt ' + 150 * Factor + ' ]; do sleep 2; i=$((i+1)); done; fi\n';
	const hook = (name: string, text: string): void => fs.writeFileSync(path.join(s.common, 'hooks', name), '#!/bin/sh\n' + text + 'exit 0\n');
	if (stage === 'smudge') {
		fs.writeFileSync(f, hold + 'cat\n');
		await git(s.a, 'config', 'filter.h.smudge', 'sh "' + f + '"');
		fs.mkdirSync(path.join(s.common, 'info'), { recursive: true });
		fs.writeFileSync(path.join(s.common, 'info', 'attributes'), filterOn + ' filter=h\n');
	}
	if (stage === 'fetch') { fs.writeFileSync(f, hold + 'exec git-upload-pack "$@"\n'); await git(s.a, 'config', 'remote.origin.uploadpack', 'sh "' + f + '"'); }
	// 早送りの最後。作業フォルダと index は新しく、ブランチだけが古い
	if (stage === 'ref') { hook('reference-transaction', 'if [ "$1" = prepared ] && grep -q refs/heads/develop; then\n' + hold + 'fi\n'); }
	if (stage === 'pre-rebase') { hook('pre-rebase', hold); }
	return f;
}
/** safe-push を流し、仕掛けた所に届いたら、子孫まで強制終了する。戻り値は、届いたか */
export async function killAt(s: Scene, f: string, args: string[] = ['--all'], env: NodeJS.ProcessEnv = {}): Promise<{ reached: boolean; out: string }> {
	const c = spawn(process.execPath, [main, s.a, ...args], { cwd: work, env: { ...Env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
	let out = '';
	c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
	let gone = false;
	const exited = new Promise<void>((r) => { c.on('exit', () => { gone = true; r(); }); });
	const end = Date.now() + scaled(3 * 60 * 1000);
	while (!fs.existsSync(f + '-reached') && !gone && Date.now() < end) { await sleep(50); }
	const reached = fs.existsSync(f + '-reached') && !gone;
	if (reached) { await sleep(300); }
	// git を先に止める。フックが先に止まると、git が自分でロックを消す (i261231-02)
	if (!gone && c.pid != null) { await killGitFirst(c.pid); }
	// 止め損ねを、フックが自分で終わるまで待たずに落とす
	let timer: NodeJS.Timeout | undefined;
	const stuck = new Promise<never>((_r, reject) => { timer = setTimeout(() => { reject(new Error('safe-push が止まりません')); }, scaled(60 * 1000)); });
	try { await Promise.race([exited, stuck]); } finally { clearTimeout(timer); }
	fs.writeFileSync(f + '-stop', 'x');
	if (reached) { await sleep(1500); }
	return { reached, out: out.trim() };
}
/** 狙った所まで進めて、safe-push ごと子孫まで強制終了する */
export async function cut(s: Scene, stage: Stage, filterOn: string = 's.md'): Promise<void> {
	const { reached, out } = await killAt(s, await arm(s, stage, filterOn));
	if (!reached) { throw new Error('狙った所 (' + stage + ') まで届かない: ' + out); }
}

/** ファイルを別のプロセスが開いたままにする。share は、ほかに許す開き方。戻り値は、閉じて終わりを待つ関数 */
export async function openFile(s: Scene, name: string, share: 'Read' | 'None' = 'Read'): Promise<() => Promise<void>> {
	const f = path.join(s.dir, 'busy');
	fs.rmSync(f + '-held', { force: true }); fs.rmSync(f + '-stop', { force: true });
	const script = "$h = [IO.File]::Open('" + path.join(s.a, name) + "', 'Open', 'Read', '" + share + "'); Set-Content -LiteralPath '" + f + "-held' x; $end = (Get-Date).AddMinutes(" + 5 * Factor + "); while (-not (Test-Path -LiteralPath '" + f + "-stop') -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 100 }; $h.Close()";
	const holder = exec('powershell', ['-NoProfile', '-Command', script], s.dir);
	const end = Date.now() + scaled(60 * 1000);
	while (!fs.existsSync(f + '-held')) { if (Date.now() > end) { throw new Error(name + ' を開けない'); } await sleep(50); }
	return async () => { fs.writeFileSync(f + '-stop', 'x'); await holder; };
}
/** z.md を別のプロセスが開いたまま流す。取り込みが、書き換えの途中でふつうに失敗する */
export async function busy(s: Scene): Promise<Run> {
	const close = await openFile(s, 'z.md');
	const r = await run(s);
	await close();
	return r;
}

// ---- 見る ----

export const Files = { mark: 'safe-push-pull.json', restore: 'safe-push-restore.txt', remove: 'safe-push-remove.txt', trace: 'safe-push-trace.txt' };
export const left = (s: Scene): string[] => Object.values(Files).filter((f) => fs.existsSync(path.join(s.git, f)));
export const list = (s: Scene, f: 'restore' | 'remove'): string => read(path.join(s.git, Files[f])).split('\n').filter(Boolean).sort().join(' ・ ');
/** 上流の中身が揃っているか。except は、人が書いたので見ない名前 */
export function fresh(s: Scene, except: string[] = []): boolean {
	const want: Record<string, string> = { 'c.md': 'c.md 2 上流\n', 's.md': 's.md 2 上流\n', 'z.md': 'z.md 2 上流\n', 'day.md': day('行 1 上流'), 'b-new.md': '上流の b\n', [NewName]: NewText, 'd.md': '(読めない)' };
	return Object.entries(want).every(([f, t]) => except.includes(f) || read(path.join(s.a, f)) === t);
}
export const heads = async (s: Scene): Promise<string> => await ask(s.a, 'rev-parse', 'refs/heads/develop') + ' ' + await ask(s.dir, '--git-dir', 'o.git', 'rev-parse', 'refs/heads/develop');
/** 置き場とブランチを調べる分。どの回でも起動する */
export const Before = ['rev-parse', 'config'];
export const Ordinary = [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'rev-parse', 'rev-list', 'push'];
/** 相手の commit があった回は、取り込んだ数を数える 1 回が増える */
export const WithTheirs = [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'rev-parse', 'rev-list', 'rev-list', 'push'];

export const Half = { restore: ['c.md', 'd.md', 'day.md', 's.md'], remove: ['b-new.md'] };
/** 早送りの途中で止めた置き場。1 度だけ作り、いくつかの場面が写して使う */
export let halfDir: Promise<string> | null = null;
export function half(name: string): Promise<Scene> {
	halfDir ??= (async () => { const s = copy('half'); await cut(s, 'smudge'); return s.dir; })();
	return halfDir.then((d) => copy(name, d));
}
export const unlock = (s: Scene): void => fs.rmSync(path.join(s.git, 'index.lock'), { force: true });

// ---- 流す ----

/** 場面を並べて流し、結果を出して終わる */
export async function play(title: string, Scenes: [number, string, () => Promise<Scene>][]): Promise<never> {
	const clean = (): void => removeDirRetry(work, Math.ceil(20 * Factor));
	console.log('=== ' + title + ' ===');
	if (process.platform !== 'win32') {
		console.log('  ⬜ Windows だけで流します (強制終了を taskkill で作るため)');
		process.exit(0);
	}
	if (Factor > 1) { console.log('  (遅い PC なので、待ちの時間を ' + Factor + ' 倍にしています)'); }
	const only = (process.argv[2] ?? '').split(',').filter((v) => v !== '').map(Number);
	const queue = Scenes.filter(([n]) => only.length === 0 || only.includes(n));
	if (queue.length === 0) {
		console.log('  1 件も流れませんでした (番号: ' + only.join(',') + ')');
		process.exit(1);
	}
	const started = Date.now();
	clean();
	await build();
	await Promise.all(Array.from({ length: Lanes }, async () => {
		for (let next = queue.shift(); next != null; next = queue.shift()) {
			const [n, title, body] = next;
			const from = Date.now();
			let log: string[];
			try { log = (await body()).log; }
			catch (e) { fail++; log = ['  ❌ [NG] 場面が最後まで流れない  ' + (e instanceof Error ? e.message : String(e))]; }
			console.log('\n[' + n + ' ' + title + '] ' + Math.round((Date.now() - from) / 1000) + ' 秒\n' + log.join('\n'));
		}
	}));

	console.log('\n[試験の材料]');
	const end: Scene = { dir: work, a: '', git: '', common: '', log: [] };
	check(end, '写す元のリモートは、作った直後のまま', await ask(base, '--git-dir', 'o.git', 'rev-parse', 'refs/heads/develop') === head1);
	console.log(end.log.join('\n'));

	console.log('\n=== 結果 === (' + Math.round((Date.now() - started) / 1000) + ' 秒)');
	if (fail === 0) {
		clean();
		console.log('=== ' + pass + ' 件すべて成功' + (only.length > 0 ? ' (' + only.join(',') + ' 番だけ)' : '') + ' ===');
		process.exit(0);
	}
	console.log('  成功 ' + pass + ' 件 ・ 失敗 ' + fail + ' 件（材料は tmp/' + path.basename(work) + ' に残してあります）');
	process.exit(1);
}
