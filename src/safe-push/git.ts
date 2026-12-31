/*
	safe-push の土台: 終了コード ・ 試験で縮める値 ・ 時刻 ・ git の起動と止め方 ・ ロック ・ ブランチと上流。
	同期 (main.ts) と、半端な取り込みの判定 (half.ts) から使う。読み込んでも何も始まらない。
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const ExitOk = 0;
export const ExitFailed = 1;
export const ExitConflict = 3;
export const ExitPushFailed = 4;
export const ExitBadArgs = 5;

/**
 * 値は計画 i261018-01 の決める点 45 ・ 50 ・ 54。
 * テストだけが環境変数で縮める（本番は環境変数を読まないのと同じ既定）。
 */
export function numberFrom(name: string, fallback: number): number {
	const n = Number(process.env[name]);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}
/** ロックを取る回数。3 秒おきに 4 回（初回を含む）。約 9 秒 */
export const LockAttempts = 4;
export const LockIntervalMs = numberFrom('SAFE_PUSH_TEST_LOCK_INTERVAL_MS', 3000);
/** git の 1 回の打ち切り */
export const CallMs = numberFrom('SAFE_PUSH_TEST_CALL_MS', 60 * 1000);
/** 一続き全体の上限（ロックを取ってから） */
export const RunMs = numberFrom('SAFE_PUSH_TEST_RUN_MS', 3 * 60 * 1000);
/** ロックを古いとみなす長さ。持ち主は、片付けも含めてこれより前に終わるので、古ければ持ち主は居ない */
export const StaleMs = numberFrom('SAFE_PUSH_TEST_LOCK_STALE_MS', 5 * 60 * 1000);
/** 止める命令 (taskkill) と、止めた git の終わりを待つ長さ */
export const KillMs = numberFrom('SAFE_PUSH_TEST_KILL_MS', 15 * 1000);
/** 片付けは、ロックが古いとみなされるより、これだけ前に終える */
export const StaleMarginMs = 30 * 1000;

export class Fail extends Error {
	code: number;
	/** 上限で git を止めた失敗のとき、止めた git。後始末で使う */
	cut: { sub: string; stopped: Stopped } | null = null;
	constructor(code: number, message: string) {
		super(message);
		this.code = code;
	}
}

// ---- 時刻（JST） ----

export function jst(ms: number, full: boolean = false): string {
	const parts = new Intl.DateTimeFormat('ja-JP', {
		timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
	}).formatToParts(new Date(ms));
	const v = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
	const monthDay = v('month') + '/' + v('day');
	const hourMinute = v('hour') + ':' + v('minute');
	return full ? v('year') + '/' + monthDay + ' ' + hourMinute + ':' + v('second') : monthDay + ' ' + hourMinute;
}

export function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- git ----

/** 上限で止めた git。起動しなかったときは作らない */
export type Stopped = {
	startedMs: number;
	/** 終わったことを確かめられたか */
	ended: boolean;
	/** 起動する直前に index.lock があったか */
	lockBefore: boolean;
	/** 止める命令が挙げた番号。消せなかった理由に、まだ生きている数を書く */
	pids: number[];
};
/** raw は、前後の空白を削らない出力。-z で名前を読むときに使う */
export type GitResult = { code: number; out: string; err: string; raw?: string; timedOut?: 'call' | 'run'; stopped?: Stopped };

/** 止めた結果。gone は、子も含めて残っていないと言えるか。pids は、止める命令が挙げた番号 */
export type Killed = { gone: boolean; pids: number[] };

/**
 * taskkill の終わり方と出力から、全部が消えたかを見る。長くても KillMs まで待つ。
 *   ・128 は、直前に自分で終わっていた (git は子の終わりを待つので、子も残らない)
 *   ・0 は、止める要求が通っただけで、消え終わったとは限らない。挙げた番号が 1 つも生きていなくなるまで待つ
 *   ・ほかの値は、止める間に子が自分で終わったときにも返る (12/30 に実測で 255)。0 と同じく、番号で見る
 * 番号が読めないときは、終了コードだけで決める。番号が使い回されていれば、残っていると見る側に倒れる
 */
export async function allGone(code: number | null, text: string): Promise<Killed> {
	const pids = [...new Set((text.match(/\d+/g) ?? []).map(Number))].filter((p) => p > 0 && p !== process.pid);
	if (code === 128) { return { gone: true, pids: [] }; }
	if (pids.length === 0) { return { gone: code === 0, pids }; }
	const until = Date.now() + KillMs;
	while (pids.some(alive)) {
		if (Date.now() >= until) { return { gone: false, pids }; }
		await sleep(100);
	}
	return { gone: true, pids };
}

/** 動いている git を、子ごと止める。止める命令の終わりと、止めたものが消えるまで待つ */
export function killTree(pid: number | undefined): Promise<Killed> {
	if (pid == null) { return Promise.resolve({ gone: true, pids: [] }); }
	if (process.platform === 'win32') {
		// 待たずに終わると、止める命令も一緒に消え、git の子 (rebase など) が、ロックを放した後も動き続ける (i261227-02 の調査)
		return new Promise((resolve) => {
			const k = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
			// 見るのは番号だけなので、文字コードは問わない
			let text = '';
			k.stdout.on('data', (d: Buffer) => { text += d.toString('latin1'); });
			k.stderr.on('data', (d: Buffer) => { text += d.toString('latin1'); });
			k.on('error', () => resolve({ gone: false, pids: [] }));
			k.on('close', (code) => { void allGone(code, text).then(resolve); });
		});
	}
	try { process.kill(-pid, 'SIGKILL'); } catch { /* すでに終わっている */ }
	return Promise.resolve({ gone: true, pids: [] });
}

/**
 * git を 1 回呼ぶ。1 回の打ち切り（CallMs）と、一続き全体の残り時間の、短いほうで止める。
 * 同期の API は使わない（同じプロセスの非同期処理を止めるため）。
 */
export function git(cwd: string, args: string[], deadline: number | null = null, gitDir: string = '', extraEnv: NodeJS.ProcessEnv = {}): Promise<GitResult> {
	let limit = CallMs;
	let reason: 'call' | 'run' = 'call';
	if (deadline != null) {
		const remaining = deadline - Date.now();
		if (remaining <= 0) { return Promise.resolve({ code: -1, out: '', err: '', timedOut: 'run' }); }
		if (remaining < limit) { limit = remaining; reason = 'run'; }
	}
	const lockBefore = gitDir !== '' && fs.existsSync(path.join(gitDir, 'index.lock'));
	const startedMs = Date.now();
	const env: NodeJS.ProcessEnv = {
		...process.env,
		// 認証や編集の入力待ちで固まらないようにする。メッセージの言語も揃える（失敗の種類を文字で見分けるため）
		GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', LC_ALL: 'C',
		...extraEnv,
	};
	// 見るだけの git が、ついでに index を書こうとしてロックを取らないようにする (止めたときに残さない)
	if (args[0] === 'status' || args[0] === 'diff') { env.GIT_OPTIONAL_LOCKS = '0'; }
	return new Promise((resolve) => {
		let done = false;
		let cutting = false;
		let out = '';
		let err = '';
		const finish = (r: GitResult): void => {
			if (done) { return; }
			done = true;
			clearTimeout(timer);
			resolve(r);
		};
		const child = spawn('git', args, {
			cwd,
			env,
			stdio: ['ignore', 'pipe', 'pipe'],
			windowsHide: true,
			detached: process.platform !== 'win32',
		});
		const exited = new Promise<boolean>((r) => { child.on('exit', () => r(true)); });
		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		child.stdout.on('data', (d: string) => { out += d; });
		child.stderr.on('data', (d: string) => { err += d; });
		const cut = async (): Promise<void> => {
			cutting = true;
			// 止める命令の結果と、git が終わったことの、両方を見る
			const both = Promise.all([killTree(child.pid), exited]).then(([killed]) => killed);
			const { gone: ended, pids } = await Promise.race([both, sleep(KillMs).then((): Killed => ({ gone: false, pids: [] }))]);
			child.stdout.destroy();
			child.stderr.destroy();
			finish({ code: -1, out, err, timedOut: reason, stopped: { startedMs, ended, lockBefore, pids } });
		};
		const timer = setTimeout(() => { void cut(); }, limit);
		child.on('error', (e) => { if (!cutting) { finish({ code: -1, out, err: String(e) }); } });
		child.on('close', (code) => { if (!cutting) { finish({ code: code ?? -1, out: out.trim(), err: err.trim(), raw: out }); } });
	});
}

// ---- ロック ----

export type LockBody = { host: string; pid: number; startedMs: number; started: string };

export function hostName(): string {
	return process.env.SAFE_PUSH_TEST_HOSTNAME || os.hostname();
}

export function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		// EPERM は、あるが権限が無い（生きている）
		return (e as NodeJS.ErrnoException).code === 'EPERM';
	}
}

export function readLock(lock: string): string | null {
	try { return fs.readFileSync(lock, 'utf8'); } catch { return null; }
}

export function parseLock(raw: string): LockBody | null {
	try {
		const o = JSON.parse(raw) as Partial<LockBody>;
		if (typeof o.host === 'string' && typeof o.pid === 'number' && typeof o.startedMs === 'number') {
			return { host: o.host, pid: o.pid, startedMs: o.startedMs, started: String(o.started ?? '') };
		}
	} catch { /* 作っている途中や壊れた中身 */ }
	return null;
}

/** 「無いときだけ作る」。作れたら true */
export function tryCreate(lock: string, body: LockBody): boolean {
	let fd: number;
	try {
		fd = fs.openSync(lock, 'wx');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'EEXIST') { return false; }
		throw e;
	}
	try { fs.writeSync(fd, JSON.stringify(body)); }
	finally { fs.closeSync(fd); }
	return true;
}

/**
 * 残っているロックが古いか。古ければ、報告に書く説明を返す。
 *   ・同じホストで pid のプロセスが無い          → すぐ古い
 *   ・開始から StaleMs を過ぎている（ホストを問わず）→ 古い（持ち主は、片付けも含めてこれより前に終わるので、居ない）
 *   ・別のホストの pid は確かめられないので、期限だけで判断する
 */
export function staleNotice(lock: string, raw: string): string | null {
	const body = parseLock(raw);
	const now = Date.now();
	if (body == null) {
		// 作っている途中かもしれない。古くなるまでは待つ
		let mtime = now;
		try { mtime = fs.statSync(lock).mtimeMs; } catch { /* 消えた */ }
		return now - mtime > StaleMs ? '古いロックを取り除きました (中身を読めませんでした)' : null;
	}
	const same = body.host === hostName();
	if ((same && !alive(body.pid)) || now - body.startedMs > StaleMs) {
		return '古いロックを取り除きました (pid ' + body.pid + ' ・ 開始 ' + jst(body.startedMs) + ' ・ ' + (same ? '同じホスト' : '別のホスト') + ')';
	}
	return null;
}

export type Locked = { release: () => void; notice: string; startedMs: number };

/** 3 秒おきに 4 回（約 9 秒）取り直す。取れなければ null（飛ばす） */
export async function acquire(lock: string): Promise<Locked | null> {
	const body: LockBody = { host: hostName(), pid: process.pid, startedMs: Date.now(), started: jst(Date.now(), true) };
	let notice = '';
	/** 古さは、待ち始めでなく、取れた時刻から数える */
	const create = (): boolean => {
		body.startedMs = Date.now();
		body.started = jst(body.startedMs, true);
		return tryCreate(lock, body);
	};
	const release = (): void => {
		// 放すのは自分のロックだけ。古いと見なされて取り除かれ、別の呼び出しが取り直したものを消さない
		const raw = readLock(lock);
		const now = raw == null ? null : parseLock(raw);
		if (now != null && now.host === body.host && now.pid === body.pid && now.startedMs === body.startedMs) {
			try { fs.unlinkSync(lock); } catch { /* すでに無い */ }
		}
	};
	for (let attempt = 1; attempt <= LockAttempts; attempt++) {
		if (create()) { return { release, notice, startedMs: body.startedMs }; }
		const raw = readLock(lock);
		if (raw == null) {
			// 読む間に消えた。すぐ取り直す
			if (create()) { return { release, notice, startedMs: body.startedMs }; }
		}
		else {
			const why = staleNotice(lock, raw);
			// 取り除く直前に、中身が変わっていないことを見る（取り直されたロックを消さない）
			if (why != null && readLock(lock) === raw) {
				try { fs.unlinkSync(lock); notice = why; } catch { /* 別の呼び出しが先に取り除いた */ }
				if (create()) { return { release, notice, startedMs: body.startedMs }; }
			}
		}
		if (attempt < LockAttempts) { await sleep(LockIntervalMs); }
	}
	return null;
}

// ---- 置き場と上流 ----

export function samePath(a: string, b: string): boolean {
	const x = fs.realpathSync.native(a);
	const y = fs.realpathSync.native(b);
	return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

export const CommitKept = 'commit は手元に残してあります';
export const ChangeKept = '変更は手元に残してあります';

export function timeoutFail(sub: string, r: GitResult, kept: string = CommitKept): Fail {
	const fail = new Fail(ExitFailed, (r.timedOut === 'run' ? '一続きの上限を超えたため、止めました' : 'git が時間切れになりました') + ' (git ' + sub + ')。' + kept);
	if (r.stopped != null) { fail.cut = { sub, stopped: r.stopped }; }
	return fail;
}

export type Context = {
	top: string; gitDir: string; remote: string; merge: string; all: boolean; paths: string[];
	deadline: number;
	/** 片付けを終える時刻の限り。ロックが古いとみなされる前に終える */
	cleanUntil: number;
	/** 取り込む直前の HEAD。取り込みの rebase が、この回のものかを見分ける */
	head: string;
	/** 取り込みの git を起動する直前の時刻 */
	pullMs: number;
};

/** 一続きの中の git。index.lock が前からあったかも控える */
export function inRepo(c: Context, args: string[], deadline: number = c.deadline, extraEnv: NodeJS.ProcessEnv = {}): Promise<GitResult> {
	return git(c.top, args, deadline, c.gitDir, extraEnv);
}

export function upstreamOf(c: Context): string {
	return c.remote + '/' + c.merge.replace(/^refs\/heads\//, '');
}

/**
 * HEAD が指すブランチの名前。ファイルから読めれば、git を起動しない。
 * 読めない ・ ブランチを指していない ・ ファイルに書かない置き場 (reftable は .invalid と書く) なら空。git に聞き直す
 */
export function headBranch(c: Context): string {
	try {
		const name = /^ref: refs\/heads\/(\S+)\n?$/.exec(fs.readFileSync(path.join(c.gitDir, 'HEAD'), 'utf8'))?.[1] ?? '';
		return name === '.invalid' ? '' : name;
	} catch { return ''; }
}

/** 始めに調べる git。時間切れなら投げる。失敗は、呼ぶ側が見る */
export async function ask(c: Context, args: string[]): Promise<GitResult> {
	const r = await inRepo(c, args);
	if (r.timedOut != null) { throw timeoutFail(args[0], r, ChangeKept); }
	return r;
}

/** ブランチと上流を調べて、c.remote と c.merge に入れる。戻り値は、ブランチの名前。ロックを取ってから呼ぶ */
export async function findUpstream(c: Context): Promise<string> {
	let branch = headBranch(c);
	if (branch === '') {
		const r = await ask(c, ['symbolic-ref', '--short', '-q', 'HEAD']);
		if (r.code !== 0 || r.out === '') { throw new Fail(ExitBadArgs, 'ブランチの先頭を指していません (detached HEAD)。'); }
		branch = r.out;
	}
	// remote と merge を 1 回で取る (git の起動は、遅い PC で 1 回 1.7 秒かかる)。
	// 名前は正規表現に入れず、取った後に比べる。-z は「キー 改行 値」を NUL で区切る。値の無いキーには改行が無い
	const found = await ask(c, ['config', '-z', '--get-regexp', '^branch\\..*\\.(remote|merge)$']);
	const upstream = new Map<string, string>();
	// 同じキーが複数あれば、最後の値を使う (--get と同じ)
	for (const item of found.code === 0 ? (found.raw ?? '').split('\0') : []) {
		const at = item.indexOf('\n');
		if (item !== '') { upstream.set(at < 0 ? item : item.slice(0, at), at < 0 ? '' : item.slice(at + 1).trim()); }
	}
	c.remote = upstream.get('branch.' + branch + '.remote') ?? '';
	c.merge = upstream.get('branch.' + branch + '.merge') ?? '';
	if (c.remote === '' || c.merge === '') { throw new Fail(ExitBadArgs, 'ブランチに上流がありません。'); }
	return branch;
}
