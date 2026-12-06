import * as fs from 'node:fs';
import * as path from 'node:path';
import { isUnderTmp, isWindows, parseArgs } from './args.ts';
import { prepare, type Deps, type Result } from './core.ts';
import { realDeps } from './deps.ts';
import { parseIni } from './ini.ts';

export interface Ctx {
	/** このプロジェクトのルート (スクリプトの場所から解く。カレントでは解かない) */
	root: string;
	platform: string;
	out: (line: string) => void;
	err: (line: string) => void;
}

export const Usage = [
	'使い方: prepare-test <exe名> [<exe名>…] [--dry-run] [--json]',
	'  etc/prepare-test.ini の [allow] に書いた exe だけを止め、0 個になったことを確かめる。',
	'  ini の書き方:  [allow]  の下に  exe = fm.exe  を 1 行に 1 つ',
	'終了コード: 0 成功 / 3 ini の誤り ・ 無い / 4 引数の誤り ・ 許可リストに無い名前 ・ Windows 以外 / 5 止めたあとに残りがある / 6 道具の内部の失敗',
];

/**
 * 検査の順: ① OS → ② オプションと引数の形 (--ini の場所を含む) → ③ ini の読み → ④ 許可リストとの照合。
 * 許可外の判定は ini が要るので、③ が ④ の前になる。
 * 終了コードに 1 と 2 を使わない (入口が bun も node も無いときに 1 を返す。Stop フックが 2 を「続ける」と読む)
 */
export async function runCli(argv: string[], ctx: Ctx, deps?: Deps | (() => Promise<Deps>)): Promise<number> {
	try {
		// ① OS
		if (!isWindows(ctx.platform)) {
			ctx.err('[NG] prepare-test は Windows だけで動く');
			return 4;
		}

		// ② オプションと引数の形
		const a = parseArgs(argv);
		if (!a.ok) {
			ctx.err('[NG] ' + a.reason);
			for (const l of Usage) { ctx.err(l); }
			return 4;
		}
		if (a.ini !== undefined && !isUnderTmp(a.ini, ctx.root)) {
			ctx.err('[NG] --ini に渡せるのは、プロジェクトの tmp/ の下のファイルだけ');
			return 4;
		}
		const iniPath = a.ini !== undefined ? path.resolve(a.ini) : path.join(ctx.root, 'etc', 'prepare-test.ini');
		// 表示は、プロジェクトからの相対パスにする (絶対パスにはユーザ名が入りうる)
		const iniShown = a.ini !== undefined ? path.relative(ctx.root, iniPath).replace(/\\/g, '/') : 'etc/prepare-test.ini';

		// ③ ini の読み
		let text: string;
		try {
			text = fs.readFileSync(iniPath, 'utf8');
		} catch {
			ctx.err('[NG] ini を読めない: ' + iniShown);
			ctx.err('  書き方 (止めてよい exe を 1 行に 1 つ):');
			ctx.err('    [allow]');
			ctx.err('    exe = fm.exe');
			return 3;
		}
		const ini = parseIni(text);
		if (!ini.ok) {
			ctx.err('[NG] ' + iniShown + ' の形が誤り: ' + ini.reason);
			ctx.err('  書き方:  [allow]  の下に  exe = fm.exe  を 1 行に 1 つ');
			return 3;
		}

		// ④ 許可リストとの照合 (1 つでも許可外があれば、何も止めない)
		const denied = a.names.filter((n) => !ini.exes.includes(n));
		if (denied.length > 0) {
			ctx.err('[NG] 許可リストに無い名前: ' + denied.join(' ・ ') + ' (止めない)。止めてよい exe は ' + iniShown + ' の [allow] に書く');
			return 4;
		}

		// Win32 を読むのは、3 と 4 の検査のあと (許可リストの誤りを、読み込みの失敗より先に返す)
		const d = typeof deps === 'function' ? await deps() : (deps ?? await realDeps());
		const results: Result[] = [];
		try {
			for (const name of a.names) {
				results.push(await prepare(name, d, { dryRun: a.dryRun }));
			}
		} catch (e) {
			// 途中の名前で内部の失敗が起きても、それまでに止めた分の報告は出す (出さないと、何を止めたか分からなくなる)
			for (const r of results) { ctx.out(formatResult(r, a.dryRun)); }
			throw e;
		}
		// 開けない分 (止められない残り) も 5 にする。--dry-run は止めないので 0 のまま、本番なら 5 になることを知らせる
		const blocked = results.some((r) => r.remaining.length > 0 || r.unopenable.length > 0);
		const ok = a.dryRun ? true : !blocked;
		const wouldExit5 = a.dryRun && results.some((r) => r.unopenable.length > 0);

		if (a.json) {
			ctx.out(JSON.stringify(wouldExit5 ? { ok, wouldExit: 5, results } : { ok, results }));
		} else {
			for (const r of results) { ctx.out(formatResult(r, a.dryRun)); }
			if (wouldExit5) { ctx.out('本番なら終了コード 5 になる (開けない分があるため)'); }
		}
		// 自分のユーザで 1 件も無く、別のユーザの分だけあるとき (開けない分が無いとき) は、黙って 0 にせず警告する
		for (const r of results) {
			if (r.found.length === 0 && r.others > 0 && r.unopenable.length === 0) {
				ctx.err('[警告] ' + r.name + ': 別のユーザの分だけある (止めない): ' + r.others + ' 件');
			}
		}
		return ok ? 0 : 5;
	} catch (e) {
		ctx.err('[NG] 道具の内部の失敗: ' + (e instanceof Error ? e.message : String(e)));
		return 6;
	}
}

function pids(list: number[]): string {
	return list.length === 0 ? '0 件' : list.length + ' 件 (PID ' + list.join(' ・ ') + ')';
}

function formatResult(r: Result, dryRun: boolean): string {
	const parts = ['見つけた ' + pids(r.found)];
	if (dryRun) {
		parts.push('止めない (--dry-run)');
	} else {
		parts.push('止めた ' + pids(r.stopped));
		parts.push('残り ' + pids(r.remaining));
		if (r.newPids.length > 0) { parts.push('確かめの間に新しく起動された ' + pids(r.newPids)); }
	}
	if (r.others > 0) { parts.push('別のユーザの分 ' + r.others + ' 件 (止めない)'); }
	if (r.unopenable.length > 0) { parts.push('開けない分 ' + pids(r.unopenable) + ' (止められない残り)'); }
	return r.name + ': ' + parts.join(' / ');
}
