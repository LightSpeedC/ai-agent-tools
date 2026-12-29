/*
	ui-lock のテスト (課題 i261114-01)。

	本物のロック (Local\ai-interactive-desktop) と持ち主の記録を汚さないよう、
	環境変数で名前と置き場を試験用に替える。
	    UI_LOCK_NAME      ロックの名前
	    UI_LOCK_DIR       owner.json の置き場
	    UI_LOCK_NO_TOAST  1 ならトーストを出さない (--toast を付けても出さない)
	    UI_LOCK_TOAST_SEC  トーストの間隔の秒 (既定 300。--toast のときだけ使う)
	    UI_LOCK_TOAST_LOG  あれば、トーストを出す代わりに、そのファイルへ 1 行足す (数える口)
	TS 版は、走らせた処理系 (bun は bun:ffi、node は koffi) で同じ試験を流す。
	UI_LOCK_TEST_TARGET に Rust 版の exe を渡すと、exe を試す。そのときは TS 版とロックを
	取り合えることも見る (同じ名前のロックを、別の実装どうしで守れること)。
*/

import './test-mark.ts';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const tool = path.join(root, 'src', 'ui-lock', 'main.ts');
const runner = process.argv[0];

let pass = 0;
let fail = 0;
function ok(name: string): void { pass++; console.log('  [OK] ' + name); }
function ng(name: string, detail: string): void { fail++; console.log('  [NG] ' + name + '  ' + detail); }
function eq(name: string, expected: unknown, actual: unknown): void {
	if (expected === actual) ok(name); else ng(name, '期待 ' + JSON.stringify(expected) + ' / 実際 ' + JSON.stringify(actual));
}
function yes(name: string, value: boolean, detail: string): void { if (value) ok(name); else ng(name, detail); }

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-lock-test-'));
const lockName = 'Local\\ui-lock-test-' + process.pid;
const env = { ...process.env, UI_LOCK_NAME: lockName, UI_LOCK_DIR: work, UI_LOCK_NO_TOAST: '1' };
const ownerFile = path.join(work, 'owner.json');

/*
	時間の上限 (i261225-04 の決定 338-B。暫定)。PC が遅いと、道具は正しく動いていても、起動の時間だけで落ちた。
	12/26 の実測 (node の起動に 1〜5 秒かかるとき): 「2 秒ほど」「待たない」の判定が 6.1〜13.3 秒、全体は 90 秒で半分まで。
	判定は、最大の約 2 倍にする。本当に待ったかは、終了コード (3 や 9) でも見分けている
*/
const JudgeMs = 30000;
const OwnerMs = 15000;
const TotalMs = 270000;

const target = process.env.UI_LOCK_TEST_TARGET || '';
/** 試す実装の起動の形。exe なら exe そのもの、無ければ走らせた処理系で TS 版 */
function cmdOf(args: string[]): [string, string[]] {
	return target ? [target, args] : [runner, [tool, ...args]];
}

function run(args: string[]): { code: number; out: string; err: string } {
	const [c, a] = cmdOf(args);
	const r = spawnSync(c, a, { encoding: 'utf8', env });
	return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}

/** 子として流すコマンド: ms だけ眠ってから code で終わる */
function sleeper(ms: number, code = 0): string[] {
	return [runner, '-e', 'setTimeout(()=>process.exit(' + code + '),' + ms + ')'];
}

/**
	持ち主の役: 合図 (release) が来るまでロックを持つ。上限 60 秒。
	決まった秒数だけ持つ形だと、PC が遅いとき、待つ側が着く前に持ち主が終わり、取れてしまう
*/
let goCount = 0;
function untilGo(): { command: string[]; release: () => void } {
	const go = path.join(work, 'go-' + (++goCount) + '.txt').replace(/\\/g, '/');
	const code = 'const e=Date.now()+60000;const t=()=>{if(require("fs").existsSync(process.argv.at(-1))||Date.now()>e)process.exit(0);setTimeout(t,50)};t()';
	return { command: [runner, '-e', code, '--', go], release: () => fs.writeFileSync(go, '') };
}

function waitFor(cond: () => boolean, ms: number): Promise<boolean> {
	const end = Date.now() + ms;
	return new Promise((resolve) => {
		const tick = (): void => {
			if (cond()) { resolve(true); return; }
			if (Date.now() > end) { resolve(false); return; }
			setTimeout(tick, 100);
		};
		tick();
	});
}

/** 背面で ui-lock を起こす。終わりの約束は起こした直後に作る (先に終わっても取りこぼさない) */
function startHolder(args: string[], e: NodeJS.ProcessEnv): { pid: number; done: Promise<void> } {
	const [cmd, a] = cmdOf(args);
	const c = spawn(cmd, a, { env: e, stdio: 'ignore' });
	const done = new Promise<void>((resolve) => { c.on('exit', () => resolve()); c.on('error', () => resolve()); });
	return { pid: c.pid ?? -1, done };
}

// 試験全体の上限。止まったまま残らないようにする
setTimeout(() => { console.log('  [NG] 試験全体が ' + TotalMs / 1000 + ' 秒を超えた'); process.exit(1); }, TotalMs).unref();

console.log('');
console.log('=== ui-lock のテスト (' + (target ? 'exe' : typeof Bun !== 'undefined' ? 'bun' : 'node') + ') ===');
console.log('');

{
	const r = run(['--help']);
	eq('--help は 0 で終わる', 0, r.code);
	yes('--help は使い方を出す', r.out.includes('ui-lock run'), r.out);
}

{
	{
		const r = run(['run']);
		eq('-- の無い run は引数の誤り (5)', 5, r.code);
		const r2 = run(['run', '--timeout', '10x', '--', ...sleeper(0)]);
		eq('時間の形の誤りは 5', 5, r2.code);
		const r3 = run(['nosuch']);
		eq('知らない下位コマンドは 5', 5, r3.code);
	}
	{
		const r = run(['status']);
		eq('空きの status は 0', 0, r.code);
		yes('空きの status は空きと出す', r.out.includes('空き'), r.out);
	}
	{
		const r = run(['run', '--', ...sleeper(0, 7)]);
		eq('子の終了コードをそのまま返す', 7, r.code);
		yes('終わったら owner.json を消す', !fs.existsSync(ownerFile), '残っている');
	}

	// 持ち主がいる間: status ・ 待ちの上限 ・ 追加の名前
	{
		const keep = untilGo();
		const holder = startHolder(['run', '--timeout', '90s', '--', ...keep.command], env);
		const got = await waitFor(() => fs.existsSync(ownerFile), OwnerMs);
		yes('取ったら owner.json を書く', got, '書かれない');
		if (got) {
			const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
			eq('owner.json に pid', holder.pid, owner.pid);
			yes('owner.json に command', typeof owner.command === 'string' && owner.command.includes('setTimeout'), JSON.stringify(owner));
			yes('owner.json に project ・ worktree ・ started', !!owner.project && !!owner.worktree && !!owner.started, JSON.stringify(owner));
			const s = run(['status']);
			eq('使用中の status は 1', 1, s.code);
			yes('使用中の status は持ち主の pid を出す', s.out.includes(String(holder.pid)), s.out);
			const t0 = Date.now();
			const w = run(['run', '--wait', '2s', '--', ...sleeper(0)]);
			eq('待ちの上限を過ぎたら 3', 3, w.code);
			yes('待ちの上限は 2 秒ほど', Date.now() - t0 < JudgeMs, String(Date.now() - t0));
			yes('取れないときは持ち主を出す', w.out.includes(String(holder.pid)), w.out);
		}
		keep.release();
		await holder.done;
	}
	{
		// 追加の名前 (--also) だけが使われていても、取れずに待つ
		const other = lockName + '-old';
		const envOther = { ...env, UI_LOCK_NAME: other, UI_LOCK_DIR: path.join(work, 'other') };
		fs.mkdirSync(envOther.UI_LOCK_DIR, { recursive: true });
		const keep = untilGo();
		const holder = startHolder(['run', '--', ...keep.command], envOther);
		await waitFor(() => fs.existsSync(path.join(envOther.UI_LOCK_DIR, 'owner.json')), OwnerMs);
		const w = run(['run', '--also', other, '--wait', '2s', '--', ...sleeper(0)]);
		eq('--also の名前が使用中なら 3', 3, w.code);
		keep.release();
		await holder.done;
		const w2 = run(['run', '--also', other, '--', ...sleeper(0)]);
		eq('--also の名前が空けば取れる', 0, w2.code);
	}
	{
		// 実行の上限: 子ごと止めて 4
		const t0 = Date.now();
		const r = run(['run', '--timeout', '2s', '--', ...sleeper(JudgeMs * 2)]);
		eq('実行の上限を過ぎたら 4', 4, r.code);
		yes('上限の 2 秒ほどで止まる', Date.now() - t0 < JudgeMs, String(Date.now() - t0));
		yes('止めたら owner.json を消す', !fs.existsSync(ownerFile), '残っている');
	}
	{
		// 放棄: 持ち主を強制終了しても、次が取れる。
		// 持ち主 (run) だけを止める。/T で子ごと止めると、子が先に死んで run が後始末 (放す・記録を消す) を
		// してしまうことがあり、放棄にならず「放棄」が出ない (12 回中 2 回、bun ・ node ・ exe で起きた)。
		// 子は取り残されるが、3 秒で終わる
		const holder = startHolder(['run', '--', ...sleeper(3000)], env);
		await waitFor(() => fs.existsSync(ownerFile), OwnerMs);
		spawnSync('taskkill', ['/PID', String(holder.pid), '/F']);
		await holder.done;
		const r = run(['run', '--wait', '5s', '--', ...sleeper(0)]);
		eq('放棄されたロックは次が取れる', 0, r.code);
		yes('放棄を知らせる', r.out.includes('放棄'), r.out);
	}
	// ---- i261114-02: 子に UI_LOCK_HELD を渡し、包まれた中の ui-lock は素通しする (258-B) ----
	{
		const r = run(['run', '--', runner, '-e', 'process.exit(process.env.UI_LOCK_HELD ? 42 : 0)']);
		eq('子に UI_LOCK_HELD を渡す', 42, r.code);
		const [ic, ia] = cmdOf(['run', '--wait', '2s', '--', ...sleeper(0, 9)]);
		const t0 = Date.now();
		const n = run(['run', '--', ic, ...ia]);
		eq('包まれた中の ui-lock は待たずに流す', 9, n.code);
		yes('素通しは待たない', Date.now() - t0 < JudgeMs, String(Date.now() - t0));
		// 包まれた中では待たないので、--toast を付けても無視する (誤りにしない)
		const [tc, ta] = cmdOf(['run', '--toast', '--wait', '2s', '--', ...sleeper(0, 9)]);
		const w = run(['run', '--', tc, ...ta]);
		eq('包まれた中の --toast は無視して流す', 9, w.code);
	}
	{
		// 祖先でない pid を UI_LOCK_HELD に書いても、素通しにならない
		const keep = untilGo();
		const holder = startHolder(['run', '--', ...keep.command], env);
		await waitFor(() => fs.existsSync(ownerFile), OwnerMs);
		const [c, a] = cmdOf(['run', '--wait', '2s', '--', ...sleeper(0)]);
		const r = spawnSync(c, a, { encoding: 'utf8', env: { ...env, UI_LOCK_HELD: String(holder.pid) } });
		eq('祖先でない UI_LOCK_HELD は素通しにしない (3)', 3, r.status);
		keep.release();
		await holder.done;
	}

	// ---- i261114-03: 利用者の画面操作を守る口 (259-A ・ 260-A ・ 261-A) ----
	{
		const fm = spawn(runner, ['-e', 'setTimeout(()=>{},120000)'], { stdio: 'ignore' });
		const fmDone = new Promise<void>((resolve) => fm.on('exit', () => resolve()));
		const h = run(['hold', '--kind', 'user', '--pid', String(fm.pid)]);
		eq('hold は取れたら 0', 0, h.code);
		const s = run(['status']);
		eq('hold の間の status は 1', 1, s.code);
		yes('status に利用者と出す', s.out.includes('利用者'), s.out);
		const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
		eq('owner.json の kind は user', 'user', owner.kind);
		eq('owner.json の forPid は fm の pid', fm.pid, owner.forPid);
		eq('同じ pid の hold は 0 (持ったまま)', 0, run(['hold', '--kind', 'user', '--pid', String(fm.pid)]).code);
		const w = run(['run', '--wait', '2s', '--', ...sleeper(0)]);
		eq('利用者が持つ間、run は待ちの上限で 3', 3, w.code);
		yes('待つ側に利用者が使用中と出す', w.out.includes('利用者が使用中'), w.out);
		eq('ほかの pid の hold は 1', 1, run(['hold', '--kind', 'user', '--pid', String(process.pid)]).code);
		eq('release は 0', 0, run(['release', '--pid', String(fm.pid)]).code);
		eq('release の後の status は 0', 0, run(['status']).code);
		yes('release で owner.json を消す', !fs.existsSync(ownerFile), '残っている');
		// fm が消えたら放す
		eq('もう一度 hold', 0, run(['hold', '--kind', 'user', '--pid', String(fm.pid)]).code);
		spawnSync('taskkill', ['/PID', String(fm.pid), '/F']);
		await fmDone;
		const freed = await waitFor(() => run(['status']).code === 0, OwnerMs);
		yes('fm が消えたら放す', freed, 'まだ使用中');
	}
	{
		// 試験が持つ間の hold は待たずに 1
		const keep = untilGo();
		const holder = startHolder(['run', '--', ...keep.command], env);
		await waitFor(() => fs.existsSync(ownerFile), OwnerMs);
		const t0 = Date.now();
		const h = run(['hold', '--kind', 'user', '--pid', String(process.pid)]);
		eq('使用中の hold は 1', 1, h.code);
		yes('使用中の hold は待たない', Date.now() - t0 < JudgeMs, String(Date.now() - t0));
		keep.release();
		await holder.done;
	}
	if (typeof Bun !== 'undefined') {
		// 待ちが上限を超えたら、持ち主の fm へ終了のイベントを立てる。fm 役は bun:ffi でイベントを待つ
		const fmCode = `
			const { dlopen, FFIType, ptr } = await import('bun:ffi');
			const { symbols: k } = dlopen('kernel32.dll', {
				CreateEventW: { args: [FFIType.ptr, FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.ptr },
				WaitForSingleObject: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.u32 },
			});
			const name = Buffer.from(process.env.UI_LOCK_NAME + '-quit-' + process.pid + '\\0', 'utf16le');
			const h = k.CreateEventW(null, 1, 0, ptr(name));
			const end = Date.now() + 120000;
			const tick = () => { if (k.WaitForSingleObject(h, 0) === 0) process.exit(77); if (Date.now() > end) process.exit(0); setTimeout(tick, 100); };
			tick();`;
		const fm = spawn(runner, ['-e', fmCode], { env, stdio: 'ignore' });
		let fmExit = -1;
		const fmDone = new Promise<void>((resolve) => fm.on('exit', (c) => { fmExit = c ?? -1; resolve(); }));
		await new Promise((r) => setTimeout(r, 1000));
		eq('fm 役の hold', 0, run(['hold', '--kind', 'user', '--pid', String(fm.pid)]).code);
		const r = run(['run', '--wait', '15s', '--evict-user-after', '2s', '--', ...sleeper(0)]);
		await fmDone;
		eq('上限を超えたら fm に終了を知らせる', 77, fmExit);
		eq('fm が終わったら取れる', 0, r.code);
	}
	{
		// トースト (決定 297-A): 既定では出さない。--toast を付けたときだけ、間隔ごとに出す。
		// 本物のトーストは画面に出るので、UI_LOCK_TOAST_LOG に 1 行ずつ書く口で数える。間隔は UI_LOCK_TOAST_SEC で縮める
		const toastLog = (name: string): string => path.join(work, 'toast-' + name + '.log');
		const toastEnv = (name: string, noToast: boolean): NodeJS.ProcessEnv => {
			const e: NodeJS.ProcessEnv = { ...env, UI_LOCK_TOAST_SEC: '1', UI_LOCK_TOAST_LOG: toastLog(name) };
			if (noToast) e.UI_LOCK_NO_TOAST = '1'; else delete e.UI_LOCK_NO_TOAST;
			return e;
		};
		const lines = (name: string): number => {
			try { return fs.readFileSync(toastLog(name), 'utf8').split('\n').filter((l) => l !== '').length; } catch { return 0; }
		};
		const waitRun = (name: string, extra: string[], noToast: boolean): Promise<number> => {
			const [c, a] = cmdOf(['run', ...extra, '--wait', '4s', '--', ...sleeper(0)]);
			const p = spawn(c, a, { env: toastEnv(name, noToast), stdio: 'ignore' });
			return new Promise<number>((resolve) => { p.on('exit', (code) => resolve(code ?? -1)); p.on('error', () => resolve(-1)); });
		};
		const keep = untilGo();
		const holder = startHolder(['run', '--', ...keep.command], env);
		await waitFor(() => fs.existsSync(ownerFile), OwnerMs);
		// 3 つの待ちを同時に流す (同じロックを待つだけで、互いに邪魔をしない)
		const [none, on, onButNo] = await Promise.all([
			waitRun('none', [], false),
			waitRun('on', ['--toast'], false),
			waitRun('on-no', ['--toast'], true),
		]);
		keep.release();
		eq('--toast なしの待ちは上限で 3', 3, none);
		eq('--toast ありの待ちは上限で 3', 3, on);
		eq('--toast あり + UI_LOCK_NO_TOAST の待ちは上限で 3', 3, onButNo);
		eq('--toast なしは、待っても (間隔 1 秒で 4 秒) トーストを出さない', 0, lines('none'));
		yes('--toast ありは、待つ間に間隔ごとにトーストを出す (間隔 1 秒で 4 秒。2 回以上)', lines('on') >= 2, String(lines('on')) + ' 行');
		eq('--toast あり + UI_LOCK_NO_TOAST=1 は、NO_TOAST が勝って出さない', 0, lines('on-no'));
		await holder.done;
		// 引数の扱い: --toast は値を取らない。-- の後ろは子の引数。hold には無い
		const free = run(['run', '--toast', '--', ...sleeper(0, 6)]);
		eq('--toast は run の引数として受け付ける (空きなら、そのまま子を流す)', 6, free.code);
		const next = run(['run', '--toast', '--wait', '5s', '--', ...sleeper(0, 6)]);
		eq('--toast の次のオプションを食わない', 6, next.code);
		const child = run(['run', '--', runner, '-e', 'process.exit(process.argv.includes("--toast") ? 9 : 0)', '--', '--toast']);
		eq('-- の後ろの --toast は子の引数', 9, child.code);
		eq('hold には --toast が無い (引数の誤り 5)', 5, run(['hold', '--toast', '--kind', 'user', '--pid', String(process.pid)]).code);
		yes('--help に --toast がある', run(['--help']).out.includes('--toast'), '無い');
	}
	if (target) {
		// 別の実装どうし: TS 版 (走らせた処理系) が持つ間、exe は取れない。逆も同じ
		const keepTs = untilGo();
		const ts = spawn(runner, [tool, 'run', '--', ...keepTs.command], { env, stdio: 'ignore' });
		const tsDone = new Promise<void>((resolve) => ts.on('exit', () => resolve()));
		await waitFor(() => fs.existsSync(ownerFile), OwnerMs);
		eq('TS 版が持つ間、exe は待ちの上限で 3', 3, run(['run', '--wait', '2s', '--', ...sleeper(0)]).code);
		keepTs.release();
		await tsDone;
		const keepExe = untilGo();
		const exe = startHolder(['run', '--', ...keepExe.command], env);
		await waitFor(() => fs.existsSync(ownerFile), OwnerMs);
		const r = spawnSync(runner, [tool, 'run', '--wait', '2s', '--', ...sleeper(0)], { encoding: 'utf8', env });
		eq('exe が持つ間、TS 版は待ちの上限で 3', 3, r.status);
		keepExe.release();
		await exe.done;
	}
}

fs.rmSync(work, { recursive: true, force: true });
console.log('');
console.log('合格 ' + pass + ' / 不合格 ' + fail);
process.exit(fail === 0 ? 0 : 1);
