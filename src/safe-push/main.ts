/*
	safe-push: 複数のセッション ・ PC ・ クラウドから書き換えられるリポジトリを、
	commit → pull --rebase → push の一続きで、壊さずに GitHub と同期する。計画は i261018-01。

		safe-push "<リポジトリ>" --all               変更をすべて載せる
		safe-push "<リポジトリ>" <パス> [<パス> …]    名指しのパスだけ載せる

	終了コード（2 は使わない。Stop フックが 2 を「続ける」と読むため）
		0 同期した ・ 載せるものも取り込むものも無かった ・ ロックが取れず飛ばした（出力で区別する）
		1 そのほかの失敗（commit の失敗 ・ git が時間切れ ・ 取り込みの失敗 ・ 一続き全体の上限）
		3 人の対応が要る（取り込みでぶつかった ・ rebase や取り込みの途中の状態が残っている）
		4 push に失敗した（やり直さない。commit は手元に残り、次の回が送る）
		5 引数や置き場の誤り

	使わない操作: reset --hard ・ stash ・ checkout -- 。git の設定は書き換えない（読むだけ）。
	出力は 1 行。件数とファイル名だけで、中身もホスト名も出さない。
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ExitOk = 0;
const ExitFailed = 1;
const ExitConflict = 3;
const ExitPushFailed = 4;
const ExitBadArgs = 5;

/**
 * 値は計画 i261018-01 の決める点 45 ・ 50 ・ 54。
 * テストだけが環境変数で縮める（本番は環境変数を読まないのと同じ既定）。
 */
function numberFrom(name: string, fallback: number): number {
	const n = Number(process.env[name]);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}
/** ロックを取る回数。3 秒おきに 4 回（初回を含む）。約 9 秒 */
const LockAttempts = 4;
const LockIntervalMs = numberFrom('SAFE_PUSH_TEST_LOCK_INTERVAL_MS', 3000);
/** git の 1 回の打ち切り */
const CallMs = numberFrom('SAFE_PUSH_TEST_CALL_MS', 60 * 1000);
/** 一続き全体の上限（ロックを取ってから） */
const RunMs = numberFrom('SAFE_PUSH_TEST_RUN_MS', 3 * 60 * 1000);
/** ロックを古いとみなす長さ。持ち主は、片付けも含めてこれより前に終わるので、古ければ持ち主は居ない */
const StaleMs = numberFrom('SAFE_PUSH_TEST_LOCK_STALE_MS', 5 * 60 * 1000);
/** 止める命令 (taskkill) と、止めた git の終わりを待つ長さ */
const KillMs = numberFrom('SAFE_PUSH_TEST_KILL_MS', 15 * 1000);
/** 片付けは、ロックが古いとみなされるより、これだけ前に終える */
const StaleMarginMs = 30 * 1000;

class Fail extends Error {
	code: number;
	/** 上限で git を止めた失敗のとき、止めた git。後始末で使う */
	cut: { sub: string; stopped: Stopped } | null = null;
	constructor(code: number, message: string) {
		super(message);
		this.code = code;
	}
}

// ---- 時刻（JST） ----

function jst(ms: number, full: boolean = false): string {
	const parts = new Intl.DateTimeFormat('ja-JP', {
		timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
	}).formatToParts(new Date(ms));
	const v = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
	const monthDay = v('month') + '/' + v('day');
	const hourMinute = v('hour') + ':' + v('minute');
	return full ? v('year') + '/' + monthDay + ' ' + hourMinute + ':' + v('second') : monthDay + ' ' + hourMinute;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- 出力 ----

function emit(code: number, mark: string, text: string): void {
	const line = mark + jst(Date.now()) + ' ' + text;
	const stream = code === ExitOk ? process.stdout : process.stderr;
	stream.write(line + '\n', () => process.exit(code));
}

function usage(): void {
	console.log('複数の場所から書き換えられるリポジトリを、commit → pull --rebase → push の一続きで、壊さずに GitHub と同期します。');
	console.log('');
	console.log('  safe-push "<リポジトリ>" --all               変更をすべて載せる');
	console.log('  safe-push "<リポジトリ>" <パス> [<パス> …]    名指しのパスだけ載せる');
	console.log('');
	console.log('  -h, --help   この使い方を出す');
	console.log('');
	console.log('終了コード: 0 同期した ・ 飛ばした ／ 1 そのほかの失敗 ／ 3 人の対応が要る (取り込みでぶつかった ・ 途中の状態が残っている) ／ 4 push に失敗 ／ 5 引数や置き場の誤り');
	console.log('2 は使いません (Stop フックが「続ける」と読むため)。');
}

// ---- 引数 ----

type Args = { repo: string; all: boolean; paths: string[]; help: boolean };

function parseArgs(argv: string[]): Args | string {
	const positional: string[] = [];
	let all = false;
	let help = false;
	let rest = false;
	for (const token of argv) {
		if (rest) { positional.push(token); continue; }
		if (token === '--') { rest = true; continue; }
		if (token === '-h' || token === '--help') { help = true; continue; }
		if (token === '--all') { all = true; continue; }
		if (token.startsWith('-')) { return '知らないオプションです: ' + token; }
		positional.push(token);
	}
	if (help) { return { repo: '', all, paths: [], help: true }; }
	if (positional.length === 0) { return 'リポジトリを最初の引数に渡してください。'; }
	const paths = positional.slice(1);
	if (all && paths.length > 0) { return '--all とパスは、どちらか一方だけを渡してください。'; }
	if (!all && paths.length === 0) { return '載せる対象がありません。--all か、パスを渡してください。'; }
	return { repo: positional[0], all, paths, help: false };
}

// ---- git ----

/** 上限で止めた git。起動しなかったときは作らない */
type Stopped = {
	startedMs: number;
	/** 終わったことを確かめられたか */
	ended: boolean;
	/** 起動する直前に index.lock があったか */
	lockBefore: boolean;
	/** 止める命令が挙げた番号。消せなかった理由に、まだ生きている数を書く */
	pids: number[];
};
type GitResult = { code: number; out: string; err: string; timedOut?: 'call' | 'run'; stopped?: Stopped };

/** 止めた結果。gone は、子も含めて残っていないと言えるか。pids は、止める命令が挙げた番号 */
type Killed = { gone: boolean; pids: number[] };

/**
 * taskkill の終わり方と出力から、全部が消えたかを見る。長くても KillMs まで待つ。
 *   ・128 は、直前に自分で終わっていた (git は子の終わりを待つので、子も残らない)
 *   ・0 は、止める要求が通っただけで、消え終わったとは限らない。挙げた番号が 1 つも生きていなくなるまで待つ
 *   ・ほかの値は、止める間に子が自分で終わったときにも返る (12/30 に実測で 255)。0 と同じく、番号で見る
 * 番号が読めないときは、終了コードだけで決める。番号が使い回されていれば、残っていると見る側に倒れる
 */
async function allGone(code: number | null, text: string): Promise<Killed> {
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
function killTree(pid: number | undefined): Promise<Killed> {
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
function git(cwd: string, args: string[], deadline: number | null = null, gitDir: string = '', extraEnv: NodeJS.ProcessEnv = {}): Promise<GitResult> {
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
		child.on('close', (code) => { if (!cutting) { finish({ code: code ?? -1, out: out.trim(), err: err.trim() }); } });
	});
}

// ---- ロック ----

type LockBody = { host: string; pid: number; startedMs: number; started: string };

function hostName(): string {
	return process.env.SAFE_PUSH_TEST_HOSTNAME || os.hostname();
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		// EPERM は、あるが権限が無い（生きている）
		return (e as NodeJS.ErrnoException).code === 'EPERM';
	}
}

function readLock(lock: string): string | null {
	try { return fs.readFileSync(lock, 'utf8'); } catch { return null; }
}

function parseLock(raw: string): LockBody | null {
	try {
		const o = JSON.parse(raw) as Partial<LockBody>;
		if (typeof o.host === 'string' && typeof o.pid === 'number' && typeof o.startedMs === 'number') {
			return { host: o.host, pid: o.pid, startedMs: o.startedMs, started: String(o.started ?? '') };
		}
	} catch { /* 作っている途中や壊れた中身 */ }
	return null;
}

/** 「無いときだけ作る」。作れたら true */
function tryCreate(lock: string, body: LockBody): boolean {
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
function staleNotice(lock: string, raw: string): string | null {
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

type Locked = { release: () => void; notice: string; startedMs: number };

/** 3 秒おきに 4 回（約 9 秒）取り直す。取れなければ null（飛ばす） */
async function acquire(lock: string): Promise<Locked | null> {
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

// ---- 本体 ----

function samePath(a: string, b: string): boolean {
	const x = fs.realpathSync.native(a);
	const y = fs.realpathSync.native(b);
	return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

async function must(c: Context, args: string[], failure: Fail, kept: string = CommitKept): Promise<GitResult> {
	const r = await inRepo(c, args);
	if (r.timedOut != null) { throw timeoutFail(args[0], r, kept); }
	if (r.code !== 0) {
		// 残った index.lock があると、add も commit も失敗し続ける。気づけるように、消し方を添える
		if ((args[0] === 'add' || args[0] === 'commit') && fs.existsSync(path.join(c.gitDir, IndexLock))) { throw new Fail(failure.code, failure.message + LockLeft); }
		throw failure;
	}
	return r;
}

const CommitKept = 'commit は手元に残してあります';
const ChangeKept = '変更は手元に残してあります';

function timeoutFail(sub: string, r: GitResult, kept: string = CommitKept): Fail {
	const fail = new Fail(ExitFailed, (r.timedOut === 'run' ? '一続きの上限を超えたため、止めました' : 'git が時間切れになりました') + ' (git ' + sub + ')。' + kept);
	if (r.stopped != null) { fail.cut = { sub, stopped: r.stopped }; }
	return fail;
}

type Context = {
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
function inRepo(c: Context, args: string[], deadline: number = c.deadline, extraEnv: NodeJS.ProcessEnv = {}): Promise<GitResult> {
	return git(c.top, args, deadline, c.gitDir, extraEnv);
}

// ---- 途中の状態 ----

const IndexLock = 'index.lock';
const LockLeft = '。.git/index.lock が残っています。ほかの git のものかもしれないので、消していません。'
	+ 'ほかの git が動いていないことと、git status に覚えの無い削除や書きかけが無いことを確かめてから、消してください';

function rebaseDir(c: Context): string | null {
	return ['rebase-merge', 'rebase-apply'].map((n) => path.join(c.gitDir, n)).find((p) => fs.existsSync(p)) ?? null;
}

/** 取り込みの git の動きの記録 (GIT_TRACE2_EVENT)。ロックを持つ間だけ使い、放す前に消す */
function traceFile(c: Context): string {
	return path.join(c.gitDir, 'safe-push-trace.txt');
}
function removeTrace(c: Context): void {
	try { fs.rmSync(traceFile(c), { force: true }); } catch { /* 消せなければ、次の回が消す */ }
}

type TraceEvent = { event?: string; sid?: string; time?: string; argv?: string[]; msg?: string };
/** この回の pull が起動した rebase の始まり (ミリ秒)。起動していない ・ 断られた ・ 記録が読めないときは null */
function rebaseStarted(c: Context): number | null {
	let raw = '';
	try { raw = fs.readFileSync(traceFile(c), 'utf8'); } catch { return null; }
	const events: TraceEvent[] = [];
	for (const line of raw.split('\n')) {
		// 止めた git の最後の行は、途中で切れていることがある
		try { events.push(JSON.parse(line) as TraceEvent); } catch { /* 読めない行は使わない */ }
	}
	const start = (name: string, parent: string): TraceEvent | undefined => events.find((e) => e.event === 'start' && e.argv?.[1] === name
		&& (e.sid ?? '').startsWith(parent) && (parent === '' || !(e.sid ?? '').slice(parent.length).includes('/')));
	const pullSid = start('pull', '')?.sid;
	if (pullSid == null) { return null; }
	const rebase = start('rebase', pullSid + '/');
	const ms = Date.parse(rebase?.time ?? '');
	// 前の回の記録を消せずに残っていれば、時刻が古い
	if (rebase == null || !Number.isFinite(ms) || ms < c.pullMs) { return null; }
	// すでに別の rebase があって、断られた
	if (events.some((e) => e.event === 'error' && e.sid === rebase.sid && /already a rebase-(merge|apply) directory/.test(e.msg ?? ''))) { return null; }
	return ms;
}

/**
 * ファイルの時刻と現在時刻のずれの余裕。Linux では、ファイルの時刻が現在時刻より数ミリ秒前の値で付くことがあり、
 * 自分の rebase が、始まりより前に書かれたように見えうる。余裕の間に先に始まった別の rebase は、断られた記録で除ける
 */
const ClockSlackMs = 100;

/**
 * この回の取り込みが始めた rebase か。途中で別のセッションが始めたものを取り消さない。
 * orig-head が同じだけでは、同じ HEAD から始めた別の rebase と見分けられない。自分の rebase の始まりより後に書かれたことも見る
 */
function ownRebase(c: Context, dir: string): boolean {
	const started = rebaseStarted(c);
	if (started == null || c.head === '') { return false; }
	const orig = path.join(dir, 'orig-head');
	try { return fs.readFileSync(orig, 'utf8').trim() === c.head && fs.statSync(orig).mtimeMs >= started - ClockSlackMs; } catch { return false; }
}

/** 人が片付ける手順。控えずに取り消すと、書いた変更が消え、reflog にも残らない */
function manual(c: Context): string {
	const lock = fs.existsSync(path.join(c.gitDir, IndexLock));
	return '別のセッションや人が衝突を解決している途中なら、終わるのを待ってください。そうでなければ、ほかの git が動いていないことを確かめ、書いたファイルをリポジトリの外へ控えてから、'
		+ (lock ? '.git/index.lock を消してすぐ ' : '') + 'git rebase --abort を手で流してください (控えないと、書いた変更が消えます)';
}

/** 始めと、取り込む直前に見る。残っていれば、add も commit も取り消しもせずに止まる */
function stopIfRebasing(c: Context): void {
	if (rebaseDir(c) != null) { throw new Fail(ExitConflict, 'rebase の途中の状態が残っているため、何もせずに止めました。' + manual(c)); }
}

/**
 * 止めた git が残した index.lock なら消す。戻り値は、残っていなければ空、残したならその理由。
 * 別の git のものを消すと、相手の commit と index が壊れうる。次のどれかが欠ければ消さない:
 *   ・起動する直前には無かった ・ 起動より後に書かれた ・ 0 バイト ・ 止めた後、しばらく置いても変わらない
 */
async function removeOwnLock(c: Context, stopped: Stopped): Promise<string> {
	const lock = path.join(c.gitDir, IndexLock);
	const stat = (): fs.Stats | null => { try { return fs.statSync(lock); } catch { return null; } };
	const first = stat();
	if (first == null) { return ''; }
	if (!stopped.ended) { return 'git が止まったか分からない'; }
	if (stopped.lockBefore) { return '起動の前からあった'; }
	if (first.mtimeMs < stopped.startedMs) { return '起動より前に書かれている'; }
	if (first.size !== 0) { return '中身がある'; }
	await sleep(2000);
	let failed = '';
	// ほかのプロセスがファイルを開いている間は、消せないことがある。やり直すたびに、別のものに替わっていないかを見る
	for (let i = 0; i < UnlinkTries; i++) {
		if (i > 0) {
			// 片付けの期限 (ロックが古いとみなされる前) を超えてまで、やり直さない
			if (Date.now() + UnlinkWaitMs >= c.cleanUntil) { break; }
			await sleep(UnlinkWaitMs);
		}
		const now = stat();
		if (now == null) { return ''; }
		if (now.size !== 0 || now.mtimeMs !== first.mtimeMs || now.ino !== first.ino) { return '止めた後に変わった'; }
		try { fs.unlinkSync(lock); return ''; } catch (e) { failed = (e as NodeJS.ErrnoException).code ?? '不明'; }
	}
	return '消せない: ' + failed + ' ・ 止めた git の残り ' + stopped.pids.filter(alive).length + ' 本';
}
/** index.lock を消すのを試す回数と、間 */
const UnlinkTries = 10;
const UnlinkWaitMs = 500;

/** 片付けの git の期限。1 回の上限と、ロックが古いとみなされる前の、短いほう */
function cleanDeadline(c: Context): number {
	return Math.min(Date.now() + CallMs, c.cleanUntil);
}

/** この回の rebase を取り消す。戻り値は、途中の状態が残っていないか */
async function abortRebase(c: Context): Promise<boolean> {
	const r = await inRepo(c, ['rebase', '--abort'], cleanDeadline(c));
	if (r.stopped != null) { await removeOwnLock(c, r.stopped); }
	// 終わりぎわに打ち切ったときは、取り消せていても失敗に見えるので、途中の状態が残っているかで決める
	return rebaseDir(c) == null && (r.stopped == null || !fs.existsSync(path.join(c.gitDir, IndexLock)));
}

/** 取り込みを取り消した後に、取り込み側のファイルが、追跡されないまま残っていないか */
async function strayFiles(c: Context): Promise<string> {
	const unknown = '。取り込みの途中で出来たファイルが残っていないかは、確かめられませんでした (git status で確かめてください)';
	const others = await inRepo(c, ['ls-files', '--others', '--exclude-standard', '-z'], cleanDeadline(c));
	if (others.timedOut != null || others.code !== 0) { return unknown; }
	if (others.out === '') { return ''; }
	const theirs = await inRepo(c, ['ls-tree', '-r', '--name-only', '-z', upstreamOf(c)], cleanDeadline(c));
	if (theirs.timedOut != null || theirs.code !== 0) { return unknown; }
	const names = new Set(theirs.out.split('\0'));
	const stray = others.out.split('\0').filter((n) => n !== '' && names.has(n));
	const more = stray.length > StrayShown ? ' ほか ' + (stray.length - StrayShown) + ' 件' : '';
	return stray.length > 0 ? '。取り込みの途中で出来たファイルが残っています: ' + stray.slice(0, StrayShown).join(' ・ ') + more : '';
}
/** 残ったファイルの名前を出す数の限り */
const StrayShown = 10;

/**
 * 上限で git を止めた後の片付け (決定 361-A)。この回が残したものだけを片付ける。
 * 前の回やほかのプロセスのものか、見分けられないものは、消さずに知らせる。戻り値は、失敗の文に足すもの
 */
async function cleanUp(c: Context, cut: { sub: string; stopped: Stopped }): Promise<{ text: string; needsHuman: boolean }> {
	const { sub, stopped } = cut;
	const locked = (): boolean => fs.existsSync(path.join(c.gitDir, IndexLock));
	const dir = rebaseDir(c);
	if (!stopped.ended) {
		// 取り込みが動き続けていれば、この後で rebase の途中や半端な作業フォルダが残りうる
		const later = sub === 'pull' ? '。git の終わりを待ってから、git status で途中の状態が無いかを確かめてください' : '';
		return { text: '。git を止められなかった可能性があります。片付けはしていません' + (dir != null ? '。' + manual(c) : later), needsHuman: dir != null || sub === 'pull' };
	}
	if (sub === 'pull' && dir != null) {
		if (!ownRebase(c, dir)) { return { text: '。この回のものと確かめられない rebase の途中の状態が残っています。' + manual(c), needsHuman: true }; }
		const why = await removeOwnLock(c, stopped);
		if (why !== '' || !await abortRebase(c)) { return { text: '。途中の状態を片付けられませんでした (' + (why !== '' ? 'index.lock: ' + why : 'rebase を取り消せない') + ')。' + manual(c), needsHuman: true }; }
		return { text: '。途中の状態は片付けました' + await strayFiles(c), needsHuman: false };
	}
	if (sub === 'pull') {
		// 手元に送るものが無い取り込みは、rebase でなく早送りになる。途中で止めると、作業フォルダが半端に書き換わったまま残る。
		// index.lock だけを消すと、次の回が、半端なファイルを手元の変更として送ってしまう。消さずに、人に渡す
		if (!locked()) {
			const s = await inRepo(c, ['status', '--porcelain', '--untracked-files=no'], cleanDeadline(c));
			// 調べられなかったときは、半端でないとみなさない
			if (s.timedOut == null && s.code === 0 && s.out === '') { return { text: '', needsHuman: false }; }
		}
		return { text: '。取り込みの途中で止まり、作業フォルダが半端に書き換わっているかもしれません' + (locked() ? ' (.git/index.lock も残っています。消す前に、git status で消えたファイルや書きかけが無いかを確かめてください)' : ' (git status で確かめてください)'), needsHuman: true };
	}
	if ((sub === 'add' || sub === 'commit') && locked()) {
		const why = await removeOwnLock(c, stopped);
		return why === ''
			? { text: '。残った index.lock は片付けました', needsHuman: false }
			: { text: LockLeft + ' (' + why + ')', needsHuman: false };
	}
	return { text: '', needsHuman: false };
}

/** ぶつかったら、ファイル名を控えて rebase を取り消し、止める。取り消せたら、手元の commit は戻る */
async function conflictOut(c: Context, dir: string): Promise<Fail> {
	if (!ownRebase(c, dir)) { return new Fail(ExitConflict, 'この回のものと確かめられない rebase の途中の状態があり、取り込めませんでした。' + manual(c)); }
	const r = await inRepo(c, ['diff', '--name-only', '--diff-filter=U']);
	const files = r.out.split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
	// 途中のまま残ると、次の回も止まる。取り消せなかったら、黙って終わらない
	const tail = await abortRebase(c)
		? ' (手元の commit と変更は残してあります)'
		: '。rebase を取り消せませんでした。途中の状態が残っています。' + manual(c);
	return new Fail(ExitConflict, '取り込みでぶつかりました: ' + (files.length > 0 ? files.join(' ・ ') : '(ファイル名は取れませんでした)') + tail);
}

/** 取り込む。浅い clone で失敗したら、unshallow して、この回の中で 1 回だけやり直す */
async function pull(c: Context): Promise<void> {
	const pullFailure = new Fail(ExitFailed, '取り込みに失敗しました (commit は手元に残してあります)');
	// 始めに見てからここまでの間に、別のセッションが rebase を始めていれば、触らない
	stopIfRebasing(c);
	const once = async (): Promise<boolean> => {
		removeTrace(c);
		c.pullMs = Date.now();
		const r = await inRepo(c, ['pull', '--rebase'], c.deadline, { GIT_TRACE2_EVENT: traceFile(c) });
		if (r.timedOut != null) { throw timeoutFail('pull', r); }
		if (r.code === 0) { return true; }
		const dir = rebaseDir(c);
		if (dir != null) { throw await conflictOut(c, dir); }
		return false;
	};
	if (await once()) { return; }

	const shallow = await inRepo(c, ['rev-parse', '--is-shallow-repository']);
	if (shallow.timedOut != null) { throw timeoutFail('rev-parse', shallow); }
	if (shallow.out !== 'true') { throw pullFailure; }
	await must(c, ['fetch', '--unshallow'], pullFailure);
	if (!await once()) { throw pullFailure; }
}

function upstreamOf(c: Context): string {
	return c.remote + '/' + c.merge.replace(/^refs\/heads\//, '');
}

/** 上流の控え (refs/remotes/…) の commit。無ければ 'missing'、時間切れなどで分からなければ 'unknown' */
async function tracked(c: Context, upstream: string): Promise<string> {
	const r = await inRepo(c, ['rev-parse', '--verify', '--quiet', upstream]);
	if (r.timedOut == null && r.code === 0 && r.out !== '') { return r.out; }
	return r.timedOut == null && r.code === 1 ? 'missing' : 'unknown';
}

/** commit の数を数える。時間切れ ・ 失敗 ・ 数字でない出力は、0 件とみなさず null */
function countOf(r: GitResult): number | null {
	return r.timedOut == null && r.code === 0 && /^\d+$/.test(r.out) ? Number(r.out) : null;
}

/** 一続きの本体。ロックを持った状態で呼ぶ。成功したときの文を返す */
async function sync(c: Context): Promise<string> {
	const commitFailure = new Fail(ExitFailed, 'commit に失敗しました (変更は手元に残してあります)');

	// 載せる
	const pathspec = c.all ? [] : ['--', ...c.paths];
	await must(c, ['add', '-A', ...pathspec], commitFailure, ChangeKept);
	const staged = await inRepo(c, ['diff', '--cached', '--quiet', ...pathspec]);
	if (staged.timedOut != null) { throw timeoutFail('diff', staged, ChangeKept); }
	if (staged.code > 1 || staged.code < 0) { throw commitFailure; }
	let committed = 0;
	if (staged.code === 1) {
		const message = 'safe-push ' + jst(Date.now(), true);
		await must(c, ['commit', '-m', message, ...pathspec], commitFailure, ChangeKept);
		committed = 1;
	}

	// 取り込む。名指しで、追跡しているファイルの書きかけが残っているときは、取り込まない（決める点 43）
	const status = await must(c, ['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=no'], new Fail(ExitFailed, 'git status に失敗しました'));
	const dirty = status.out.split('\n').some((l) => l !== '' && !l.startsWith('# '));
	c.head = /^# branch\.oid ([0-9a-f]+)$/m.exec(status.out)?.[1] ?? '';
	const upstream = upstreamOf(c);
	const before = await tracked(c, upstream);
	if (!dirty) { await pull(c); }
	const after = await tracked(c, upstream);
	// 取り込んだ件数は、表示にしか使わない。分からなくても (null)、送るのは止めない
	let pulled: number | null = 0;
	if (!dirty && (before === 'unknown' || after === 'unknown')) { pulled = null; }
	else if (!dirty && before !== 'missing' && after !== 'missing' && before !== after) {
		pulled = countOf(await inRepo(c, ['rev-list', '--count', before + '..' + after]));
	}

	// 送る。拒否されても、やり直さない
	// 送るものの数が分からないときは、0 件とみなさない (送っていないのに「同期しました」と出る。i261227-02)
	let ahead: number | null = null;
	// 控えが無いとき ('missing') は、数えずに push を試す。強制はしないので、先に進んでいれば拒否される (決定 360-A)
	if (after !== 'missing') {
		const r = await inRepo(c, ['rev-list', '--count', upstream + '..HEAD']);
		if (r.timedOut != null) { throw timeoutFail('rev-list', r); }
		ahead = countOf(r);
		if (ahead == null) { throw new Fail(ExitFailed, '送るものを数えられませんでした (commit は手元に残してあります)'); }
	}
	if (ahead !== 0) {
		const r = await inRepo(c, ['push', c.remote, 'HEAD:' + c.merge]);
		if (r.timedOut != null) { throw timeoutFail('push', r); }
		if (r.code !== 0) {
			const rejected = /rejected|non-fast-forward|fetch first/.test(r.err);
			throw new Fail(ExitPushFailed, 'push に失敗しました: ' + (rejected ? '取り込み側が先に進んでいます' : '認証 ・ 回線などで送れませんでした') + ' (commit は手元に残してあります)');
		}
	}

	const parts: string[] = [];
	if (committed > 0) { parts.push('commit ' + committed); }
	if (pulled == null) { parts.push('取り込みの件数は数えられませんでした'); }
	else if (pulled > 0) { parts.push('取り込み ' + pulled); }
	if (ahead == null) { parts.push('push を試しました。送る件数は分かりません'); }
	else if (ahead > 0) { parts.push('push 済'); }
	let text = parts.length > 0 ? parts.join(' ・ ') : '変更なし';
	if (dirty) { text += '。書きかけが残っているため、取り込みは行いませんでした'; }
	return '同期しました (' + text + ')';
}

/**
 * ブランチ ・ 上流 ・ 名指しのパスを確かめる。ロックを取ってから呼ぶ。
 * 別の回が取り込んでいる間は、HEAD がブランチから外れ、ファイルも一時的に無いことがあるため
 */
async function locate(c: Context): Promise<void> {
	const ask = async (args: string[]): Promise<GitResult> => {
		const r = await inRepo(c, args);
		if (r.timedOut != null) { throw timeoutFail(args[0], r, ChangeKept); }
		return r;
	};
	const branch = await ask(['symbolic-ref', '--short', '-q', 'HEAD']);
	if (branch.code !== 0 || branch.out === '') { throw new Fail(ExitBadArgs, 'ブランチの先頭を指していません (detached HEAD)。'); }
	const remote = await ask(['config', '--get', 'branch.' + branch.out + '.remote']);
	const merge = await ask(['config', '--get', 'branch.' + branch.out + '.merge']);
	if (remote.code !== 0 || merge.code !== 0 || remote.out === '' || merge.out === '') { throw new Fail(ExitBadArgs, 'ブランチに上流がありません。'); }
	c.remote = remote.out;
	c.merge = merge.out;
	for (const p of c.paths) {
		if (fs.existsSync(path.resolve(c.top, p))) { continue; }
		const known = await ask(['ls-files', '--error-unmatch', '--', p]);
		if (known.code !== 0) { throw new Fail(ExitBadArgs, '存在せず、追跡もしていないパスです: ' + p); }
	}
}

async function main(): Promise<void> {
	const parsed = parseArgs(process.argv.slice(2));
	if (typeof parsed === 'string') {
		emit(ExitBadArgs, '❌', parsed);
		return;
	}
	if (parsed.help) {
		usage();
		process.exit(ExitOk);
	}

	// ---- 置き場の確認（ロックの前） ----
	const repo = path.resolve(parsed.repo);
	if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) {
		emit(ExitBadArgs, '❌', 'リポジトリのフォルダがありません。');
		return;
	}
	const bad = (text: string): void => emit(ExitBadArgs, '❌', text);

	const slow = (sub: string): void => emit(ExitFailed, '❌', 'git が時間切れになりました (git ' + sub + ')。まだ何もしていません');

	const topResult = await git(repo, ['rev-parse', '--show-toplevel']);
	if (topResult.timedOut != null) { slow('rev-parse'); return; }
	if (topResult.code !== 0 || topResult.out === '') { bad('git の作業フォルダではありません。'); return; }
	const top = topResult.out;
	if (!samePath(top, repo)) { bad('リポジトリの最上位のフォルダを渡してください。'); return; }
	for (const p of parsed.paths) {
		const rel = path.relative(top, path.resolve(top, p));
		if (rel.startsWith('..') || path.isAbsolute(rel)) { bad('リポジトリの外のパスです: ' + p); return; }
	}
	const gitDirResult = await git(top, ['rev-parse', '--absolute-git-dir']);
	if (gitDirResult.timedOut != null) { slow('rev-parse'); return; }
	if (gitDirResult.code !== 0 || gitDirResult.out === '') { bad('.git の場所を調べられませんでした。'); return; }
	const gitDir = gitDirResult.out;

	// ---- ロック ----
	const locked = await acquire(path.join(gitDir, 'safe-push.lock'));
	if (locked == null) {
		const waited = Math.round(((LockAttempts - 1) * LockIntervalMs) / 1000);
		emit(ExitOk, '⬜', '別の同期が動いているため、飛ばしました (約 ' + waited + ' 秒待ちました)');
		return;
	}
	const onSignal = (): void => { locked.release(); process.exit(ExitFailed); };
	process.on('SIGINT', onSignal);
	process.on('SIGTERM', onSignal);

	const context: Context = {
		top, gitDir, remote: '', merge: '', all: parsed.all, paths: parsed.paths, head: '', pullMs: 0,
		deadline: locked.startedMs + RunMs, cleanUntil: locked.startedMs + StaleMs - StaleMarginMs,
	};
	let code = ExitOk;
	let mark = '✅';
	let text = '';
	try {
		// ブランチより先に見る。載せ直しの途中の残りは、HEAD がブランチを指していない
		stopIfRebasing(context);
		await locate(context);
		const done = await sync(context);
		text = (locked.notice !== '' ? locked.notice + '。' : '') + done;
		if (locked.notice !== '') { mark = '⚠️'; }
	}
	catch (e) {
		code = e instanceof Fail ? e.code : ExitFailed;
		mark = '❌';
		text = e instanceof Fail ? e.message : '予期しない失敗: ' + (e instanceof Error ? e.message : String(e));
		if (e instanceof Fail && e.cut != null) {
			const cleaned = await cleanUp(context, e.cut);
			text += cleaned.text;
			if (cleaned.needsHuman) { code = ExitConflict; }
		}
	}
	finally {
		removeTrace(context);
		// どの終わり方でも、自分のロックを放す
		locked.release();
	}
	emit(code, mark, text);
}

main().catch((e) => {
	emit(ExitFailed, '❌', '予期しない失敗: ' + (e instanceof Error ? e.message : String(e)));
});
