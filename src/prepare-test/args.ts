import * as fs from 'node:fs';
import * as path from 'node:path';
import { isValidExeName } from './exe-name.ts';

export type ParsedArgs =
	| { ok: true; names: string[]; dryRun: boolean; json: boolean; ini?: string }
	| { ok: false; reason: string };

/** 引数を読む。exe 名は小文字にそろえ、同じ名前は 1 つにする */
export function parseArgs(argv: string[]): ParsedArgs {
	const names: string[] = [];
	let dryRun = false;
	let json = false;
	let ini: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--dry-run') { dryRun = true; continue; }
		if (a === '--json') { json = true; continue; }
		if (a === '--ini') {
			const v = argv[i + 1];
			if (v === undefined || v.startsWith('--')) { return { ok: false, reason: '--ini にはファイルを渡す' }; }
			ini = v;
			i++;
			continue;
		}
		if (a.startsWith('-')) { return { ok: false, reason: '知らないオプション: ' + a }; }
		if (!isValidExeName(a)) { return { ok: false, reason: 'exe の名前の形でない: ' + a + ' (パスの区切りもワイルドカードも含まない、.exe で終わる名前にする)' }; }
		const n = a.toLowerCase();
		if (!names.includes(n)) { names.push(n); }
	}
	if (names.length === 0) { return { ok: false, reason: 'exe の名前を 1 つ以上渡す' }; }
	return { ok: true, names, dryRun, json, ini };
}

export function isWindows(platform: string = process.platform): boolean {
	return platform === 'win32';
}

/**
 * file が、root の tmp/ の下にあるか。
 * 解決した絶対パス (.. ・ 相対 ・ / と \ の混在 ・ 大小を解いたもの) で比べ、
 * まだ無いファイルは、いちばん近い既存の親の実体 (シンボリックリンクを解いたもの) で比べる。
 * tmp そのもの ・ tmp-other/ のような前方一致は断る
 */
export function isUnderTmp(file: string, root: string): boolean {
	const tmp = real(path.resolve(root, 'tmp'));
	const target = real(path.resolve(file));
	const t = tmp.toLowerCase() + path.sep;
	return target.toLowerCase().startsWith(t) && target.length > t.length;
}

/** いちばん近い既存の祖先を realpath で解き、残りをつなぐ */
function real(p: string): string {
	let cur = p;
	const rest: string[] = [];
	for (;;) {
		try {
			const r = fs.realpathSync.native(cur);
			return rest.length === 0 ? r : path.join(r, ...rest.reverse());
		} catch {
			const parent = path.dirname(cur);
			if (parent === cur) { return p; }
			rest.push(path.basename(cur));
			cur = parent;
		}
	}
}
