/*
	safe-push が取り込みの途中で止まった後の、次の回のテスト (i261227-02 の 364-A ・ 設計 3)。
	ほかの動きは run-safe-push-tests.ts (1 〜 39 番) が見る。番号は、その続き。

	止まり方は 2 つ。safe-push ごと子孫まで強制終了する形と、取り込みがふつうに失敗する形。
	強制終了は taskkill で作るので、Windows だけで流す。

	本物には触らない。リポジトリは tmp/ の下に作る。
	止まった後に戻す所は、試験の中で git とファイルの操作で行う。人が使う戻し方の試験は、決まってから足す (決定 366)。

	SAFE_PUSH_TESTS_MAIN で、試す本体を替えられる (既定は src/safe-push/main.ts)。

	使い方: node run-safe-push-stop-tests.ts [番号,番号]
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const part = (process.argv[2] ?? '').replace(/[^0-9]+/g, '-');
const work = path.join(root, 'tmp', 'safe-push-stop-tests' + (part === '' ? '' : '-' + part) + (process.versions.bun == null ? '-node' : '-bun'));
const main = path.resolve(process.env.SAFE_PUSH_TESTS_MAIN || path.join(root, 'src', 'safe-push', 'main.ts'));
/** 半端な取り込みで止めたことを言う文。戻し方の案内は決まっていないので、ここだけを見る */
const StopText = '取り込みの途中で止ま';
/** 同時に流す場面の数。待ちの多くは git の起動 */
const Lanes = 3;

const given = Number(process.env.RUN_ALL_TESTS_TIME_FACTOR);
const Factor = given >= 1 && given <= 4 ? given : 1;
const scaled = (ms: number): number => Math.ceil(ms * Factor);
const fwd = (p: string): string => p.split('\\').join('/');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const Env: NodeJS.ProcessEnv = {
	...process.env,
	GIT_AUTHOR_NAME: 'Tester One', GIT_AUTHOR_EMAIL: 'tester1@example.com',
	GIT_COMMITTER_NAME: 'Tester One', GIT_COMMITTER_EMAIL: 'tester1@example.com',
	GIT_TERMINAL_PROMPT: '0',
	SAFE_PUSH_TEST_LOCK_INTERVAL_MS: '150', SAFE_PUSH_TEST_CALL_MS: String(scaled(60 * 1000)), SAFE_PUSH_TEST_RUN_MS: String(scaled(3 * 60 * 1000)),
	SAFE_PUSH_TEST_LOCK_STALE_MS: String(scaled(5 * 60 * 1000)), SAFE_PUSH_TEST_KILL_MS: String(scaled(15 * 1000)),
};

type Result = { code: number; out: string; err: string };
/** 起動して終わりを待つ。場面を並べて流すので、同期の API は使わない */
function exec(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = Env): Promise<Result> {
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
async function git(cwd: string, ...args: string[]): Promise<string> {
	const r = await exec('git', args, cwd);
	if (r.code !== 0) { throw new Error('git ' + args.join(' ') + ' (終了コード ' + r.code + ') ' + r.err.trim()); }
	return r.out.trimEnd();
}
/** 名前と中身を見るだけの git。無ければ空 */
const ask = async (cwd: string, ...args: string[]): Promise<string> => (await exec('git', args, cwd, { ...Env, GIT_OPTIONAL_LOCKS: '0' })).out.trimEnd();

const put = (repo: string, f: string, t: string): void => fs.writeFileSync(path.join(repo, f), t);
const read = (p: string): string => { try { return fs.readFileSync(p, 'utf8'); } catch { return '(読めない)'; } };

// ---- 材料 ----

/** 空白 ・ かっこ ・ 日本語の入った名前。一覧が、名前をそのまま書くかを見る */
const NewName = '新 しい [1].md';
const NewText = '上流の新しい\n二行目\n';
const day = (first: string, last: string = ''): string => first + '\n' + Array.from({ length: 8 }, (_, i) => '行 ' + (i + 2) + '\n').join('') + last;
const base = path.join(work, 'base');
let head0 = '';
let head1 = '';

/** 手元は 1 つ目の commit、リモートは 2 つ目まで進んだ形。2 つ目は、書き換え ・ 削除 ・ 新しいファイルを含む */
async function build(): Promise<void> {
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

type Scene = { dir: string; a: string; git: string; common: string; log: string[] };
let pass = 0;
let fail = 0;
function check(s: Scene, name: string, ok: boolean, detail: unknown = ''): void {
	if (ok) { pass++; s.log.push('  ✅ [OK] ' + name); }
	else { fail++; s.log.push('  ❌ [NG] ' + name + '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)); }
}
/** 材料か、止めた後の置き場を写す。写す元の場所を、設定に 1 つも残さない */
function copy(name: string, from: string = base): Scene {
	const dir = path.join(work, name);
	fs.cpSync(from, dir, { recursive: true, preserveTimestamps: true });
	const a = path.join(dir, 'a');
	const cfg = path.join(a, '.git', 'config');
	fs.writeFileSync(cfg, read(cfg).replaceAll(fwd(from) + '/', () => fwd(dir) + '/'));
	return { dir, a, git: path.join(a, '.git'), common: path.join(a, '.git'), log: [] };
}

// ---- 流す ・ 止める ----

type Run = Result & { git: string[] };
/** safe-push を流す。直に起動した git の名前も並べる。本体が使う GIT_TRACE2_EVENT とは別の口で数える */
let runs = 0;
async function run(s: Scene, args: string[] = ['--all']): Promise<Run> {
	const perf = path.join(s.dir, 'perf-' + (++runs) + '.txt');
	const r = await exec(process.execPath, [main, s.a, ...args], work, { ...Env, GIT_TRACE2_PERF: perf, GIT_TRACE2_PERF_BRIEF: '1' });
	const lines = fs.existsSync(perf) ? read(perf).split('\n').map((l) => l.split('|').map((c) => c.trim())) : [];
	// 引数の中にも | があるので、最後の欄でなく、git で始まる最初の欄を見る
	return { ...r, git: lines.filter((c) => c[0] === 'd0' && c[2] === 'start').map((c) => (c.slice(3).find((v) => /^\S*git(\.exe)?\s/i.test(v)) ?? '').split(/\s+/)[1] ?? '?') };
}

/** 止める所。どれも、最長 5 分 × 倍率で自分で進む */
type Stage = 'smudge' | 'fetch' | 'ref' | 'pre-rebase';
/** 狙った所まで進めて、safe-push ごと子孫まで強制終了する */
async function cut(s: Scene, stage: Stage, filterOn: string = 's.md'): Promise<void> {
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
	const c = spawn(process.execPath, [main, s.a, '--all'], { cwd: work, env: Env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
	let out = '';
	c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
	let gone = false;
	const exited = new Promise<void>((r) => { c.on('exit', () => { gone = true; r(); }); });
	const end = Date.now() + scaled(3 * 60 * 1000);
	while (!fs.existsSync(f + '-reached') && !gone && Date.now() < end) { await sleep(50); }
	const reached = fs.existsSync(f + '-reached') && !gone;
	if (reached) { await sleep(300); }
	if (!gone) { await exec('taskkill', ['/pid', String(c.pid), '/T', '/F'], work); }
	await exited;
	fs.writeFileSync(f + '-stop', 'x');
	if (!reached) { throw new Error('狙った所 (' + stage + ') まで届かない: ' + out.trim()); }
	await sleep(1500);
}

/** z.md を別のプロセスが開いたまま流す。取り込みが、書き換えの途中でふつうに失敗する */
async function busy(s: Scene): Promise<Run> {
	const f = path.join(s.dir, 'busy');
	const script = "$h = [IO.File]::Open('" + path.join(s.a, 'z.md') + "', 'Open', 'Read', 'Read'); Set-Content -LiteralPath '" + f + "-held' x; $end = (Get-Date).AddMinutes(" + 5 * Factor + "); while (-not (Test-Path -LiteralPath '" + f + "-stop') -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 100 }; $h.Close()";
	const holder = exec('powershell', ['-NoProfile', '-Command', script], s.dir);
	const end = Date.now() + scaled(60 * 1000);
	while (!fs.existsSync(f + '-held')) { if (Date.now() > end) { throw new Error('z.md を開けない'); } await sleep(50); }
	const r = await run(s);
	fs.writeFileSync(f + '-stop', 'x');
	await holder;
	return r;
}

// ---- 見る ----

const Files = { mark: 'safe-push-pull.json', restore: 'safe-push-restore.txt', remove: 'safe-push-remove.txt', trace: 'safe-push-trace.txt' };
const left = (s: Scene): string[] => Object.values(Files).filter((f) => fs.existsSync(path.join(s.git, f)));
const list = (s: Scene, f: 'restore' | 'remove'): string => read(path.join(s.git, Files[f])).split('\n').filter(Boolean).sort().join(' ・ ');
/** 上流の中身が揃っているか。except は、人が書いたので見ない名前 */
function fresh(s: Scene, except: string[] = []): boolean {
	const want: Record<string, string> = { 'c.md': 'c.md 2 上流\n', 's.md': 's.md 2 上流\n', 'z.md': 'z.md 2 上流\n', 'day.md': day('行 1 上流'), 'b-new.md': '上流の b\n', [NewName]: NewText, 'd.md': '(読めない)' };
	return Object.entries(want).every(([f, t]) => except.includes(f) || read(path.join(s.a, f)) === t);
}
const heads = async (s: Scene): Promise<string> => await ask(s.a, 'rev-parse', 'refs/heads/develop') + ' ' + await ask(s.dir, '--git-dir', 'o.git', 'rev-parse', 'refs/heads/develop');
/** 置き場とブランチを調べる分。どの回でも起動する */
const Before = ['rev-parse', 'config'];
const Ordinary = [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'rev-parse', 'rev-list', 'push'];
/** 相手の commit があった回は、取り込んだ数を数える 1 回が増える */
const WithTheirs = [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'rev-parse', 'rev-list', 'rev-list', 'push'];

/** 何もせずに 3 で止まり、そう書いて、一覧を残したか。judged は、判定に使ってよい git の数 */
async function stopped(s: Scene, name: string, before: string, r: Run, restore: string[], remove: string[], judged: number = 6): Promise<boolean> {
	const same = await heads(s) === before;
	check(s, name + ': 終了コード 3 で、取り込みの途中で止まったと書く', r.code === 3 && r.err.includes(StopText), { code: r.code, out: r.out, err: r.err });
	check(s, name + ': commit も push もしない', same && !r.git.includes('add'), { same, git: r.git });
	const lists = [list(s, 'restore'), list(s, 'remove')];
	const ok = lists[0] === [...restore].sort().join(' ・ ') && lists[1] === [...remove].sort().join(' ・ ');
	check(s, name + ': 戻す名前と除く名前の一覧を残し、印も残す', ok && fs.existsSync(path.join(s.git, Files.mark)), { lists, left: left(s) });
	check(s, name + ': 判定で増える git は ' + judged + ' 回まで', r.code === 3 && !r.git.includes('add') && r.git.length - Before.length <= judged, r.git);
	return ok;
}

// ---- 戻す ----

/** 一覧の名前だけを使って、取り込む前へ戻す。1 段目は前からあるファイル、2 段目は取り込みで出来たファイル */
async function restoreOld(s: Scene): Promise<void> {
	for (const f of [path.join(s.git, 'index.lock'), path.join(s.git, 'HEAD.lock'), path.join(s.common, 'refs', 'heads', 'develop.lock')]) { fs.rmSync(f, { force: true }); }
	const names = read(path.join(s.git, Files.restore)).split('\n').filter(Boolean);
	if (names.length > 0) { await git(s.a, '--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...names); }
}
async function removeNew(s: Scene): Promise<void> {
	const names = read(path.join(s.git, Files.remove)).split('\n').filter(Boolean);
	if (names.length > 0) { await git(s.a, '--literal-pathspecs', 'rm', '-q', '--cached', '--ignore-unmatch', '--', ...names); }
	for (const n of names) { fs.rmSync(path.join(s.a, n), { force: true }); }
}

// ---- 場面 ----

const Half = { restore: ['c.md', 'd.md', 'day.md', 's.md'], remove: ['b-new.md'] };
/** 早送りの途中で止めた置き場。1 度だけ作り、いくつかの場面が写して使う */
let halfDir: Promise<string> | null = null;
function half(name: string): Promise<Scene> {
	halfDir ??= (async () => { const s = copy('half'); await cut(s, 'smudge'); return s.dir; })();
	return halfDir.then((d) => copy(name, d));
}
const unlock = (s: Scene): void => fs.rmSync(path.join(s.git, 'index.lock'), { force: true });

const Scenes: [number, string, () => Promise<Scene>][] = [
	[40, 'ふつうの回は、git の起動が増えない ・ 取り込むものが無い。印の無い古い一覧に迷わない', async () => {
		const s = copy('t40-none');
		await git(s.a, 'pull', '-q', '--ff-only');
		put(s.git, Files.restore, 'c.md\n'); put(s.git, Files.remove, 'b-new.md\n');
		put(s.a, 'c.md', '人が書いた\n');
		const r = await run(s);
		check(s, '終了コード 0 で送る', r.code === 0 && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:c.md') === '人が書いた', r);
		check(s, '直に起動する git は、いつもの 11 回', r.git.join(' ') === Ordinary.join(' '), r.git);
		check(s, '印も記録も、古い一覧も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[40, 'ふつうの回は、git の起動が増えない ・ 相手の commit がある', async () => {
		const s = copy('t40-theirs');
		put(s.a, 'other.md', '人が書いた\n');
		const r = await run(s);
		check(s, '終了コード 0 で、両方の変更が揃う', r.code === 0 && fresh(s) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:other.md') === '人が書いた', r);
		check(s, '直に起動する git は、いつもの 12 回', r.git.join(' ') === WithTheirs.join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[41, '早送りの途中で強制終了 → index.lock だけが消された → 戻す (途中で裏の同期が走る)', async () => {
		const s = await half('t41');
		const lock = path.join(s.git, 'index.lock');
		check(s, '止まった所で index.lock が残っている (材料の確かめ)', fs.existsSync(lock) && read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n');
		// 人が、止まった後に書いた分
		put(s.a, 'other.md', '人が書いた other\n'); put(s.a, 'z.md', 'z.md 1\n人が書いた z\n'); put(s.a, NewName, '上流の新');
		unlock(s);
		const before = await heads(s);
		const r = await run(s);
		const ok = await stopped(s, '次の回', before, r, [...Half.restore, 'z.md'], [...Half.remove, NewName]);
		check(s, '人が書いた分に触らない', read(path.join(s.a, 'z.md')) === 'z.md 1\n人が書いた z\n' && read(path.join(s.a, 'other.md')) === '人が書いた other\n');
		if (!ok) { check(s, '戻す', false, '一覧が無いので戻せない'); return s; }
		let mark: { startedMs?: unknown; head?: unknown; upstream?: unknown } = {};
		try { mark = JSON.parse(read(path.join(s.git, Files.mark))); } catch { /* 下で落とす */ }
		check(s, '印に、時刻と、取り込む前の HEAD と、上流がある', typeof mark.startedMs === 'number' && Math.abs(Date.now() - mark.startedMs) < scaled(30 * 60 * 1000) && mark.head === head0 && mark.upstream === 'origin/develop' && !fs.existsSync(path.join(s.git, Files.mark + '.tmp')), mark);
		await restoreOld(s);
		const mid = await run(s);
		check(s, '半分だけ戻した所で裏の同期が走っても、3 で止まる', mid.code === 3 && await heads(s) === before && list(s, 'restore') === '' && list(s, 'remove') === [...Half.remove, NewName].sort().join(' ・ '), { code: mid.code, err: mid.err, restore: list(s, 'restore'), remove: list(s, 'remove') });
		await removeNew(s);
		const last = await run(s);
		check(s, '戻し終われば 0 で、上流の中身が揃い、ほかの書きかけも送る', last.code === 0 && fresh(s) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:other.md') === '人が書いた other', last);
		check(s, '印も記録も一覧も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[42, '早送りの最後で強制終了 (ブランチだけが古い) ・ worktree ・ 名指し', async () => {
		const s = copy('t42');
		await git(s.a, 'switch', '-qc', 'side'); await git(s.a, 'worktree', 'add', '-q', '../wt', 'develop');
		s.a = path.join(s.dir, 'wt');
		s.git = path.resolve(await git(s.a, 'rev-parse', '--absolute-git-dir'));
		await cut(s, 'ref');
		const locks = (): string => (fs.readdirSync(s.common, { recursive: true }) as string[]).map(fwd).filter((n) => n.endsWith('.lock') && !n.endsWith('safe-push.lock')).sort().join(' ・ ');
		check(s, 'HEAD とブランチのロックが残っている (材料の確かめ)', locks() === 'refs/heads/develop.lock ・ worktrees/wt/HEAD.lock', locks());
		put(s.a, 'other.md', '名指ししない書きかけ\n'); put(s.a, 'mine.md', '名指し\n');
		const before = await heads(s);
		const ok = await stopped(s, '名指しの次の回', before, await run(s, ['mine.md']), [...Half.restore, 'z.md'], [...Half.remove, NewName]);
		if (!ok) { check(s, '戻す', false, '一覧が無いので戻せない'); return s; }
		await restoreOld(s); await removeNew(s);
		const named = await run(s, ['mine.md']);
		check(s, '戻した後、書きかけが残る名指しは、決まりどおり 4 で、書きかけだけが残る', named.code === 4 && await ask(s.a, 'status', '--porcelain') === ' M other.md', { named, status: await ask(s.a, 'status', '--porcelain') });
		put(s.a, 'other.md', 'other.md 1\n'); put(s.a, 'mine.md', '名指し 2\n');
		const r = await run(s, ['mine.md']);
		check(s, '書きかけが片付いた回で、取り込んで送る', r.code === 0 && fresh(s) && left(s).length === 0, { r, left: left(s) });
		return s;
	}],
	...(['早送り', 'rebase'] as const).map((way): [number, string, () => Promise<Scene>] => [43, '取り込みが、書き換えの途中でふつうに失敗 (' + way + ')', async () => {
		// rebase では、git が自分で rebase-merge を消すので、途中のフォルダが無いのに作業フォルダが半端になる
		const s = copy('t43-' + (way === 'rebase' ? 'rebase' : 'ff'));
		// 手元の commit がある形は、先に作っておく。止まる回とその次で、ブランチが動かないことを同じ形で見る
		if (way === 'rebase') { put(s.a, 'other.md', '手元\n'); await git(s.a, 'commit', '-qm', '手元', '--', 'other.md'); }
		const restore = [...Half.restore, ...(way === 'rebase' ? ['other.md'] : [])];
		const before = await heads(s);
		const first = await busy(s);
		check(s, '作業フォルダが半端で、途中のフォルダは無い (材料の確かめ)', read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n' && !fs.existsSync(path.join(s.git, 'rebase-merge')), await ask(s.a, 'status', '--porcelain'));
		check(s, '失敗した回も、終了コード 3 で、取り込みの途中で止まったと書く', first.code === 3 && first.err.includes(StopText), { code: first.code, err: first.err });
		const ok = await stopped(s, '次の回', before, await run(s), restore, [...Half.remove, NewName]);
		// 半端な作業フォルダは、手元の commit の変更を元へ戻した形でもある。送ると、手元の変更が取り消される
		if (way === 'rebase') { check(s, '次の回: リモートへ、手元の変更を取り消す commit を送らない', await ask(s.a, 'show', 'develop:other.md') === '手元', await ask(s.a, 'show', 'develop:other.md')); }
		if (way === '早送り') { return s; }
		if (!ok) { check(s, '戻す', false, '一覧が無いので戻せない'); return s; }
		await restoreOld(s); await removeNew(s);
		const r = await run(s);
		check(s, '戻した後の回が 0 で、両方の変更が揃う', r.code === 0 && fresh(s) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:other.md') === '手元' && left(s).length === 0, { r, left: left(s) });
		return s;
	}]),
	[44, '取得の途中で 2 回続けて強制終了', async () => {
		// 作業フォルダは変わっていない。上流でも変わるファイルに書いていても、止めない
		const s = copy('t44');
		await cut(s, 'fetch');
		put(s.a, 'other.md', '止まった後に書いた\n');
		await cut(s, 'fetch');
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const r = await run(s);
		check(s, '次の回が 0 で、書いた分を送る', r.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '書き足した\n'), r);
		check(s, '判定で git が増えない', r.git.join(' ') === WithTheirs.join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	...(['途中', '始まる前'] as const).map((when): [number, string, () => Promise<Scene>] => [45, 'rebase の' + when + 'で強制終了' + (when === '途中' ? ' → 人が取り消す' : '') + ' → 書き足す', async () => {
		const s = copy('t45-' + (when === '途中' ? 'mid' : 'pre'));
		put(s.a, 'other.md', '手元\n');
		await cut(s, when === '途中' ? 'smudge' : 'pre-rebase', '*');
		check(s, '途中のフォルダが' + (when === '途中' ? 'ある' : '無い') + ' (材料の確かめ)', fs.existsSync(path.join(s.git, 'rebase-merge')) === (when === '途中'));
		if (when === '途中') { unlock(s); await git(s.a, 'rebase', '--abort'); }
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const r = await run(s);
		check(s, '次の回が 0 で、書いた分を送る', r.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '書き足した\n'), r);
		// 取得は止まった回で済んでいるので、取り込んだ数を数える 1 回は無い
		check(s, '判定で git が増えない', r.git.join(' ') === Ordinary.join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}]),
	[46, '早送りの途中で強制終了 → 後から別の取得があり、記録も無い', async () => {
		// 相手が c.md を元へ戻した。最新との差だけを見ると、半端な c.md が一覧から落ちる
		const s = await half('t46-later'); unlock(s);
		await git(s.dir, 'clone', '-q', '-c', 'core.autocrlf=false', fwd(path.join(s.dir, 'o.git')), 'b');
		const b = path.join(s.dir, 'b');
		put(b, 'c.md', 'c.md 1\n'); await git(b, 'commit', '-qm', '3', '--', 'c.md'); await git(b, 'push', '-q');
		await git(s.a, 'fetch', '-q');
		fs.rmSync(path.join(s.git, Files.trace), { force: true });
		await stopped(s, '次の回', await heads(s), await run(s), Half.restore, Half.remove, 8);
		return s;
	}],
	[46, '早送りの途中で強制終了 → 上流の控えが無い置き場', async () => {
		const s = await half('t46-missing'); unlock(s);
		await git(s.a, 'config', 'remote.origin.fetch', '+refs/heads/none*:refs/remotes/origin/none*');
		await git(s.a, 'update-ref', '-d', 'refs/remotes/origin/develop');
		await stopped(s, '次の回', await heads(s), await run(s), Half.restore, Half.remove);
		return s;
	}],
	[46, '早送りの途中で強制終了 → 印が読めない', async () => {
		const s = await half('t46-torn'); unlock(s);
		put(s.git, Files.mark, '{"startedMs":17');
		await stopped(s, '次の回', await heads(s), await run(s), Half.restore, Half.remove);
		return s;
	}],
	[46, '早送りの途中で強制終了 → 判定の git が失敗する', async () => {
		const s = await half('t46-broken'); unlock(s);
		put(s.git, 'index', 'こわれた');
		const before = await heads(s);
		const r = await run(s);
		check(s, 'add に進まず終了コード 1 で、印を残す', r.code === 1 && !r.git.includes('add') && fs.existsSync(path.join(s.git, Files.mark)) && await heads(s) === before, { r, left: left(s) });
		return s;
	}],
	[46, '早送りの途中で強制終了 → 人が先へ進めて、書いた', async () => {
		const s = await half('t46-ahead'); unlock(s);
		await git(s.a, 'restore', '--source=HEAD', '--staged', '--worktree', '.'); await git(s.a, 'clean', '-qfd'); await git(s.a, 'pull', '-q', '--ff-only');
		put(s.a, 'c.md', '進めた後に書いた\n');
		const r = await run(s);
		check(s, '次の回が 0 で、書いた分を送る', r.code === 0 && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:c.md') === '進めた後に書いた', r);
		check(s, '判定で増える git は 3 回まで', r.git.length <= Ordinary.length + 3, r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[46, '早送りの途中で強制終了 → 作業フォルダは元どおり → 関係ないファイルへ書いた', async () => {
		// 早送りは始まっているので、記録では決まらない。名前の違いを見て、進む
		const s = await half('t46-clean'); unlock(s);
		await git(s.a, 'restore', '--source=HEAD', '--staged', '--worktree', '.'); await git(s.a, 'clean', '-qfd');
		put(s.a, 'other.md', '関係ないファイルへ書いた\n'); put(s.a, 'mine.md', '新しいノート\n');
		const r = await run(s);
		const sent = async (f: string): Promise<string> => await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:' + f);
		check(s, '次の回が 0 で、書いた分を送り、上流の中身も揃う', r.code === 0 && fresh(s) && await sent('other.md') === '関係ないファイルへ書いた' && await sent('mine.md') === '新しいノート', r);
		check(s, '判定で増える git は 6 回まで', r.git.length <= WithTheirs.length + 6, r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[47, 'rebase.backend=apply の置き場で、切り替えの途中で強制終了', async () => {
		// この方式は、途中のフォルダを作る前に作業フォルダを変える
		const s = copy('t47');
		await git(s.a, 'config', 'rebase.backend', 'apply');
		put(s.a, 'other.md', '手元\n');
		await cut(s, 'smudge'); unlock(s);
		check(s, '作業フォルダが半端で、途中のフォルダは無い (材料の確かめ)', read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n' && !['rebase-apply', 'rebase-merge'].some((n) => fs.existsSync(path.join(s.git, n))));
		await stopped(s, '次の回', await heads(s), await run(s), [...Half.restore, 'other.md'], Half.remove);
		return s;
	}],
	[48, '取得に失敗 (回線など)。作業フォルダは変わっていない', async () => {
		const s = copy('t48-offline');
		await git(s.a, 'config', 'remote.origin.uploadpack', 'false');
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const r = await run(s);
		check(s, '終了コード 1 で、取り込みの失敗と書き、途中で止まったとは言わない', r.code === 1 && r.err.includes('取り込みに失敗しました') && !r.err.includes(StopText), { code: r.code, err: r.err });
		check(s, '判定で git が増えない', r.git.join(' ') === [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'rev-parse'].join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		await git(s.a, 'config', '--unset', 'remote.origin.uploadpack');
		// 失敗の後に、相手も変えるファイルへ書いた分も、半端と取り違えない
		put(s.a, 'day.md', day('行 1', '書き足した\n失敗の後に書いた\n'));
		const again = await run(s);
		check(s, '相手も変えるファイルへ書き足しても、次の回が 0 で送る', again.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '書き足した\n失敗の後に書いた\n'), again);
		check(s, '次の回の後にも、印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[48, '取り込みでぶつかる。取り消した後の書きかけを、半端と取り違えない', async () => {
		const s = copy('t48-conflict');
		put(s.a, 's.md', 's.md 手元\n');
		const r = await run(s);
		check(s, '終了コード 3 で、ぶつかったと書き、途中で止まったとは言わない', r.code === 3 && r.err.includes('ぶつかりました') && !r.err.includes(StopText), { code: r.code, err: r.err });
		check(s, '判定で git が増えない', r.git.join(' ') === [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'diff', 'rebase'].join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const again = await run(s);
		check(s, '取り込みで変わるファイルへ書き足した次の回も、同じ理由 (衝突) で止まり、書いた分は残る', again.code === 3 && again.err.includes('ぶつかりました') && !again.err.includes(StopText) && read(path.join(s.a, 'day.md')) === day('行 1', '書き足した\n'), { code: again.code, err: again.err });
		check(s, '次の回の後にも、印も記録も残らない', left(s).length === 0, left(s));
		// 人が衝突を解いて取り込んだ後は、ふつうに通る
		await exec('git', ['pull', '-q', '--rebase'], s.a);
		put(s.a, 's.md', '両方を合わせた\n'); await git(s.a, 'add', '--', 's.md'); await git(s.a, '-c', 'core.editor=true', 'rebase', '--continue');
		put(s.a, 'c.md', '解いた後に書いた\n');
		const solved = await run(s);
		check(s, '人が衝突を解いた後の回は、0 で送る', solved.code === 0 && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:c.md') === '解いた後に書いた' && left(s).length === 0, { solved, left: left(s) });
		return s;
	}],
	...([['早送り ・ 相手も変えるファイルへ書く', 'day.md', false], ['早送り ・ 相手の新しいファイルと同じ名前を作る', 'b-new.md', false], ['rebase ・ 相手の新しいファイルと同じ名前を作る', 'b-new.md', true]] as [string, string, boolean][]).map(([how, file, local], i): [number, string, () => Promise<Scene>] => [49, '取得の間に別のセッションが書き、git が始める前に断る (' + how + ')', async () => {
		// git は、書き換える前に全部を確かめてから断る。人が書いたものを、半端と取り違えない
		const s = copy('t49-' + i);
		const text = file === 'day.md' ? day('行 1', '取得の間に書いた\n') : '取得の間に作った\n';
		const f = fwd(path.join(s.dir, 'during'));
		fs.writeFileSync(f + '-text', text);
		fs.writeFileSync(f, 'if [ ! -e "' + f + '-done" ]; then echo x > "' + f + '-done"; cat "' + f + '-text" > "' + fwd(path.join(s.a, file)) + '"; fi\nexec git-upload-pack "$@"\n');
		await git(s.a, 'config', 'remote.origin.uploadpack', 'sh "' + f + '"');
		if (local) { put(s.a, 'other.md', '手元\n'); }
		const r = await run(s);
		check(s, '断られた後の作業フォルダは、書いた 1 件だけが違う (材料の確かめ)', await ask(s.a, 'status', '--porcelain') === (file === 'day.md' ? ' M day.md' : '?? b-new.md') && read(path.join(s.a, file)) === text, await ask(s.a, 'status', '--porcelain'));
		check(s, '終了コード 1 で、途中で止まったとは言わない', r.code === 1 && r.err.includes('取り込みに失敗しました') && !r.err.includes(StopText), { code: r.code, err: r.err });
		check(s, '判定で git が増えない', r.git.join(' ') === [...Before, 'add', 'diff', ...(local ? ['commit'] : []), 'status', 'rev-parse', 'pull', 'rev-parse'].join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		const again = await run(s);
		const right = file === 'day.md'
			? again.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '取得の間に書いた\n')
			: again.code === 3 && again.err.includes('ぶつかりました') && !again.err.includes(StopText) && read(path.join(s.a, file)) === text;
		check(s, file === 'day.md' ? '次の回が 0 で、書いた分を送る' : '次の回は、ふつうの衝突として 3 で止まり、作った分は残る', right, again);
		check(s, '次の回の後にも、印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}]),
	[49, '浅い clone で、1 回目の取り込みが半端で失敗', async () => {
		// やり直すと、2 回目は「書きかけがある」と断られ、その記録だけでは、変わっていないように見える
		const s = copy('t49-shallow');
		put(s.git, 'shallow', head0 + '\n');
		const before = await heads(s);
		const r = await busy(s);
		check(s, '浅い clone で、作業フォルダが半端 (材料の確かめ)', /* 浅いと見なされなければ 4 回 */ r.git.filter((g) => g === 'rev-parse').length === 5 && read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n', { git: r.git, c: read(path.join(s.a, 'c.md')) });
		check(s, 'やり直さずに、終了コード 3 で、取り込みの途中で止まったと書く', r.code === 3 && r.err.includes(StopText) && !r.git.includes('fetch'), { code: r.code, err: r.err, git: r.git });
		await stopped(s, '次の回', before, await run(s), Half.restore, [...Half.remove, NewName]);
		return s;
	}],
];

// ---- 流す ----

const clean = (): void => removeDirRetry(work, Math.ceil(20 * Factor));
console.log('=== safe-push が途中で止まった後のテスト ===');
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
