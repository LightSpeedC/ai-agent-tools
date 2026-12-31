/*
	safe-push --recover: 途中で止まった取り込みを、人が確かめてから、取り込む前の中身へ戻す (i261227-02 の 366-A ・ 380-A ・ 381-A)。

		safe-push "<リポジトリ>" --recover            対象を表示するだけ。何も変えない
		safe-push "<リポジトリ>" --recover=<合言葉>    表示に出た合言葉を渡すと、控えてから戻す

	守ること:
		・全部を控えて、中身が同じことを確かめるまで、作業フォルダにも .git にも書かない
		・分からないとき ・ 自分のものと言い切れないときは、何も変えずに止まる
		・印は、戻した後にもう一度見て、半端でないと分かったときだけ消す
		・作業フォルダと比べる git diff は使わない (GIT_OPTIONAL_LOCKS=0 でも index を書き換える。git 2.56.1 で実測)
*/

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { missingTestPlace } from '../lib/test-place.ts';
import { ExitBadArgs, ExitConflict, ExitFailed, ExitOk, Fail, findUpstream, inRepo, jst, killTree, sleep, upstreamOf } from './git.ts';
import type { Context, GitResult } from './git.ts';
import { dropMark, hasMark, IndexLock, look, MarkFile, readMark } from './half.ts';
import type { Half, Mark } from './half.ts';

/** 出して終わる中身。toOut は、コードが 0 でなくても標準出力へ出すか */
export type Report = { code: number; mark: string; text: string; toOut: boolean };
/** 書き換えの間は、Ctrl+C ですぐに終わらせない。asked は、その間に押されたか */
export type Guard = { busy: boolean; asked: boolean };

const Minute = 60 * 1000;
/** 止まった回のものとみなす、印の時刻からの幅 */
const NearMs = 5 * Minute;
/** 控えの置き場に残しておく空き */
const SpareBytes = 100 * 1024 * 1024;
const Again = 'もう一度流してください';
const Nothing = '何も変えていません';
const Stopped = '何も変えずに止めました';
const PlaceEnv = 'AI_AGENT_TOOLS_RECOVER_DIR';

// ---- 試験だけの口 ----

export type Hooks = { hold: string; waitMs: number; match: string };
/** 試験だけで効く値。試験中の印が無ければ、どれも無視する (match は、残った git の見張りを緩めるため) */
export function testHooks(env: NodeJS.ProcessEnv): Hooks {
	if (env.AI_AGENT_TOOLS_TESTING !== '1') { return { hold: '', waitMs: 30 * 1000, match: '' }; }
	const wait = Number(env.SAFE_PUSH_TEST_RECOVER_WAIT_MS);
	return { hold: env.SAFE_PUSH_TEST_RECOVER_HOLD ?? '', waitMs: wait > 0 ? wait : 30 * 1000, match: env.SAFE_PUSH_TEST_PROCESS_MATCH ?? '' };
}
const hooks = testHooks(process.env);
async function holdAt(stage: 'write' | 'remove' | 'mark'): Promise<void> {
	const at = hooks.hold.indexOf('|');
	if (at < 0 || hooks.hold.slice(0, at) !== stage) { return; }
	const file = hooks.hold.slice(at + 1);
	fs.writeFileSync(file + '-reached', 'x');
	while (!fs.existsSync(file + '-stop')) { await sleep(50); }
}

// ---- 小さな道具 ----

const errorCode = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? '不明';
const slash = (p: string): string => p.replaceAll('\\', '/');
/** 大小を区別しない置き場か。Windows と macOS は、設定に関わらず区別しないとみなす (多めに止まる側) */
const FoldOs = process.platform === 'win32' || process.platform === 'darwin';
const foldPath = (p: string): string => (FoldOs ? slash(p).toLowerCase() : p);
function isInside(p: string, dir: string): boolean {
	const x = foldPath(p);
	const y = foldPath(dir).replace(/\/$/, '');
	return x === y || x.startsWith(y + '/');
}
/** ホームの下なら、頭を head に替えて見せる。場所にユーザの名前を出さない */
function shown(p: string, head: string = '~'): string {
	const home = os.homedir();
	return isInside(p, home) ? head + slash(p).slice(slash(home).replace(/\/$/, '').length) : slash(p);
}
function lstat(p: string): fs.BigIntStats | null {
	try { return fs.lstatSync(p, { bigint: true }); }
	catch (e) {
		if (['ENOENT', 'ENOTDIR'].includes(errorCode(e))) { return null; }
		throw e;
	}
}
/** 大きさと SHA-256。大きいファイルでも、全部をメモリに載せない */
export type Digest = { size: number; sha256: string };
function digest(file: string): Digest {
	const fd = fs.openSync(file, 'r');
	try {
		const hash = crypto.createHash('sha256');
		const part = Buffer.allocUnsafe(1024 * 1024);
		let size = 0;
		for (let n = fs.readSync(fd, part); n > 0; n = fs.readSync(fd, part)) { hash.update(part.subarray(0, n)); size += n; }
		return { size, sha256: hash.digest('hex') };
	}
	finally { fs.closeSync(fd); }
}
const sameDigest = (a: Digest | null, b: Digest | null): boolean => (a == null || b == null ? a === b : a.size === b.size && a.sha256 === b.sha256);

/** 出力をバイトのまま受ける起動。時間切れ ・ 起動できないときは null */
function capture(file: string, args: string[], cwd: string, limitMs: number): Promise<Buffer | null> {
	return new Promise((resolve) => {
		const chunks: Buffer[] = [];
		const child = spawn(file, args, { cwd, env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' });
		const timer = setTimeout(() => { void killTree(child.pid).then(() => { child.stdout.destroy(); resolve(null); }); }, Math.max(1, limitMs));
		child.stdout.on('data', (d: Buffer) => { chunks.push(d); });
		child.on('error', () => { clearTimeout(timer); resolve(null); });
		child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? Buffer.concat(chunks) : null); });
	});
}

const lateFail = (): Fail => new Fail(ExitFailed, '時間がかかりすぎたため、書き換えを始めずに止めました。' + Nothing + '。' + Again);
const unknownFail = (what: string, more: string = ''): Fail => new Fail(ExitFailed, what + 'を確かめられませんでした' + more + '。' + Nothing + '。' + Again);
const StillRunning = '。git を止められなかった可能性があります';

/** 見るだけの git。index を書き換えさせない。失敗は、何も変えずに終わる失敗にする */
async function see(c: Context, args: string[], what: string): Promise<GitResult> {
	const r = await inRepo(c, args, c.deadline, { GIT_OPTIONAL_LOCKS: '0' });
	if (r.timedOut === 'run') { throw lateFail(); }
	if (r.code !== 0) { throw unknownFail(what, ' (git ' + args[0] + (r.timedOut != null ? ' が時間切れ' : '') + ')' + (r.stopped?.ended === false ? StillRunning : '')); }
	return r;
}
const items = (r: GitResult): string[] => (r.raw ?? '').split('\0').filter((n) => n !== '');

// ---- 残った git ----

type Proc = { pid: number; ppid: number; name: string; command: string; ms: number };
/** 時刻の幅。どれかに入れば、止まった回か、前の --recover のころのもの */
type Span = { from: number; to: number };
const within = (ms: number, spans: Span[]): boolean => spans.some((s) => ms >= s.from && ms <= s.to);

async function processes(c: Context): Promise<Proc[]> {
	const fail = (): Fail => unknownFail('動いているプロセス');
	const limit = Math.min(30 * 1000, c.deadline - Date.now());
	if (limit <= 0) { throw lateFail(); }
	let list: Proc[] = [];
	if (process.platform === 'win32') {
		const exe = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
		const script = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object { [pscustomobject]@{ '
			+ 'pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; command = [string]$_.CommandLine; '
			+ 'ms = $(if ($_.CreationDate) { [DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }) } } | ConvertTo-Json -Compress';
		const out = await capture(exe, ['-NoProfile', '-NonInteractive', '-Command', script], c.top, limit);
		if (out == null) { throw fail(); }
		try { list = JSON.parse(out.toString('utf8').replace(/^\uFEFF/, '')) as Proc[]; } catch { throw fail(); }
	}
	else {
		const out = await capture('ps', ['-eo', 'pid=,ppid=,lstart=,args='], c.top, limit);
		if (out == null) { throw fail(); }
		for (const line of out.toString('utf8').split('\n')) {
			const m = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line);
			if (m != null) { list.push({ pid: Number(m[1]), ppid: Number(m[2]), ms: Date.parse(m[3]), command: m[4], name: path.basename(m[4].split(' ')[0]) }); }
		}
	}
	// 自分が居ない一覧は、読めていない
	if (!Array.isArray(list) || !list.some((p) => p.pid === process.pid && p.ms > 0)) { throw fail(); }
	return list;
}

/** 自分と先祖。親が子より後に始まっていれば、番号の使い回しなので、そこで止める */
function lineage(all: Map<number, Proc>, from: Proc): Proc[] {
	const line = [from];
	for (let p = all.get(from.ppid); p != null && !line.includes(p) && p.ms <= line[line.length - 1].ms; p = all.get(p.ppid)) { line.push(p); }
	return line;
}

/** 止まった回のころに始まった git と safe-push。どのリポジトリのものかは分からないので、ほかのリポジトリのものも当たる */
async function leftRunning(c: Context, spans: Span[]): Promise<Proc[]> {
	const all = new Map((await processes(c)).map((p) => [p.pid, p]));
	const me = all.get(process.pid) as Proc;
	const mine = new Set(lineage(all, me).map((p) => p.pid));
	return [...all.values()].filter((p) => isSyncProcess(p.name, p.command) && !mine.has(p.pid) && p.ms <= me.ms && within(p.ms, spans)
		&& (hooks.match === '' || lineage(all, p).some((q) => slash(q.command).includes(hooks.match))));
}

/** 残った git とみなす名前か。git-bash ・ git-cmd は窓を開くだけで、中で動く git は別に見えるので除く */
export function isSyncProcess(name: string, command: string): boolean {
	const isGit = /^git(-(?!(bash|cmd)(\.exe)?$)[\w-]+)?(\.exe)?$/i.test(name) && !/fsmonitor--daemon/.test(command);
	return isGit || (/^(node|bun)(\.exe)?$/i.test(name) && /safe-push[\\/]main\.ts/.test(command));
}

/** 残った git の終わりを待つ。こちらからは止めない */
async function waitForGit(c: Context, spans: Span[]): Promise<void> {
	const until = Date.now() + hooks.waitMs;
	for (;;) {
		const left = await leftRunning(c, spans);
		if (left.length === 0) { return; }
		if (Date.now() >= until) {
			throw new Fail(ExitFailed, '止まった回のころに始まった git が、まだ動いています: ' + left.map((p) => p.pid + ' ' + p.name + ' ' + jst(p.ms)).join(' ・ ')
				+ '。' + Nothing + '。終わるのを待つか、開いているアプリを閉じて、' + Again);
		}
		await sleep(Math.min(3000, Math.max(1, until - Date.now())));
	}
}

// ---- ロック ----

type Lock = { file: string; name: string; size: string; mtimeNs: string; ino: string; ms: number };
type Locks = { own: Lock[]; foreign: Lock[]; other: Lock[] };

function lockAt(file: string, common: string): Lock | null {
	const s = lstat(file);
	if (s == null || !s.isFile()) { return null; }
	return { file, name: '.git/' + slash(path.relative(common, file)), size: String(s.size), mtimeNs: String(s.mtimeNs), ino: String(s.ino), ms: Number(s.mtimeMs) };
}
const lockKey = (l: Lock | null): string => (l == null ? '' : [l.name, l.size, l.mtimeNs, l.ino].join(' '));

/** own は消すもの、foreign は残すと先へ進めないのに、止まった回のものと言えないもの、other は消さずに知らせるもの */
function findLocks(c: Context, common: string, branch: string, spans: Span[]): Locks {
	const needed = [path.join(c.gitDir, IndexLock), path.join(c.gitDir, 'HEAD.lock'), path.join(common, 'refs', 'heads', branch + '.lock')].map((f) => path.resolve(f));
	const list = (dir: string, deep: boolean): string[] => {
		if (lstat(dir) == null) { return []; }
		return fs.readdirSync(dir, { withFileTypes: true, recursive: deep }).filter((d) => d.isFile() && d.name.endsWith('.lock')).map((d) => path.resolve(d.parentPath, d.name));
	};
	const dirs = [...new Set([c.gitDir, common].map((d) => path.resolve(d)))];
	const pick = (files: string[]): Lock[] => [...new Set(files)].sort().map((f) => lockAt(f, common)).filter((l) => l != null);
	const must = pick(needed);
	const refs = pick(dirs.flatMap((d) => list(path.join(d, 'refs'), true)).filter((f) => !needed.includes(f)));
	return {
		own: [...must, ...refs].filter((l) => within(l.ms, spans)),
		foreign: must.filter((l) => !within(l.ms, spans)),
		other: pick(dirs.flatMap((d) => [...list(d, false), ...list(path.join(d, 'reftable'), false)]).filter((f) => !needed.includes(f) && path.basename(f) !== 'safe-push.lock')),
	};
}

// ---- 控えの置き場 ----

type Info = {
	version: 1; time: string; startedMs: number; gitDir: string; markMs: number; head: string; upstream: string;
	files: ({ name: string; kind: 'restore' | 'remove' } & (Digest | { missing: true }))[];
	/** add した中身を書き出した名前 */
	staged: string[];
	/** 自分で書いた分があるかもしれない名前 */
	stars: string[];
};
type Kept = { dir: string; info: Info };

/** 控えの置き場。リポジトリの中なら使わない。リンクと subst を実体に直してから比べる */
function keepRoot(c: Context, common: string): string {
	const missing = missingTestPlace([PlaceEnv]);
	if (missing != null) { throw new Fail(ExitBadArgs, missing); }
	const root = path.resolve(process.env[PlaceEnv] || path.join(os.homedir(), '.ai-agent-tools', 'safe-push-recover'));
	// まだ無いフォルダは、在る所までの親を直す
	let base = root;
	while (!fs.existsSync(base) && path.dirname(base) !== base) { base = path.dirname(base); }
	const real = path.join(fs.realpathSync.native(base), path.relative(base, root));
	if ([c.top, c.gitDir, common].some((d) => isInside(real, fs.realpathSync.native(d)))) {
		throw new Fail(ExitBadArgs, '控えの置き場が、リポジトリの中にあります。' + Nothing);
	}
	return root;
}
const repoName = (c: Context): string => path.basename(c.top) || 'repo';

/** 同じ止まり方に対する、前の回の控え。古い順 */
function earlier(c: Context, root: string, mark: Mark): Kept[] {
	let names: string[] = [];
	try { names = fs.readdirSync(root).filter((n) => n.startsWith(repoName(c) + '-')).sort(); } catch { return []; }
	const found: Kept[] = [];
	for (const n of names) {
		try {
			const info = JSON.parse(fs.readFileSync(path.join(root, n, 'info.json'), 'utf8')) as Info;
			if (foldPath(info.gitDir) === foldPath(c.gitDir) && info.markMs === mark.startedMs && typeof info.startedMs === 'number' && Array.isArray(info.stars)) { found.push({ dir: path.join(root, n), info }); }
		} catch { /* 作りかけの控え ・ ほかのもの */ }
	}
	return found.sort((a, b) => a.info.startedMs - b.info.startedMs);
}

/** 控えと、残しておく余裕が、空きに入るか */
export function enoughRoom(total: number, free: number): boolean {
	return total + SpareBytes <= free;
}

// ---- 戻せない名前 ----

export type Bad = { name: string; reason: string };
/**
 * 名前だけで、自動では戻せないと分かるもの。others は、ぶつかる相手としてだけ見る名前 (HEAD と先の全部)。
 * 大小だけが違う名前は同じ 1 つのファイルなので、戻した直後に「除く」で消してしまう。親と子の組は、片方を戻すともう片方が消える
 */
export function badNames(names: string[], fold: boolean, others: string[] = []): Bad[] {
	const bad = new Map<string, string>();
	const add = (name: string, reason: string): void => { if (!bad.has(name)) { bad.set(name, reason); } };
	const key = (n: string): string => (fold ? n.normalize('NFC').toLowerCase() : n);
	const target = new Set(names);
	const groups = new Map<string, Set<string>>();
	for (const n of [...names, ...others]) {
		const g = groups.get(key(n));
		if (g == null) { groups.set(key(n), new Set([n])); } else { g.add(n); }
	}
	const report = (all: string[], reason: string): void => { if (all.some((n) => target.has(n))) { for (const n of all) { add(n, reason); } } };
	for (const n of names) { if (n.includes('\n') || n.startsWith('"')) { add(n, '名前に、改行か、先頭の " がある'); } }
	for (const [k, g] of groups) {
		if (g.size > 1) { report([...g], '大小か、濁点の持ち方だけが違う名前がある'); }
		for (let at = k.indexOf('/'); at >= 0; at = k.indexOf('/', at + 1)) {
			const parent = groups.get(k.slice(0, at));
			if (parent != null) { report([...parent, ...g], 'ファイルとフォルダが入れ替わる名前がある'); }
		}
	}
	return [...bad].map(([name, reason]) => ({ name, reason }));
}

/** いまの実体を見て、ふつうのファイルでないものを挙げる。途中のフォルダがリンクだと、リポジトリの外へ出る */
function badOnDisk(c: Context, name: string): string | null {
	const parts = name.split('/');
	for (let i = 1; i < parts.length; i++) {
		const s = lstat(path.join(c.top, ...parts.slice(0, i)));
		if (s == null) { return null; }
		if (!s.isDirectory()) { return '途中のフォルダが、リンクかファイルになっている'; }
	}
	const s = lstat(path.join(c.top, name));
	return s == null || s.isFile() ? null : 'ふつうのファイルでない';
}

// ---- 対象を調べる ----

type Target = {
	name: string; kind: 'restore' | 'remove'; exists: boolean;
	/** 作業フォルダの中身が、HEAD とも先とも違う */
	written: boolean;
	/** index の中身が、HEAD とも先とも違うとき、その番号。同じなら空 */
	staged: string;
	inIndex: boolean;
};
type Plan = { head: string; common: string; mark: Mark; root: string; before: Kept[]; targets: Target[]; locks: Locks; spans: Span[]; word: string };
const isStar = (t: Target): boolean => t.written || t.staged !== '';

type Entry = { mode: string; id: string; stage: string };
async function tree(c: Context, rev: string): Promise<Map<string, Entry>> {
	const m = new Map<string, Entry>();
	for (const l of items(await see(c, ['ls-tree', '-r', '-z', rev], '比べる中身'))) {
		const tab = l.indexOf('\t');
		const [mode, , id] = l.slice(0, tab).split(' ');
		m.set(l.slice(tab + 1), { mode, id, stage: '0' });
	}
	return m;
}

/** 作業フォルダの中身の番号。改行の変換とフィルタは、git と同じに掛かる。引数の長さの限りを超えないように分ける */
async function hashes(c: Context, names: string[]): Promise<Map<string, string>> {
	const m = new Map<string, string>();
	for (let at = 0; at < names.length;) {
		const part: string[] = [];
		for (let size = 0; at < names.length && (part.length === 0 || size + names[at].length < 20000); at++) { part.push(names[at]); size += names[at].length + 3; }
		const ids = (await see(c, ['hash-object', '--', ...part], 'ファイルの中身')).out.split('\n').map((s) => s.trim());
		if (ids.length !== part.length) { throw unknownFail('ファイルの中身', ' (git hash-object)'); }
		part.forEach((n, i) => m.set(n, ids[i]));
	}
	return m;
}

const keepFail = (name: string, reason: string): Fail => new Fail(ExitFailed, '控えを作れませんでした: ' + name + ' (' + reason + ')。' + Nothing);

async function inspect(c: Context, half: Half, head: string): Promise<Target[]> {
	const names = [...half.restore, ...half.remove];
	const base = await tree(c, head);
	const theirs: Map<string, Entry>[] = [];
	for (const t of half.targets) { theirs.push(await tree(c, t)); }
	const index = new Map<string, Entry[]>();
	for (const l of items(await see(c, ['ls-files', '-s', '-z'], 'index の中身'))) {
		const tab = l.indexOf('\t');
		const [mode, id, stage] = l.slice(0, tab).split(' ');
		const name = l.slice(tab + 1);
		index.set(name, [...(index.get(name) ?? []), { mode, id, stage }]);
	}
	const fold = FoldOs || (await inRepo(c, ['config', '--type=bool', '--get', 'core.ignorecase'])).out === 'true';
	const bad = badNames(names, fold, [...base.keys(), ...theirs.flatMap((t) => [...t.keys()])]);
	for (const name of names) {
		const entries = [base.get(name), ...theirs.map((t) => t.get(name)), ...(index.get(name) ?? [])].filter((e) => e != null);
		const reason = entries.some((e) => e.stage !== '0') ? 'ぶつかった跡がある'
			: entries.some((e) => !e.mode.startsWith('100')) ? 'ふつうのファイルでない' : badOnDisk(c, name);
		if (reason != null && !bad.some((b) => b.name === name)) { bad.push({ name, reason }); }
	}
	if (bad.length > 0) {
		throw new Fail(ExitConflict, '自動では戻せない名前があります: ' + bad.map((b) => JSON.stringify(b.name).slice(1, -1) + ' (' + b.reason + ')').join(' ・ ') + '。' + Stopped);
	}
	const present = names.filter((n) => lstat(path.join(c.top, n)) != null);
	for (const n of present) {
		try { fs.closeSync(fs.openSync(path.join(c.top, n), 'r')); } catch (e) { throw keepFail(n, '読めない: ' + errorCode(e)); }
	}
	const now = await hashes(c, present);
	return names.map((name, i) => {
		const known = [base.get(name), ...theirs.map((t) => t.get(name))].filter((e) => e != null).map((e) => e.id);
		const id = now.get(name);
		const staged = index.get(name)?.[0]?.id ?? '';
		return {
			name, kind: i < half.restore.length ? 'restore' : 'remove', exists: id != null, inIndex: staged !== '',
			written: id != null && !known.includes(id), staged: staged !== '' && !known.includes(staged) ? staged : '',
		};
	});
}

/** 半端かを、ふつうの同期と同じ条件で見る。書かない ・ 消さない */
async function lookSafely(c: Context, mark: Mark): Promise<Half | null> {
	try { return await look(c, mark, c.deadline); }
	catch (e) {
		if (Date.now() >= c.deadline) { throw lateFail(); }
		const sub = e instanceof Fail ? /\(git [^)]+\)/.exec(e.message)?.[0] ?? '' : '(' + (e instanceof Error ? e.message : String(e)) + ')';
		throw unknownFail('作業フォルダが半端か', ' ' + sub + (e instanceof Fail && e.cut?.stopped.ended === false ? StillRunning : ''));
	}
}

/** 何も書かずに、対象を調べる。することが無ければ、その報告を返す */
async function survey(c: Context): Promise<Plan | Report> {
	const branch = await findUpstream(c);
	const [common, head] = (await see(c, ['rev-parse', '--path-format=absolute', '--git-common-dir', 'HEAD'], '.git の場所')).out.split('\n');
	if (common === '' || !/^[0-9a-f]{40,}$/.test(head ?? '')) { throw unknownFail('.git の場所'); }
	const root = keepRoot(c, common);
	const mark = readMark(c);
	if (mark == null || mark.head === '') { throw new Fail(ExitConflict, '止まったときの印を読めないため、' + Stopped + '。ai-agent-tools に知らせてください'); }
	const before = earlier(c, root, mark);
	const markedMs = fs.statSync(path.join(c.gitDir, MarkFile)).mtimeMs;
	const spans = [{ from: markedMs - NearMs, to: markedMs + NearMs }, ...before.map((k) => ({ from: k.info.startedMs, to: k.info.startedMs + NearMs }))];
	// 動いている git があれば、この後で半端になりうるので、判定より先に見る
	await waitForGit(c, spans);

	const half = await lookSafely(c, mark);
	const locks = findLocks(c, common, branch, spans);
	if (half != null && (mark.head !== head || mark.upstream !== upstreamOf(c))) {
		const at = (h: string, u: string): string => h.slice(0, 7) + (mark.upstream !== upstreamOf(c) ? ' ' + u : '');
		throw new Fail(ExitConflict, '止まった後に、ブランチが動いています (印の時 ' + at(mark.head, mark.upstream) + ' ・ 今 ' + at(head, upstreamOf(c)) + ')。' + Stopped + '。ai-agent-tools に知らせてください');
	}
	if (locks.foreign.length > 0) {
		throw new Fail(ExitConflict, '止まった回のものと確かめられないロックがあります: ' + locks.foreign.map((l) => l.name + ' (更新 ' + jst(l.ms) + ')').join(' ・ ') + '。' + Stopped);
	}
	if (half == null && locks.own.length === 0) {
		const kept = before.map((k) => '\n前の回の控え: ' + shown(k.dir) + writtenIn(k)).join('');
		return { code: ExitOk, mark: '✅', text: '作業フォルダは半端ではありません。戻すものはありません。次の同期は、ふつうに進みます' + kept, toOut: true };
	}
	const targets = half == null ? [] : await inspect(c, half, head);
	const parts = [head, mark.startedMs, targets.map((t) => [t.kind, t.name]), locks.own.map(lockKey)];
	const word = crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 8);
	return { head, common, mark, root, before, targets, locks, spans, word };
}

// ---- 表示 ----

const writtenIn = (k: Kept): string => (k.info.stars.length > 0 ? ' (自分で書いた分があるかもしれないファイル: ' + k.info.stars.join(' ・ ') + ')' : '');

function display(c: Context, p: Plan, first: string): string {
	const wide = Math.max(0, ...p.targets.map((t) => t.name.length));
	const rows = (kind: Target['kind']): string[] => p.targets.filter((t) => t.kind === kind).map((t) => {
		const notes = [isStar(t) ? '★' : '', t.staged !== '' ? '(add した中身)' : '', t.exists ? '' : kind === 'restore' ? '(いまは無い。元に戻る)' : '(いまは無い)'].filter((n) => n !== '');
		return '  ' + (notes.length > 0 ? t.name.padEnd(wide) + '  ' + notes.join(' ') : t.name);
	});
	const part = (title: string, list: string[]): string[] => (list.length > 0 ? [title.replace('#', String(list.length)), ...list] : []);
	const lockRows = (l: Lock[]): string[] => l.map((x) => '  ' + x.name + ' (更新 ' + jst(x.ms) + ')');
	return [
		first,
		'',
		'止まった時刻: ' + jst(p.mark.startedMs),
		'リポジトリ: ' + shown(c.top),
		...p.before.map((k) => '前の回の控え: ' + shown(k.dir) + writtenIn(k)),
		'',
		...part('取り込む前の中身へ戻すファイル (# 件)', rows('restore')),
		...part('取り込みで出来たので、除くファイル (# 件)', rows('remove')),
		...part('止まった git が残したので、消すロック (# 件)', lockRows(p.locks.own)),
		...part('ほかに残っているロック (消しません。# 件)', lockRows(p.locks.other)),
		'',
		...(p.targets.some(isStar) ? ['★ は、自分で書いた分があるかもしれないファイルです。戻す前に全部を控えるので、後から取り出せます。', ''] : []),
		'戻すときは、次を流してください。対象を控えて、中身が同じことを確かめてから戻します。',
		'戻す間は、上のファイルを開いたり書いたりしないでください。',
		'AI エージェントは、この表示を利用者に見せ、指示を受けてから流してください。',
		'',
		'  safe-push "' + shown(c.top, '$HOME') + '" --recover=' + p.word,
	].join('\n');
}

// ---- 控える ----

type Backup = { dir: string; files: Map<string, Digest | null>; index: Digest | null };

/** add した中身を、バイトのまま読む。番号は中身から作られるので、計算し直して合うかを見る */
async function blob(c: Context, name: string, id: string): Promise<Buffer> {
	const body = await capture('git', ['cat-file', 'blob', id], c.top, Math.min(Minute, c.deadline - Date.now()));
	const again = body == null ? '' : crypto.createHash(id.length === 64 ? 'sha256' : 'sha1').update('blob ' + body.length + '\0').update(body).digest('hex');
	if (body == null || again !== id) { throw keepFail(name, 'add した中身を読めない'); }
	return body;
}

function makeDir(c: Context, root: string): string {
	fs.mkdirSync(root, { recursive: true });
	const base = path.join(root, repoName(c) + '-' + jst(Date.now(), true).replace(/[/:]/g, '').replace(' ', '-'));
	for (let n = 1; ; n++) {
		const dir = n === 1 ? base : base + '-' + n;
		try { fs.mkdirSync(dir); return dir; } catch (e) { if (errorCode(e) !== 'EEXIST' || n >= 100) { throw e; } }
	}
}

/** 全部を写し、写した先を読み直して、同じことを確かめる。info.json は最後に書く (無ければ、作りかけの控え) */
async function backUp(c: Context, p: Plan, dir: string): Promise<Backup> {
	const indexFile = path.join(c.gitDir, 'index');
	const staged = new Map<string, Buffer>();
	for (const t of p.targets) { if (t.staged !== '') { staged.set(t.name, await blob(c, t.name, t.staged)); } }
	let total = [...staged.values()].reduce((n, b) => n + b.length, 0) + (fs.existsSync(indexFile) ? fs.statSync(indexFile).size : 0);
	for (const t of p.targets) { total += Number(lstat(path.join(c.top, t.name))?.size ?? 0); }
	const room = fs.statfsSync(dir);
	if (!enoughRoom(total, room.bavail * room.bsize)) { throw keepFail(shown(p.root), '空きが足りない'); }

	const copy = (from: string, to: string, name: string): Digest => {
		try {
			fs.mkdirSync(path.dirname(to), { recursive: true });
			const was = digest(from);
			fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
			if (!sameDigest(was, digest(to))) { throw keepFail(name, '写しが元と違う'); }
			return was;
		} catch (e) { throw e instanceof Fail ? e : keepFail(name, errorCode(e)); }
	};
	const files = new Map<string, Digest | null>();
	for (const t of p.targets) {
		const from = path.join(c.top, t.name);
		files.set(t.name, lstat(from) == null ? null : copy(from, path.join(dir, 'files', t.name), t.name));
	}
	for (const [name, body] of staged) {
		const to = path.join(dir, 'staged', name);
		fs.mkdirSync(path.dirname(to), { recursive: true });
		fs.writeFileSync(to, body, { flag: 'wx' });
		if (!fs.readFileSync(to).equals(body)) { throw keepFail(name, '写しが元と違う'); }
	}
	const index = fs.existsSync(indexFile) ? copy(indexFile, path.join(dir, 'index'), '.git/index') : null;

	// 対象の数と、控えの数を比べる
	const kept = [...files.values()].filter((d) => d != null).length;
	const there = kept === 0 ? 0 : fs.readdirSync(path.join(dir, 'files'), { withFileTypes: true, recursive: true }).filter((d) => d.isFile()).length;
	if (files.size !== p.targets.length || there !== kept) { throw keepFail(shown(dir), '控えの数が合わない'); }

	const now = Date.now();
	const info: Info = {
		version: 1, time: jst(now, true), startedMs: now, gitDir: slash(c.gitDir), markMs: p.mark.startedMs, head: p.head, upstream: p.mark.upstream,
		files: p.targets.map((t) => ({ name: t.name, kind: t.kind, ...(files.get(t.name) ?? { missing: true as const }) })),
		staged: [...staged.keys()], stars: p.targets.filter(isStar).map((t) => t.name),
	};
	for (const kind of ['restore', 'remove'] as const) { fs.writeFileSync(listFile(dir, kind), p.targets.filter((t) => t.kind === kind).map((t) => t.name + '\0').join('')); }
	fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify(info, null, '\t') + '\n');
	return { dir, files, index };
}
/** git に渡す名前の一覧 (NUL 区切り) */
const listFile = (dir: string, kind: Target['kind']): string => path.join(dir, kind + '-names');

/** いまの中身が、控えと同じか。無かったものが出来ている ・ 読めないも、違うとみなす */
function unchanged(file: string, was: Digest | null): boolean {
	try { return sameDigest(was, lstat(file) == null ? null : digest(file)); } catch { return false; }
}

/** 書き換える直前の確かめ。1 つでも違えば、何も変えずに止まる */
async function checkAgain(c: Context, p: Plan, b: Backup): Promise<void> {
	const late = (): void => { if (Date.now() >= c.deadline) { throw lateFail(); } };
	late();
	await waitForGit(c, p.spans);
	const head = (await see(c, ['rev-parse', 'HEAD'], 'HEAD')).out;
	const changed = [
		...(head === p.head ? [] : ['HEAD']),
		...p.locks.own.filter((l) => lockKey(lockAt(l.file, p.common)) !== lockKey(l)).map((l) => l.name),
		...(unchanged(path.join(c.gitDir, 'index'), b.index) ? [] : ['.git/index']),
		...p.targets.filter((t) => badOnDisk(c, t.name) != null || !unchanged(path.join(c.top, t.name), b.files.get(t.name) ?? null)).map((t) => t.name),
	];
	if (changed.length > 0) { throw new Fail(ExitFailed, '控えている間に、ファイルが書き換わりました: ' + changed.join(' ・ ') + '。' + Nothing + '。' + Again); }
	late();
}

// ---- 戻す ----

/** ロックを消す。直前にもう一度見て、替わっていれば消さない。開かれていて消せないときは、少し待ってやり直す */
async function removeLock(l: Lock, common: string): Promise<string> {
	let why = '';
	for (let i = 0; i < 10; i++) {
		if (i > 0) { await sleep(300); }
		if (lockKey(lockAt(l.file, common)) !== lockKey(l)) { return '見た後に変わった'; }
		try { fs.unlinkSync(l.file); return ''; } catch (e) { why = errorCode(e); }
	}
	return why;
}

async function rewrite(c: Context, p: Plan, b: Backup, guard: Guard, begun: () => void): Promise<void> {
	/** 書き換えを始めた後の失敗。控えも印も残す */
	const half = async (why: string): Promise<Fail> => {
		let rest = '';
		try { const h = await look(c, p.mark, c.cleanUntil); rest = '残り ' + (h == null ? 0 : h.restore.length + h.remove.length) + ' 件'; } catch { rest = '残りの数は確かめられませんでした'; }
		return new Fail(ExitFailed, '途中まで戻しました (' + why + ')。' + rest + '。控え: ' + shown(b.dir) + '。もう一度 --recover を流すと、続きから戻します');
	};
	const step = async (args: string[], what: string): Promise<void> => {
		const r = await inRepo(c, args, c.cleanUntil);
		if (r.timedOut != null) { throw await half(what + 'が時間切れ' + (r.stopped?.ended === false ? StillRunning : '')); }
		if (r.code !== 0) { throw await half(what + 'に失敗。開いているアプリを閉じてください'); }
		if (guard.asked) { throw await half('中断'); }
	};
	const fromFile = (kind: Target['kind']): string[] => ['--pathspec-from-file=' + listFile(b.dir, kind), '--pathspec-file-nul'];

	let gone = 0;
	for (const l of p.locks.own) {
		const why = await removeLock(l, p.common);
		if (why !== '' && gone === 0) { throw new Fail(ExitFailed, l.name + ' を消せませんでした (' + why + ')。' + Nothing + '。' + Again); }
		if (why !== '') { throw await half(l.name + ' を消せない: ' + why); }
		gone++;
		begun();
	}
	begun();
	if (p.targets.some((t) => t.kind === 'restore')) {
		await step(['--literal-pathspecs', 'restore', '--source=' + p.head, '--staged', '--worktree', ...fromFile('restore')], 'ファイルを戻すの');
	}
	await holdAt('remove');
	const remove = p.targets.filter((t) => t.kind === 'remove');
	// 中身は控えてあるので、add した中身が違っていても外す (-f)
	if (remove.some((t) => t.inIndex)) { await step(['--literal-pathspecs', 'rm', '--cached', '-f', '-q', '--ignore-unmatch', ...fromFile('remove')], 'index から除くの'); }
	for (const t of remove) {
		// 1 件ずつの間に、Ctrl+C の知らせを受け取れるようにする (同期の処理だけが続くと、届かない)
		await sleep(0);
		if (guard.asked) { throw await half('中断'); }
		const file = path.join(c.top, t.name);
		if (badOnDisk(c, t.name) != null || !unchanged(file, b.files.get(t.name) ?? null)) { throw await half(t.name + ' が、控えた後に書き換わった'); }
		try { fs.rmSync(file, { force: true }); } catch (e) { throw await half(t.name + ' を除けない: ' + errorCode(e) + '。開いているアプリを閉じてください'); }
		// 取り込みで出来たフォルダが空になれば、git と同じように除く。空でなければ失敗するので、残る
		for (let dir = path.dirname(t.name); dir !== '.'; dir = path.dirname(dir)) { try { fs.rmdirSync(path.join(c.top, dir)); } catch { break; } }
	}

	let after: Half | null;
	try { after = await look(c, p.mark, c.cleanUntil); } catch { throw await half('戻した後の確かめに失敗'); }
	if (after != null) {
		throw new Fail(ExitConflict, '戻した後も、半端なファイルがあります: ' + [...after.restore, ...after.remove].join(' ・ ') + '。控え: ' + shown(b.dir) + '。印は残しました。ai-agent-tools に知らせてください');
	}
	await holdAt('mark');
	dropMark(c);
}

function finished(p: Plan, b: Backup): string {
	const count = (kind: Target['kind']): number => p.targets.filter((t) => t.kind === kind).length;
	const stars = p.targets.filter(isStar);
	const older = p.before.filter((k) => k.info.stars.length > 0);
	return [
		'取り込む前の状態に戻しました (戻した ' + count('restore') + ' 件 ・ 除いた ' + count('remove') + ' 件 ・ 消したロック ' + p.locks.own.length + ' 件)。',
		'',
		'控え: ' + shown(path.join(b.dir, 'files')),
		'',
		'次にすること',
		'  1. いつもと同じ形で同期する。--all で同期しているリポジトリは --all、名指しなら、いつもの名前を渡す。',
		'     名指しのリポジトリで --all にすると、ほかの書きかけまで送られる',
		...(stars.length + older.length === 0 ? ['  2. 自分で書いた分は見つかりませんでした。書き足すものはありません'] : [
			'  2. 「同期しました」と出たら、次のファイルを控えから開き、自分が書いた所だけを、今のファイルへ書き足す。',
			'     途中で切れたファイルのこともあるので、丸ごと上書きしない',
			...stars.map((t) => '       ' + t.name + (t.staged !== '' ? '  (add した中身は、控えの staged/ にある)' : '')),
			...older.flatMap((k) => ['     前の回の控え: ' + shown(path.join(k.dir, 'files')), ...k.info.stars.map((n) => '       ' + n)]),
		]),
		'  3. 確かめ終わったら、控えは消してよい',
	].join('\n');
}

/** ロックを取り、rebase の途中でないことを見てから呼ぶ。word が空なら、表示だけ */
export async function recover(c: Context, word: string, guard: Guard): Promise<Report> {
	if (!hasMark(c)) { return { code: ExitOk, mark: '✅', text: '途中で止まった取り込みはありません。何もしていません', toOut: true }; }
	const p = await survey(c);
	if ('code' in p) { return p; }
	if (word === '') { return { code: ExitConflict, mark: '⚠️', text: display(c, p, '取り込みが途中で止まっています。まだ何も変えていません。'), toOut: true }; }
	if (word !== p.word) { return { code: ExitConflict, mark: '❌', text: display(c, p, '前に表示したときから、対象が変わりました。まだ何も変えていません。'), toOut: false }; }

	let dir = '';
	let started = false;
	try {
		try { dir = makeDir(c, p.root); } catch (e) { throw keepFail(shown(p.root), errorCode(e)); }
		const b = await backUp(c, p, dir);
		await holdAt('write');
		await checkAgain(c, p, b);
		guard.busy = true;
		await rewrite(c, p, b, guard, () => { started = true; });
		return { code: ExitOk, mark: '✅', text: finished(p, b), toOut: true };
	}
	catch (e) {
		// 書き換えを始める前なら、この回が作った控えだけを消す。始めた後は、必ず残す
		if (!started && dir !== '') { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 残っても、害は無い */ } }
		if (e instanceof Fail) { throw e; }
		throw new Fail(ExitFailed, '予期しない失敗: ' + errorCode(e) + ' ' + (e instanceof Error ? e.message.replaceAll(os.homedir(), '~') : '') + '。' + (started ? '途中まで戻しました。控え: ' + shown(dir) + '。もう一度 --recover を流してください' : Nothing));
	}
	finally { guard.busy = false; }
}
