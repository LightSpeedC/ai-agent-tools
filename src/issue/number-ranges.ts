/*
	選択肢の番号の、範囲の予約の置き場 (i261227-04 の決定 373-A 〜 376-A)。

	<予約の置き場>/ranges/<始まり>-<終わり>/info.json    まとめて予約した範囲。使い切っても消さない (消すと、使い切ったことが分からなくなる)
	<予約の置き場>/ranges/<始まり>-<終わり>/used/<番号>  取り出した番号。古い版の道具が choices/ の印を消しても残る
	<予約の置き場>/ranges.lock/                          比べてから置くまでの、短いロック

	numbers.ts から使う。ここから numbers.ts を import しない。
*/
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 置き場の側の失敗。利用者に見せる文を持つ */
export class NumbersError extends Error {}

export type Range = { from: number; to: number };

const Top = 'ranges';
const LockName = 'ranges.lock';
/** 確定する前の仮の名前の頭。読む側は無視する */
const TempHead = '.tmp-';

const nameOf = (r: Range): string => `${r.from}-${r.to}`;
export const rangesText = (list: Range[]): string => list.map(nameOf).join(' ・ ');
export const inRange = (r: Range, n: number): boolean => r.from <= n && n <= r.to;

/** 画面に出す場所。ホームの下は ~ にする */
function shown(p: string): string {
	const home = os.homedir();
	return (p.toLowerCase().startsWith((home + path.sep).toLowerCase()) ? '~' + p.slice(home.length) : p).split(path.sep).join('/');
}

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? String(e);
const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** Windows では、ほかのプロセス (ウイルス対策など) が一瞬つかんだフォルダの操作が、この値で落ちることがある */
const Briefly = ['EPERM', 'EBUSY', 'EACCES'];
const RetryMs = 2000;
/** 一瞬つかまれただけなら、やり直す。だめなら最後の失敗を投げる */
function retried<T>(body: () => T): T {
	const until = Date.now() + RetryMs;
	for (;;) {
		try { return body(); } catch (e) {
			if (!Briefly.includes(codeOf(e)) || Date.now() >= until) throw e;
		}
		pause(50);
	}
}

/** 確定した範囲を、始まりの小さい順に返す。フォルダが無ければ空。ほかの理由で読めなければ投げる (範囲が無いとみなすと、別の PC の番号を取りうる) */
export function readRanges(base: string): Range[] {
	const top = path.join(base, Top);
	let names: string[];
	try { names = fs.readdirSync(top); } catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
		throw new NumbersError(`予約した範囲の記録 (${shown(top)}) を読めない: ${(e as NodeJS.ErrnoException).code ?? String(e)}`);
	}
	return names.flatMap((n) => {
		const m = /^(\d+)-(\d+)$/.exec(n);
		return m === null ? [] : [{ from: Number(m[1]), to: Number(m[2]) }];
	}).sort((a, b) => a.from - b.from);
}

/** 範囲の中の、取り出した番号 */
export function usedOf(base: string, r: Range): Set<number> {
	const dir = path.join(base, Top, nameOf(r), 'used');
	try { return new Set(fs.readdirSync(dir).filter((n) => /^\d+$/.test(n)).map(Number)); } catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
		throw new NumbersError(`取り出した番号の記録 (${shown(dir)}) を読めない: ${(e as NodeJS.ErrnoException).code ?? String(e)}`);
	}
}

/** 取り出したことを残す。親のフォルダは作らない (置き場の名前が付け直された後に、元の名前の置き場を作り直さないため) */
export function markUsed(base: string, r: Range, n: number): void {
	const dir = path.join(base, Top, nameOf(r), 'used', String(n));
	try { retried(() => fs.mkdirSync(dir)); } catch (e) {
		if (codeOf(e) !== 'EEXIST') throw new NumbersError(`取り出した番号の記録 (${shown(dir)}) を書けない: ${codeOf(e)}`);
	}
}

/** 範囲を置く。仮の名前で書き終えてから名前を変えるので、途中で止まっても、書きかけの範囲は見えない。ロックの中で呼ぶ */
export function writeRange(base: string, r: Range, root: string): void {
	const temp = path.join(base, Top, TempHead + process.pid + '-' + Date.now());
	try {
		fs.mkdirSync(path.join(temp, 'used'), { recursive: true });
		const info = { id: nameOf(r), kind: 'range', reserved: new Date().toISOString(), from: process.cwd(), root: path.resolve(root) };
		fs.writeFileSync(path.join(temp, 'info.json'), JSON.stringify(info, null, '\t') + '\n');
		retried(() => fs.renameSync(temp, path.join(base, Top, nameOf(r))));
	} catch (e) {
		try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* 仮の名前は、読む側が無視する */ }
		throw new NumbersError(`範囲の記録 (${shown(path.join(base, Top, nameOf(r)))}) を書けない: ${codeOf(e)}。何も予約していない`);
	}
}

/** 予約の置き場を別の名前へ写すときに、写さないもの (ロックと仮の名前) */
export function isTransient(base: string, p: string): boolean {
	const rel = path.relative(base, p).split(path.sep);
	return rel[0] === LockName || (rel[0] === Top && (rel[1] ?? '').startsWith(TempHead));
}

/** ロックを待つ長さ。試験 (ISSUE_TEST_TODAY がある) だけが縮める */
function lockWaitMs(): number {
	const given = Number(process.env.ISSUE_TEST_TODAY === undefined ? NaN : process.env.ISSUE_TEST_LOCK_WAIT_MS);
	return given > 0 ? given : 10 * 1000;
}

/** 比べてから置くまでを、1 つずつにする (mkdir は既にあれば失敗するので排他になる)。残ったロックを自動では外さない */
export function withRangeLock<T>(base: string, body: () => T): T {
	const lock = path.join(base, LockName);
	const until = Date.now() + lockWaitMs();
	for (;;) {
		try { fs.mkdirSync(lock); break; } catch (e) {
			const code = codeOf(e);
			// 消えかけのフォルダと同じ名前で作ったときも、Briefly の値になる
			if (code !== 'EEXIST' && !Briefly.includes(code)) throw new NumbersError(`番号の予約の置き場 (${shown(base)}) に書けない: ${code}`);
			if (Date.now() >= until) {
				throw new NumbersError(fs.existsSync(lock)
					? `番号の範囲のロックを取れない: ${shown(lock)}。ほかの issue choice next が動いていなければ、このフォルダを消してからやり直す`
					: `番号の予約の置き場 (${shown(base)}) に書けない: ${code}`);
			}
		}
		pause(30);
	}
	try { return body(); } finally {
		try { retried(() => fs.rmdirSync(lock)); } catch (e) {
			// 置き場の名前が付け直されて無くなっていれば、残っていない
			if (fs.existsSync(lock)) process.stderr.write(`[警告] 番号の範囲のロックを外せなかった (${codeOf(e)})。次の issue choice next が止まるので、このフォルダを消す: ${shown(lock)}\n`);
		}
	}
}
