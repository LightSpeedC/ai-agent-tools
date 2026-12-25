/** HTML の作り直し・出力先・既定のアプリで開く処理。課題を更新したあとの自動の作り直しも持つ */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { type Folder } from './check.ts';
import { renderHtml, writeIfChanged } from './render.ts';

// ---- render ・ view ・ 自動の作り直し ----

/** _issues.html の既定の範囲は、未・着手・保留・済 (archived/ は --all のとき) */
export const DefaultRenderFolders: Folder[] = ['todo', 'doing', 'pending', 'done'];

/** 保管の HTML から見た、_issues.html へのリンクの文 */
export const MainPageLabel = '未・着手・保留・済の課題';

export function defaultOutFile(root: string): string {
	return path.join(root, 'notes', '40_issues', '_issues.html');
}

/** 保管 (archived/) の全件を置く HTML (159-A) */
export function archiveOutFile(root: string): string {
	return path.join(root, 'notes', '40_issues', '_issues-archive.html');
}

/** _issues.html から見た、互いにリンクする相手 */
export function peerOfMain(root: string): { file: string; label: string } {
	return { file: archiveOutFile(root), label: '保管の課題' };
}

export function relShown(root: string, file: string): string {
	const rel = path.relative(root, file);
	return rel.startsWith('..') || path.isAbsolute(rel) ? path.basename(file) : rel.split(path.sep).join('/');
}

/**
 * 更新の操作の最後に、_issues.html を既定の範囲で作り直す (131-A)。
 * 失敗しても、主な操作は成功のまま、標準エラーに警告を出すだけ。標準出力は増やさない
 */
export function autoRender(root: string, withArchive: boolean = false): void {
	try {
		// 保管の HTML を先に作る。_issues.html からのリンクは、相手が在るときだけ張るため
		if (withArchive) {
			const archiveFile = archiveOutFile(root);
			const a = renderHtml({
				root, outFile: archiveFile, standalone: false, folders: ['archived'], group: null, ids: [], warn: () => {},
				peer: { file: defaultOutFile(root), label: MainPageLabel, always: true },
			});
			writeIfChanged(archiveFile, a.html);
		}
		const outFile = defaultOutFile(root);
		const r = renderHtml({ root, outFile, standalone: false, folders: DefaultRenderFolders, group: null, ids: [], warn: () => {}, peer: peerOfMain(root) });
		writeIfChanged(outFile, r.html);
	} catch (e) {
		console.error('[警告] _issues.html を作り直せなかった (主な操作は済んでいる): ' + (e instanceof Error ? e.message : String(e)));
	}
}

/** 既定のアプリで開く。開けたら true。試験では ISSUE_TEST_OPEN_LOG (開くパスを追記) ・ ISSUE_TEST_OPEN_FAIL=1 (開けない扱い) で差し替える */
export function openWithDefaultApp(file: string): boolean {
	const logFile = process.env.ISSUE_TEST_OPEN_LOG;
	if (process.env.ISSUE_TEST_OPEN_FAIL === '1') return false;
	if (logFile !== undefined && logFile !== '') {
		fs.appendFileSync(logFile, file + '\n');
		return true;
	}
	let r;
	if (process.platform === 'win32') {
		r = spawnSync('cmd.exe', ['/c', 'start', '', file], { timeout: 15000, windowsHide: true, stdio: 'ignore' });
	} else if (process.platform === 'darwin') {
		r = spawnSync('open', [file], { timeout: 15000, stdio: 'ignore' });
	} else {
		// 画面の無い環境 (クラウドの Linux 等) では、開けない
		if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
		r = spawnSync('xdg-open', [file], { timeout: 15000, stdio: 'ignore' });
	}
	return r.error === undefined && r.status === 0;
}
