import { spawnSync } from 'node:child_process';
import type { Deps } from './core.ts';

/**
 * tasklist (/FO CSV /NH) の出力から、名前が一致するプロセスの PID を取る。
 * CSV の行 (" で始まる行) だけを読む。該当なしの案内の行 (地域の言語。実行系によって文字化けもする) は読まない
 */
export function parseTasklistCsv(text: string, name: string): number[] {
	const pids: number[] = [];
	for (const line of text.split(/\r?\n/)) {
		if (!line.startsWith('"')) { continue; }
		const fields = line.slice(1, line.endsWith('"') ? -1 : undefined).split('","');
		if (fields.length < 2) { continue; }
		if (fields[0].toLowerCase() !== name.toLowerCase()) { continue; }
		const pid = Number(fields[1]);
		if (Number.isInteger(pid) && pid > 0) { pids.push(pid); }
	}
	return pids;
}

/** tasklist ・ taskkill が応答しないとき (WMI の待ち等) に、戻らなくならないための上限 (ミリ秒)。切れると r.error が立ち、内部の失敗 (6) になる */
const CommandTimeoutMs = 10000;

function tasklist(extra: string[], name: string): number[] {
	const r = spawnSync('tasklist', ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq ' + name, ...extra], { encoding: 'utf8', timeout: CommandTimeoutMs });
	if (r.error) { throw new Error('tasklist を起動できない ・ 応答しない: ' + r.error.message); }
	if (r.status !== 0) { throw new Error('tasklist が失敗した (終了コード ' + r.status + ')'); }
	return parseTasklistCsv(r.stdout ?? '', name);
}

function taskkill(pids: number[], name: string, force: boolean): void {
	for (const pid of pids) {
		const args = ['/PID', String(pid), '/FI', 'IMAGENAME eq ' + name];
		if (force) { args.unshift('/F'); }
		const r = spawnSync('taskkill', args, { encoding: 'utf8', timeout: CommandTimeoutMs });
		// 成否は終了コードで判断しない (一致が無いと案内を出して 0 で終わる。窓の無い exe は閉じる要求が失敗する)。集め直しで判断する
		if (r.error) { throw new Error('taskkill を起動できない ・ 応答しない: ' + r.error.message); }
	}
}

/** 本物の部品。Windows 標準の tasklist と taskkill を呼ぶ */
export function realDeps(): Deps {
	const domain = process.env.USERDOMAIN;
	const user = process.env.USERNAME;
	return {
		listAll: (name) => tasklist([], name),
		listMine: (name) => {
			if (!domain || !user) { throw new Error('自分のユーザ名を取れない (USERDOMAIN ・ USERNAME)'); }
			return tasklist(['/FI', 'USERNAME eq ' + domain + '\\' + user], name);
		},
		requestClose: (pids, name) => taskkill(pids, name, false),
		forceKill: (pids, name) => taskkill(pids, name, true),
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	};
}
