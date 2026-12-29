/*
	remove-dir-retry.ts (試験の後始末の再試行) のテスト (課題 i261119-01)。
	握られたフォルダ (子の作業フォルダ) を、待って消せること。握られたまま上限を超えたら、エラーを投げること。bun ・ node で同じ。
	本物のプロジェクトには触らない。tmp/ の下に作り、終わったら消す。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'remove-dir-retry-tests');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

/** 作業フォルダを dir/sub にした子を、holdMs の間起こす (作業フォルダは消せない) */
async function holdDir(dir: string, holdMs: number): Promise<{ kill: () => void }> {
	fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'x');
	const child = spawn(process.execPath, ['-e', `setTimeout(() => {}, ${holdMs})`], { cwd: path.join(dir, 'sub'), stdio: 'ignore' });
	await new Promise((r) => setTimeout(r, 800));   // 子が起動して、作業フォルダを握るまで
	return { kill: () => { child.kill(); } };
}

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

console.log('--- 握られていなければ、すぐ消す ・ 無ければ何もしない');
{
	const dir = path.join(work, 'free');
	fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'sub', 'a.txt'), 'x');
	const t0 = Date.now();
	removeDirRetry(dir);
	check('握られていないフォルダは、待たずに消える', !fs.existsSync(dir) && Date.now() - t0 < 1500, String(Date.now() - t0));
	removeDirRetry(dir);
	check('無いフォルダは、何もせず通る', true);
}

console.log('--- 握られている間は待って、解放されたら消す');
{
	const dir = path.join(work, 'held');
	const h = await holdDir(dir, 2500);
	const t0 = Date.now();
	let err = '';
	try { removeDirRetry(dir, 20, 300); } catch (e) { err = String((e as NodeJS.ErrnoException).code); }
	const ms = Date.now() - t0;
	check('子が作業フォルダを握る間は待ち、子が終われば消える (bun ・ node で同じ)', err === '' && !fs.existsSync(dir), `err=${err} ${ms} ms`);
	check('待った (握られていた間は、すぐには通らない)', ms >= 900, String(ms));
	h.kill();
}

console.log('--- 握られたまま上限を超えたら、エラーを投げる');
{
	const dir = path.join(work, 'stuck');
	const h = await holdDir(dir, 8000);
	let code = '';
	let msg = '';
	try { removeDirRetry(dir, 3, 200); } catch (e) { code = String((e as NodeJS.ErrnoException).code); msg = String((e as Error).message); }
	check('握られたまま、試行の上限 (3 回) を超えたら、EBUSY か EPERM を投げる', code === 'EBUSY' || code === 'EPERM', code);
	// rmSync は、途中まで消してから落ちることがある (中身の一部だけ消える)。ここでは dir が残っているかだけを見る (中身は見ない)
	check('投げたとき、フォルダは残っている', fs.existsSync(dir));
	check('投げたエラーの message に、試した回数 (3 回) が入る', msg.includes('3 回試して消せなかった'), msg);
	h.kill();
	await new Promise((r) => setTimeout(r, 800));
	removeDirRetry(dir, 20, 300);
}

removeDirRetry(work, 20, 300);
console.log('');
console.log(`=== 後始末の再試行: ${pass} 件成功 ・ ${fail} 件失敗 ===`);
process.exit(fail > 0 ? 1 : 0);
