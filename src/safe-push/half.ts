/*
	safe-push の、途中の状態の見分け: 残った rebase ・ 取り込みの印と記録 ・ 作業フォルダが半端か (i261227-02 の 364-A)。
	読み込んでも何も始まらない。
*/

import fs from 'node:fs';
import path from 'node:path';
import { ChangeKept, ExitConflict, ExitFailed, Fail, inRepo, timeoutFail, upstreamOf } from './git.ts';
import type { Context, GitResult } from './git.ts';

// ---- 途中の状態 ----

export const IndexLock = 'index.lock';
export const LockLeft = '。.git/index.lock が残っています。ほかの git のものかもしれないので、消していません。'
	+ 'ほかの git が動いていないことと、git status に覚えの無い削除や書きかけが無いことを確かめてから、消してください';

export function rebaseDir(c: Context): string | null {
	return ['rebase-merge', 'rebase-apply'].map((n) => path.join(c.gitDir, n)).find((p) => fs.existsSync(p)) ?? null;
}

/** 取り込みの git の動きの記録 (GIT_TRACE2_EVENT)。取り込みの印と一緒に残し、一緒に消す */
export function traceFile(c: Context): string {
	return path.join(c.gitDir, 'safe-push-trace.txt');
}
export function removeTrace(c: Context): void {
	try { fs.rmSync(traceFile(c), { force: true }); } catch { /* 消せなければ、次の回が消す */ }
}

// ---- 取り込みの印 (決定 364-A) ----

/*
	取り込みは、途中で止まると、作業フォルダが半端に書き換わったまま残ることがある。気づかずに載せると、半端な中身や、
	手元の commit を打ち消す中身を送ってしまう。取り込む前に印を置き、無事に終わったときだけ消す。
	印が残っていれば、次の回は、作業フォルダが半端かを見てから始める。ふつうの回は、git の起動を増やさない。
*/
export const MarkFile = 'safe-push-pull.json';
/** 半端なファイルの一覧。戻す (HEAD にある名前) と、除く (取り込みで出来た名前) */
export const RestoreFile = 'safe-push-restore.txt';
export const RemoveFile = 'safe-push-remove.txt';
export type Mark = { startedMs: number; head: string; upstream: string };
/** targets は、取り込もうとした先の commit。まだ取り込んでいないものだけ */
export type Half = { restore: string[]; remove: string[]; targets: string[] };

export function writeMark(c: Context): void {
	const mark: Mark = { startedMs: c.pullMs, head: c.head, upstream: upstreamOf(c) };
	const file = path.join(c.gitDir, MarkFile);
	// 書きかけの印を残さない
	fs.writeFileSync(file + '.tmp', JSON.stringify(mark));
	fs.renameSync(file + '.tmp', file);
}
export function hasMark(c: Context): boolean {
	return fs.existsSync(path.join(c.gitDir, MarkFile));
}
/** 印と記録と一覧を消す。印は最後にする (途中で止まっても、印の無い一覧だけが残ることはあっても、逆は無い) */
export function dropMark(c: Context): void {
	for (const f of [RestoreFile, RemoveFile, path.basename(traceFile(c)), MarkFile + '.tmp', MarkFile]) {
		try { fs.rmSync(path.join(c.gitDir, f), { force: true }); } catch { /* 消せなければ、次の回が見て消す */ }
	}
}
/** 読めない印は null。時刻が無いものとして扱う */
export function readMark(c: Context): Mark | null {
	try {
		const m = JSON.parse(fs.readFileSync(path.join(c.gitDir, MarkFile), 'utf8')) as Partial<Mark>;
		if (typeof m.startedMs === 'number' && typeof m.upstream === 'string') { return { startedMs: m.startedMs, head: String(m.head ?? ''), upstream: m.upstream }; }
	} catch { /* 読めない */ }
	return null;
}

/**
 * 記録だけで、作業フォルダが半端でないと言えるか。
 *   ・取得で止まった (merge も rebase も始まっていない)                 → 言える
 *   ・rebase が始まった。作業フォルダを変える前に途中のフォルダを作るので、途中のフォルダのほうで見分けられる → 言える
 *   ・rebase が切り替えに失敗すると、git が自分で途中のフォルダを消す          → 言えない
 *   ・rebase.backend が merge でないと、途中のフォルダより先に作業フォルダを変える → 言えない
 *   ・早送り (merge) が始まった ・ 記録に読めない行がある                  → 言えない
 *   ・上のどれでも、git が「上書きされる」と断っていれば                   → 言える。書き換える前に全部を確かめてから断る
 *     (取り込みの間に、別のセッションが同じファイルへ書いた形。git 2.56.1 の unpack-trees.c と実測で確かめた)
 */
export function untouchedByTrace(c: Context, mark: Mark): boolean {
	let raw = '';
	try { raw = fs.readFileSync(traceFile(c), 'utf8'); } catch { return false; }
	const events: TraceEvent[] = [];
	for (const line of raw.split('\n')) {
		if (line === '') { continue; }
		try { events.push(JSON.parse(line) as TraceEvent); } catch { return false; }
	}
	const started = (name: string): TraceEvent | undefined => events.find((e) => e.event === 'start' && e.argv?.[1] === name && Date.parse(e.time ?? '') >= mark.startedMs - ClockSlackMs);
	if (started('pull') == null) { return false; }
	const merge = started('merge');
	const rebase = started('rebase');
	const refused = (by: TraceEvent | undefined): boolean => by != null && events.some((e) => e.event === 'error' && e.sid === by.sid && Refused.test(e.msg ?? ''));
	if (refused(merge) || refused(rebase)) { return true; }
	if (merge != null) { return false; }
	return rebase == null || !events.some((e) => (e.event === 'error' && e.sid === rebase.sid && /detach HEAD/i.test(e.msg ?? ''))
		|| (e.event === 'def_param' && e.param === 'rebase.backend' && e.value !== 'merge'));
}

/** git が、書き換える前に断った文。git は LC_ALL=C で起動しているので、訳されない */
export const Refused = /^(Your local changes to the following files|The following untracked working tree files) would be overwritten by |^Updating the following directories would lose untracked files/;

/** 作業フォルダに、取り込みで変わるはずの名前の違いがあるか。あればその名前、無ければ null。git が失敗したら投げる */
export async function findHalf(c: Context, mark: Mark | null, deadline: number): Promise<Half | null> {
	const ask = async (args: string[], codes: number[] = [0]): Promise<GitResult> => {
		const r = await inRepo(c, args, deadline);
		if (r.timedOut != null) { throw timeoutFail(args[0], r, ChangeKept); }
		if (!codes.includes(r.code)) { throw new Fail(ExitFailed, '前の取り込みが途中で止まっていないかを、確かめられませんでした (git ' + args[0] + ')。まだ何もしていません'); }
		return r;
	};
	const names = (r: GitResult): string[] => (r.raw ?? '').split('\0').filter((n) => n !== '');
	// 取り込もうとした先。後から別の取得があると、上流の控えの今の値だけでは分からないので、印より後の履歴も見る
	const from = mark?.startedMs ?? Infinity;
	const ref = 'refs/remotes/' + (mark?.upstream ?? upstreamOf(c));
	const targets = new Set<string>();
	const now = await ask(['rev-parse', '--verify', '--quiet', ref], [0, 1]);
	if (now.code === 0) {
		targets.add(now.out);
		for (const line of (await ask(['reflog', 'show', '--date=unix', '--format=%H %gd', ref])).out.split('\n')) {
			const m = /^([0-9a-f]+) .*@\{(\d+)\}$/.exec(line);
			if (m != null && Number(m[2]) >= Math.floor(from / 1000)) { targets.add(m[1]); }
		}
	}
	else {
		// 控えを作らない設定の置き場。取得した先は FETCH_HEAD にだけある
		const file = path.join(c.gitDir, 'FETCH_HEAD');
		if (fs.existsSync(file) && (mark == null || fs.statSync(file).mtimeMs >= from - ClockSlackMs)) {
			for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
				const m = /^([0-9a-f]+)\t\t/.exec(line);
				if (m != null) { targets.add(m[1]); }
			}
		}
	}
	const changing = new Set<string>();
	const ahead: string[] = [];
	for (const t of targets) {
		// もう取り込み済みの先は見ない (人が先へ進めた後の書きかけで、止めないため)
		if ((await ask(['merge-base', '--is-ancestor', t, 'HEAD'], [0, 1])).code === 0) { continue; }
		ahead.push(t);
		for (const n of names(await ask(['diff', '--name-only', '--no-renames', '-z', 'HEAD', t]))) { changing.add(n); }
	}
	if (changing.size === 0) { return null; }
	const inHead = new Set(names(await ask(['ls-tree', '-r', '--name-only', '-z', 'HEAD'])));
	const dirty = new Set(names(await ask(['status', '--porcelain', '--no-renames', '-uall', '-z'])).map((l) => l.slice(3)));
	const there = (n: string): boolean => { try { fs.lstatSync(path.join(c.top, n)); return true; } catch { return false; } };
	// 取り込みで出来た名前は、.gitignore に当たっていると status に出ないので、実体も見る
	const half = [...changing].filter((n) => dirty.has(n) || (!inHead.has(n) && there(n))).sort();
	return half.length === 0 ? null : { restore: half.filter((n) => inHead.has(n)), remove: half.filter((n) => !inHead.has(n)), targets: ahead };
}

/** 半端かを見るだけ。何も書かず、消さない。ふつうの同期と --recover の答えが食い違わないように、条件はここだけに置く */
export async function look(c: Context, mark: Mark | null, deadline: number): Promise<Half | null> {
	// 前に半端と分かった回は、記録で決めずに、いまの作業フォルダを見る
	const known = [RestoreFile, RemoveFile].some((f) => fs.existsSync(path.join(c.gitDir, f)));
	return mark == null || known || !untouchedByTrace(c, mark) ? await findHalf(c, mark, deadline) : null;
}

/** 半端なら一覧を書いて返す。半端でなければ、印を消して null。判定できなければ、印を残して投げる */
export async function judge(c: Context, deadline: number): Promise<Half | null> {
	const half = await look(c, readMark(c), deadline);
	if (half != null) {
		for (const [f, list] of [[RestoreFile, half.restore], [RemoveFile, half.remove]] as [string, string[]][]) { fs.writeFileSync(path.join(c.gitDir, f), list.map((n) => n + '\n').join('')); }
		return half;
	}
	dropMark(c);
	return null;
}

export function halfText(half: Half): string {
	const all = [...half.restore, ...half.remove];
	const more = all.length > NamesShown ? ' ほか ' + (all.length - NamesShown) + ' 件' : '';
	return '取り込みの途中で止まり、作業フォルダが半端です。何も送っていません。手で消したり戻したりせず、利用者に知らせてください。'
		+ '戻すには、まず safe-push "<リポジトリ>" --recover を流します (対象を表示するだけで、何も変えません)。戻すファイル '
		+ half.restore.length + ' 件 ・ 除くファイル ' + half.remove.length + ' 件: ' + all.slice(0, NamesShown).join(' ・ ') + more;
}

/** 始めに見る。前の回の取り込みが途中で止まっていて、作業フォルダが半端なら、add も commit もせずに止まる */
export async function stopIfHalf(c: Context): Promise<void> {
	if (!hasMark(c)) { dropMark(c); return; }
	const half = await judge(c, c.deadline);
	if (half != null) { throw new Fail(ExitConflict, '前の' + halfText(half)); }
}

export type TraceEvent = { event?: string; sid?: string; time?: string; argv?: string[]; msg?: string; param?: string; value?: string };

/**
 * ファイルの時刻と現在時刻のずれの余裕。Linux では、ファイルの時刻が現在時刻より数ミリ秒前の値で付くことがあり、
 * 自分の rebase が、始まりより前に書かれたように見えうる。余裕の間に先に始まった別の rebase は、断られた記録で除ける
 */
export const ClockSlackMs = 100;

/** 人が片付ける手順。控えずに取り消すと、書いた変更が消え、reflog にも残らない */
export function manual(c: Context): string {
	const lock = fs.existsSync(path.join(c.gitDir, IndexLock));
	return '別のセッションや人が衝突を解決している途中なら、終わるのを待ってください。そうでなければ、ほかの git が動いていないことを確かめ、書いたファイルをリポジトリの外へ控えてから、'
		+ (lock ? '.git/index.lock を消してすぐ ' : '') + 'git rebase --abort を手で流してください (控えないと、書いた変更が消えます)';
}

/** 始めと、取り込む直前に見る。残っていれば、add も commit も取り消しもせずに止まる */
export function stopIfRebasing(c: Context): void {
	if (rebaseDir(c) != null) { throw new Fail(ExitConflict, 'rebase の途中の状態が残っているため、何もせずに止めました。' + manual(c)); }
}

/** ファイルの名前を出す数の限り */
export const NamesShown = 10;
