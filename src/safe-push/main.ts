/*
	safe-push: 複数のセッション ・ PC ・ クラウドから書き換えられるリポジトリを、
	commit → pull --rebase → push の一続きで、壊さずに GitHub と同期する。計画は i261018-01。

		safe-push "<リポジトリ>" --all               変更をすべて載せる
		safe-push "<リポジトリ>" <パス> [<パス> …]    名指しのパスだけ載せる
		safe-push "<リポジトリ>" --recover            途中で止まった取り込みの、戻す対象を表示する (何も変えない)
		safe-push "<リポジトリ>" --recover=<合言葉>    表示に出た合言葉を渡すと、控えてから、取り込む前へ戻す

	終了コード（2 は使わない。Stop フックが 2 を「続ける」と読むため）
		0 同期した ・ 載せるものも取り込むものも無かった ・ ロックが取れず飛ばした（出力で区別する）
		1 そのほかの失敗（commit の失敗 ・ git が時間切れ ・ 取り込みの失敗 ・ 一続き全体の上限）
		3 人の対応が要る（取り込みでぶつかった ・ rebase や取り込みの途中の状態が残っている）
		4 push に失敗した（やり直さない。commit は手元に残り、次の回が送る）
		5 引数や置き場の誤り

	使わない操作: reset --hard ・ stash ・ checkout -- 。git の設定は書き換えない（読むだけ）。
	土台は git.ts、半端な取り込みの見分けは half.ts、戻す処理は recover.ts に置く。
	出力は、--recover のほかは 1 行。件数とファイル名だけで、中身もホスト名も出さない。
*/

import fs from 'node:fs';
import path from 'node:path';
import {
	acquire, alive, ask, CallMs, CommitKept, ChangeKept, ExitBadArgs, ExitConflict, ExitFailed, ExitOk, ExitPushFailed, Fail,
	findUpstream, git, inRepo, jst, LockAttempts, LockIntervalMs, RunMs, samePath, sleep, StaleMarginMs, StaleMs, timeoutFail, upstreamOf,
} from './git.ts';
import type { Context, GitResult, Stopped } from './git.ts';
import {
	ClockSlackMs, dropMark, halfText, hasMark, IndexLock, judge, LockLeft, manual, NamesShown, readMark, rebaseDir, removeTrace,
	stopIfHalf, stopIfRebasing, traceFile, untouchedByTrace, writeMark,
} from './half.ts';
import type { Half, TraceEvent } from './half.ts';
import type { Guard } from './recover.ts';

// ---- 出力 ----

function emit(code: number, mark: string, text: string, toOut: boolean = code === ExitOk): void {
	const line = mark + jst(Date.now()) + ' ' + text;
	const stream = toOut ? process.stdout : process.stderr;
	stream.write(line + '\n', () => process.exit(code));
}

function usage(): void {
	console.log('複数の場所から書き換えられるリポジトリを、commit → pull --rebase → push の一続きで、壊さずに GitHub と同期します。');
	console.log('');
	console.log('  safe-push "<リポジトリ>" --all               変更をすべて載せる');
	console.log('  safe-push "<リポジトリ>" <パス> [<パス> …]    名指しのパスだけ載せる');
	console.log('  safe-push "<リポジトリ>" --recover            途中で止まった取り込みの、戻す対象を表示する (何も変えない)');
	console.log('  safe-push "<リポジトリ>" --recover=<合言葉>    表示に出た合言葉を渡すと、控えてから、取り込む前へ戻す');
	console.log('');
	console.log('  -h, --help   この使い方を出す');
	console.log('');
	console.log('終了コード: 0 同期した ・ 飛ばした ／ 1 そのほかの失敗 ／ 3 人の対応が要る (取り込みでぶつかった ・ 途中の状態が残っている) ／ 4 push に失敗 ／ 5 引数や置き場の誤り');
	console.log('2 は使いません (Stop フックが「続ける」と読むため)。');
}

// ---- 引数 ----

/** recover は、null ならふつうの同期、空なら表示だけ、ほかは合言葉 */
type Args = { repo: string; all: boolean; paths: string[]; help: boolean; recover: string | null };

function parseArgs(argv: string[]): Args | string {
	const positional: string[] = [];
	let all = false;
	let help = false;
	let rest = false;
	let recover: string | null = null;
	for (const token of argv) {
		if (rest) { positional.push(token); continue; }
		if (token === '--') { rest = true; continue; }
		if (token === '-h' || token === '--help') { help = true; continue; }
		if (token === '--all') { all = true; continue; }
		if (token === '--recover') { recover = ''; continue; }
		if (token.startsWith('--recover=')) {
			recover = token.slice('--recover='.length);
			if (!/^[0-9a-f]{8}$/.test(recover)) { return '合言葉の形が違います。まず safe-push "<リポジトリ>" --recover で表示してください。'; }
			continue;
		}
		if (token.startsWith('-')) { return '知らないオプションです: ' + token; }
		positional.push(token);
	}
	if (help) { return { repo: '', all, paths: [], help: true, recover: null }; }
	if (positional.length === 0) { return 'リポジトリを最初の引数に渡してください。'; }
	const paths = positional.slice(1);
	if (recover != null) {
		if (all || paths.length > 0) { return '--recover は、リポジトリだけと一緒に渡してください。'; }
		return { repo: positional[0], all, paths, help: false, recover };
	}
	if (all && paths.length > 0) { return '--all とパスは、どちらか一方だけを渡してください。'; }
	if (!all && paths.length === 0) { return '載せる対象がありません。--all か、パスを渡してください。'; }
	return { repo: positional[0], all, paths, help: false, recover: null };
}

// ---- 本体 ----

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

/** この回の取り込みが失敗した後に見る。戻り値は、失敗の文に足すものと、人に渡すか */
async function afterFailedPull(c: Context): Promise<{ text: string; half: boolean }> {
	// 途中のフォルダがあれば、次の回はそちらで止まる。記録で半端でないと言えるときだけ、印を消す
	if (rebaseDir(c) != null) {
		const mark = readMark(c);
		if (mark != null && untouchedByTrace(c, mark)) { dropMark(c); }
		return { text: '', half: false };
	}
	try {
		const half = await judge(c, cleanDeadline(c));
		return half == null ? { text: '', half: false } : { text: '。' + halfText(half), half: true };
	} catch {
		return { text: '。作業フォルダが半端でないかは、確かめられませんでした。次の回が、始めに確かめます', half: false };
	}
}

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
 * この回の取り込みが始めた rebase か。途中で別のセッションが始めたものを取り消さない。
 * orig-head が同じだけでは、同じ HEAD から始めた別の rebase と見分けられない。自分の rebase の始まりより後に書かれたことも見る
 */
function ownRebase(c: Context, dir: string): boolean {
	const started = rebaseStarted(c);
	if (started == null || c.head === '') { return false; }
	const orig = path.join(dir, 'orig-head');
	try { return fs.readFileSync(orig, 'utf8').trim() === c.head && fs.statSync(orig).mtimeMs >= started - ClockSlackMs; } catch { return false; }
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
	const more = stray.length > NamesShown ? ' ほか ' + (stray.length - NamesShown) + ' 件' : '';
	return stray.length > 0 ? '。取り込みの途中で出来たファイルが残っています: ' + stray.slice(0, NamesShown).join(' ・ ') + more : '';
}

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
		// 印を置けなければ、取り込まない
		writeMark(c);
		// rebase.backend は、記録に書かせるだけで、変えない
		const r = await inRepo(c, ['pull', '--rebase'], c.deadline, { GIT_TRACE2_EVENT: traceFile(c), GIT_TRACE2_CONFIG_PARAMS: 'rebase.backend' });
		if (r.timedOut != null) { throw timeoutFail('pull', r); }
		if (r.code === 0) { dropMark(c); return true; }
		const dir = rebaseDir(c);
		if (dir != null) { throw await conflictOut(c, dir); }
		return false;
	};
	if (await once()) { return; }

	const shallow = await inRepo(c, ['rev-parse', '--is-shallow-repository']);
	if (shallow.timedOut != null) { throw timeoutFail('rev-parse', shallow); }
	if (shallow.out !== 'true') { throw pullFailure; }
	// やり直すと、印と記録が 2 回目のものに替わる。1 回目が半端で終わっていれば、やり直さない (文は、失敗の後の判定が書く)
	let half: Half | null;
	try { half = await judge(c, c.deadline); } catch { throw pullFailure; }
	if (half != null) { throw pullFailure; }
	await must(c, ['fetch', '--unshallow'], pullFailure);
	if (!await once()) { throw pullFailure; }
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
 * ブランチと上流を調べ、前の取り込みの残りを見てから、名指しのパスを確かめる。ロックを取ってから呼ぶ。
 * 別の回が取り込んでいる間は、HEAD がブランチから外れ、ファイルも一時的に無いことがあるため
 */
async function locate(c: Context): Promise<void> {
	await findUpstream(c);
	// 名指しのパスより先に見る。半端な状態では、あるはずのファイルが無いことがある
	await stopIfHalf(c);
	for (const p of c.paths) {
		if (fs.existsSync(path.resolve(c.top, p))) { continue; }
		const known = await ask(c, ['ls-files', '--error-unmatch', '--', p]);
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

	// 1 行目が最上位、2 行目が .git の場所。作業フォルダでなければ、1 行も出さずに失敗する
	const place = await git(repo, ['rev-parse', '--show-toplevel', '--absolute-git-dir']);
	if (place.timedOut != null) { slow('rev-parse'); return; }
	const [top, gitDir] = place.out.split('\n');
	if (top === '') { bad('git の作業フォルダではありません。'); return; }
	if (!samePath(top, repo)) { bad('リポジトリの最上位のフォルダを渡してください。'); return; }
	for (const p of parsed.paths) {
		const rel = path.relative(top, path.resolve(top, p));
		if (rel.startsWith('..') || path.isAbsolute(rel)) { bad('リポジトリの外のパスです: ' + p); return; }
	}
	if (place.code !== 0 || gitDir == null) { bad('.git の場所を調べられませんでした。'); return; }

	// ---- ロック ----
	const locked = await acquire(path.join(gitDir, 'safe-push.lock'));
	if (locked == null) {
		// 飛ばして 0 にすると、戻ったと読まれる
		if (parsed.recover != null) { emit(ExitFailed, '❌', '別の同期が動いています。何も変えていません。終わってから、もう一度流してください'); return; }
		const waited = Math.round(((LockAttempts - 1) * LockIntervalMs) / 1000);
		emit(ExitOk, '⬜', '別の同期が動いているため、飛ばしました (約 ' + waited + ' 秒待ちました)');
		return;
	}
	// 戻す git が書いている間は、終わりを待ってからロックを放す
	const guard: Guard = { busy: false, asked: false };
	const onSignal = (): void => {
		if (guard.busy) { guard.asked = true; return; }
		locked.release();
		process.exit(ExitFailed);
	};
	process.on('SIGINT', onSignal);
	process.on('SIGTERM', onSignal);

	const context: Context = {
		top, gitDir, remote: '', merge: '', all: parsed.all, paths: parsed.paths, head: '', pullMs: 0,
		deadline: locked.startedMs + RunMs, cleanUntil: locked.startedMs + StaleMs - StaleMarginMs,
	};
	let code = ExitOk;
	let mark = '✅';
	let text = '';
	let toOut: boolean | undefined;
	try {
		// ブランチより先に見る。載せ直しの途中の残りは、HEAD がブランチを指していない
		stopIfRebasing(context);
		if (parsed.recover != null) {
			// ふつうの同期の起動を重くしないように、使うときだけ読む
			const { recover } = await import('./recover.ts');
			const r = await recover(context, parsed.recover, guard);
			({ code, mark, toOut } = r);
			text = r.text + (locked.notice !== '' ? '\n' + locked.notice : '');
		}
		else {
			await locate(context);
			const done = await sync(context);
			text = (locked.notice !== '' ? locked.notice + '。' : '') + done;
			if (locked.notice !== '') { mark = '⚠️'; }
		}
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
		// この回の取り込みが失敗した。止められたか分からない git は、後から作業フォルダを変えうるので、印を残して次の回に任せる
		if (context.pullMs > 0 && hasMark(context) && !(e instanceof Fail && e.cut?.stopped.ended === false)) {
			const after = await afterFailedPull(context);
			// 半端と分かれば、「かもしれない」の文は要らない
			if (after.half) { code = ExitConflict; text = (e instanceof Error ? e.message : '') + after.text; }
			else { text += after.text; }
		}
	}
	finally {
		// 印が残る間は、次の回が見るので、記録も残す
		if (parsed.recover == null && !hasMark(context)) { removeTrace(context); }
		// どの終わり方でも、自分のロックを放す
		locked.release();
	}
	emit(code, mark, text, toOut);
}

main().catch((e) => {
	emit(ExitFailed, '❌', '予期しない失敗: ' + (e instanceof Error ? e.message : String(e)));
});
