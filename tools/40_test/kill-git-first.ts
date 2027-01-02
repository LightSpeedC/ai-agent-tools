/*
	safe-push の試験の材料を作る強制終了。子孫の中の git を先に止める (i261231-02。396-A)。

	taskkill /T /F はフックの sh を git より先に止めるので、git がフックの終わりに気づくと、残るはずのロックを自分で消す。
	git を先に止めれば、片付ける者がいないので、ロックは必ず残る。Windows だけで使う。
*/
import { execFile } from 'node:child_process';

const TimeoutMs = 60 * 1000;

function call(file: string, args: string[]): Promise<{ failed: boolean; out: string }> {
	return new Promise((resolve) => {
		execFile(file, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: TimeoutMs }, (e, out) => resolve({ failed: e != null, out: String(out) }));
	});
}

/** pid とその子孫を止める。戻り値は、止めた番号と、そのうちの git の数。一覧が取れなければ例外 */
export async function killGitFirst(pid: number): Promise<{ ids: number[]; gits: number }> {
	const list = await call('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $(if ($_.CreationDate) { $_.CreationDate.Ticks } else { 0 }) $($_.Name)" }']);
	const rows = list.out.split('\n').map((l) => l.trim().split(' ')).filter((c) => c.length >= 4).map((c) => ({ id: Number(c[0]), parent: Number(c[1]), born: Number(c[2]), name: c.slice(3).join(' ').toLowerCase() }));
	const root = rows.find((r) => r.id === pid);
	if (list.failed || root == null) { throw new Error('プロセスの一覧が取れないか、' + pid + ' がありません'); }
	const found = [{ ...root, depth: 0 }];
	for (let i = 0; i < found.length; i++) {
		for (const r of rows) {
			// 親の番号は、親が終わっても書き換わらない。親より前に起きたものは、番号を使い回した別の親の子
			if (r.parent === found[i].id && r.born >= found[i].born && !found.some((f) => f.id === r.id)) { found.push({ ...r, depth: found[i].depth + 1 }); }
		}
	}
	// 深い git → 根 (safe-push か git) → 残り。1 回の命令で止め、git の失敗を見て根が動く隙を作らない
	const gits = found.filter((f) => f.name === 'git.exe').sort((a, b) => b.depth - a.depth).map((f) => f.id);
	const ids = [...new Set([...gits, pid, ...found.map((f) => f.id)])];
	// 終わりがけのプロセスがあると、止められても 0 以外になるので、終了コードは見ない。残りは呼び出し側が番号で見る
	await call((process.env.SystemRoot ?? 'C:/Windows') + '/System32/taskkill.exe', ['/F', ...ids.flatMap((id) => ['/pid', String(id)])]);
	return { ids, gits: gits.length };
}
