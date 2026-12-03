import { isValidExeName } from './exe-name.ts';

export type IniResult = { ok: true; exes: string[] } | { ok: false; reason: string };

/**
 * 許可リストの ini を読む。
 *
 *   [allow]
 *   exe = fm.exe
 *
 * - BOM 付き ・ 無しの UTF-8、CRLF ・ LF を受ける。; か # で始まる行はコメント
 * - セクション名と鍵の大小は区別しない。exe の値は小文字にそろえ、重複は 1 つにする
 * - [allow] の中に exe 以外の鍵があると失敗する (綴りの誤りを黙って通さない)
 * - [allow] 以外のセクションは、あとで設定を足すために取ってあり、いまは無視する
 * - exe が 1 つも無い ・ 値が exe の名前の形でない、も失敗する
 */
export function parseIni(text: string): IniResult {
	const lines = text.replace(/^﻿/, '').split(/\r?\n/);
	let section = '';
	let sawAllow = false;
	const exes: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		const no = i + 1;
		if (line === '' || line.startsWith(';') || line.startsWith('#')) { continue; }
		const sec = /^\[([^\]]*)\]$/.exec(line);
		if (sec) {
			section = sec[1].trim().toLowerCase();
			if (section === 'allow') { sawAllow = true; }
			continue;
		}
		if (section !== 'allow') { continue; }
		const eq = line.indexOf('=');
		if (eq < 0) { return { ok: false, reason: no + ' 行目: [allow] の中は「exe = 名前」の形で書く' }; }
		const key = line.slice(0, eq).trim().toLowerCase();
		const value = line.slice(eq + 1).trim().toLowerCase();
		if (key !== 'exe') { return { ok: false, reason: no + ' 行目: [allow] に書けるのは exe だけ' }; }
		if (!isValidExeName(value)) { return { ok: false, reason: no + ' 行目: exe の値は、パスの区切りもワイルドカードも含まない、.exe で終わる名前にする' }; }
		if (!exes.includes(value)) { exes.push(value); }
	}
	if (!sawAllow) { return { ok: false, reason: '[allow] のセクションが無い' }; }
	if (exes.length === 0) { return { ok: false, reason: '[allow] に exe が 1 つも無い' }; }
	return { ok: true, exes };
}
