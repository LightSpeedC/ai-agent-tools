/*
	夜の全件 (run-all-tests.ps1 -IfChanged) が、途中で親を止められたときの試験 (i261221-01 の決定 339-A)。

	電池に切り替わると、タスクスケジューラはログを書く親 (run-with-log.ps1) だけを止める。本体は残り、
	切れた出力先へ書いた node の試験が EPIPE で落ちて、道具の不具合に見える失敗が記録された (12/26 の夜)。
	親が居なくなったら、本体も次の試験へ進まずに止まり、中断と記録する。

	本物の一括実行の写しを tmp/ に作り、試験の一覧だけを小さなものに差し替えて流す。
	本物の記録 (_run-all-times.json 等) には触れない。止める相手は、この試験が起動した番号だけ。
	bun でも node でも走る。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, '..', '..', 'tmp', 'interrupt-tests-' + process.pid);
const copy = path.join(work, 'tools', '40_test');
const at = (name: string): string => path.join(copy, name);

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + '  ' + detail); }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(cond: () => boolean, ms: number): Promise<boolean> {
	const end = Date.now() + ms;
	while (Date.now() < end) { if (cond()) return true; await sleep(200); }
	return cond();
}
const read = (name: string): string => { try { return fs.readFileSync(at(name), 'utf8'); } catch { return ''; } };

// この試験が夜の全件の中で流れるときも、写しは「始めから」流す
const env: NodeJS.ProcessEnv = { ...process.env };
delete env.RUN_ALL_TESTS_LOGGING;
delete env.RUN_ALL_TESTS_PARENT;
const args = (...more: string[]): string[] => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', at('run-all-tests.ps1'), ...more];

/** 負荷の記録のプロセスの番号 (始めの行から) */
function recorderPids(): number[] {
	const dir = at('_load-logs');
	if (!fs.existsSync(dir)) return [];
	return fs.readdirSync(dir).map((f) => /"recorderPid":(\d+)/.exec(fs.readFileSync(path.join(dir, f), 'utf8'))).filter((m) => m !== null).map((m) => Number(m![1]));
}

// 写しを作る
fs.mkdirSync(copy, { recursive: true });
fs.mkdirSync(path.join(work, 'bin'), { recursive: true });
for (const f of ['suite-runner.ps1', 'test-mark.ps1', 'numbers-guard.ps1', 'load-recorder.ps1', 'load-recorder-start.ps1', 'invoke-with-timeout.ps1', 'run-with-log.ps1']) fs.copyFileSync(path.join(here, f), at(f));
// 起動の時間は、すぐ返す代役にする (本当に測ると、下の待ちの中に入る)。測った回数を残す
fs.writeFileSync(at('startup-factor.ps1'), '\ufeff' + fs.readFileSync(path.join(here, 'startup-factor.ps1'), 'utf8').replace(/^\ufeff/, '')
	+ "\r\nfunction Measure-StartupMs { [System.IO.File]::AppendAllText((Join-Path $PSScriptRoot 'measured.txt'), 'x'); 45, 60, 50 }\r\n", 'utf8');
fs.writeFileSync(path.join(work, 'bin', 'convert-encoding.cmd'), '@exit /b 0\r\n', 'ascii');
const source = fs.readFileSync(path.join(here, 'run-all-tests.ps1'), 'utf8');
const list = "$Suites = @(\r\n\t@{ Name = 'bad'; Script = 'bad.ts'; Once = $true },\r\n\t@{ Name = 'wait'; Script = 'wait.ts'; Once = $true },\r\n\t@{ Name = 'after'; Script = 'after.ts'; Once = $true }\r\n)\r\n";
const replaced = source.replace(/\$Suites = @\([\s\S]*?\r?\n\)\r?\n/, () => list);
fs.writeFileSync(at('run-all-tests.ps1'), replaced, 'utf8');
fs.writeFileSync(at('bad.ts'), 'process.exit(3);\n', 'utf8');
// 合図のファイルができるまで待つ。親が居なくなった後に、切れた出力先へ書いて終わる (EPIPE で落ちうる)
fs.writeFileSync(at('wait.ts'), [
	"import fs from 'node:fs';",
	'const at = (n: string): URL => new URL(n, import.meta.url);',
	"fs.appendFileSync(at('wait-started.txt'), 'x');",
	"const end = Date.now() + 60000;",
	"while (!fs.existsSync(at('go.txt')) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));",
	"console.log('待ちが終わった');",
	'await new Promise((r) => setTimeout(r, 200));',
	"process.exit(fs.existsSync(at('fail-wait.txt')) ? 1 : 0);",
].join('\n') + '\n', 'utf8');
fs.writeFileSync(at('after.ts'), "import fs from 'node:fs';\nfs.appendFileSync(new URL('after-ran.txt', import.meta.url), 'x');\n", 'utf8');

console.log('');
console.log('=== 夜の全件が途中で止められたときの試験 ===');
check('写しの試験の一覧を差し替えられた', replaced !== source && !replaced.includes('run-html2md-date-tests.ts'), '');

const oldTimes = JSON.stringify({ finished: '2026-01-01 03:00', commit: 'old', totalSec: 1 });

// 1. 途中で親だけを止める
{
	fs.writeFileSync(at('_run-all-times.json'), oldTimes, 'utf8');
	fs.writeFileSync(at('fail-wait.txt'), '', 'utf8');
	const outer = spawn('powershell', args('-IfChanged'), { env, stdio: 'ignore' });
	const started = await until(() => read('wait-started.txt') !== '' && recorderPids().length > 0, 60000);
	const body = Number(/"pid":\s*(\d+)/.exec(read('_run-all-progress.json'))?.[1] ?? 0);
	const recorder = recorderPids()[0] ?? 0;
	check('親とは別のプロセスで本体が流れ、負荷の記録も動いている', started && body > 0 && body !== outer.pid && alive(body) && alive(recorder), JSON.stringify({ started, body, outer: outer.pid, recorder }));
	outer.kill('SIGKILL');
	await until(() => !alive(outer.pid!), 10000);
	check('親を止めても、本体はまだ生きている (12/26 の夜と同じ形)', alive(body), 'body ' + body);
	fs.writeFileSync(at('go.txt'), '', 'utf8');
	const ended = await until(() => !alive(body), 60000);
	check('本体も終わる', ended, 'body ' + body);
	check('次の試験へ進まない', read('after-ran.txt') === '', 'after が流れた');
	check('所要時間の記録を書き換えない (前の回の commit が残る)', read('_run-all-times.json') === oldTimes, read('_run-all-times.json').slice(0, 300));
	const rows = read('_run-all-failures.jsonl').trim().split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { host?: string; finished?: string; commit?: string; interrupted?: string; done?: number; timeFactor?: number; failed?: string[] });
	const row = rows[0];
	check('中断を 1 行だけ記録し、止まった所が分かる', rows.length === 1 && (row?.interrupted ?? '').includes('wait'), JSON.stringify(rows));
	check('中断の行に、日時 ・ ホスト名 ・ commit が残る', /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(row?.finished ?? '') && row?.host === os.hostname() && typeof row?.commit === 'string', JSON.stringify(row));
	check('中断の前の失敗は残り、親が居ない間に落ちた 1 本は失敗に数えない', row?.failed?.length === 1 && row.failed[0].includes('bad') && row.done === 1, JSON.stringify(row));
	check('中断の行に、時間の倍率が残る', row?.timeFactor === 2, JSON.stringify(row));
	check('負荷の記録のプロセスを残さない', await until(() => !alive(recorder), 10000), 'recorder ' + recorder);
	check('進み具合のファイルを残さない', !fs.existsSync(at('_run-all-progress.json')), '残っている');
	for (const pid of [body, recorder]) if (pid > 0 && alive(pid)) process.kill(pid);
}

// 2. 次の夜 (中断の後) は、更新が無いとは見なさず、最後まで流す
{
	for (const f of ['wait-started.txt', 'after-ran.txt', 'fail-wait.txt', '_run-all-failures.jsonl', 'measured.txt']) fs.rmSync(at(f), { force: true });
	const r = spawnSync('powershell', args('-IfChanged'), { env, encoding: 'utf8', timeout: 90000 });
	const times = JSON.parse(read('_run-all-times.json') || '{}') as { commit?: string; failed?: string[]; startupMs?: number[]; timeFactor?: number };
	check('中断の次の回は、最後まで流れる', read('after-ran.txt') === 'x' && times.commit !== 'old', JSON.stringify({ status: r.status, out: r.stdout.slice(-600), err: r.stderr }));
	check('親が居る回の終了コードと失敗の記録は、今までどおり', r.status === 1 && times.failed?.length === 1 && read('_run-all-failures.jsonl').includes('bad') && !read('_run-all-failures.jsonl').includes('interrupted'), JSON.stringify({ status: r.status, times, rows: read('_run-all-failures.jsonl') }));
	check('所要時間の記録に、起動の時間と倍率が残る', JSON.stringify(times.startupMs) === '[45,60,50]' && times.timeFactor === 2, JSON.stringify(times));
	check('起動の時間は、親では測らず、本体で 1 回だけ測る', read('measured.txt') === 'x', read('measured.txt'));
	const again = spawnSync('powershell', args('-IfChanged'), { env, encoding: 'utf8', timeout: 60000 });
	check('更新が無ければ、流さない (今までどおり)', again.status === 0 && read('after-ran.txt') === 'x', JSON.stringify({ status: again.status, out: again.stdout }));
	check('流さない回は、起動の時間も測らない', read('measured.txt') === 'x', read('measured.txt'));
}

// 3. 手で流す回は、見張らない。前の回の番号が窓の環境変数に残っていて、その相手が居なくなっても、最後まで流れる
{
	for (const f of ['wait-started.txt', 'after-ran.txt', 'go.txt', '_run-all-progress.json']) fs.rmSync(at(f), { force: true });
	// 起動した側: 本体を起こして、すぐ終わる
	const launcher = "$env:RUN_ALL_TESTS_PARENT = [string]$PID; Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File \"" + at('run-all-tests.ps1') + "\"'";
	spawnSync('powershell', ['-NoProfile', '-Command', launcher], { env, stdio: 'ignore', timeout: 60000 });
	await until(() => read('wait-started.txt') !== '', 60000);
	const body = Number(/"pid":\s*(\d+)/.exec(read('_run-all-progress.json'))?.[1] ?? 0);
	fs.writeFileSync(at('go.txt'), '', 'utf8');
	await until(() => body > 0 && !alive(body), 60000);
	check('手で流す回は、見張る番号が残っていて、その相手が居なくなっても、最後まで流れる', body > 0 && read('after-ran.txt') === 'x' && !read('_run-all-failures.jsonl').includes('interrupted'), JSON.stringify({ body, after: read('after-ran.txt') }));
	if (body > 0 && alive(body)) process.kill(body);
}

removeDirRetry(work);
console.log('');
console.log(fail === 0 ? '=== ' + pass + ' 件すべて成功 ===' : '=== ' + fail + ' 件失敗 (成功 ' + pass + ' 件) ===');
process.exit(fail === 0 ? 0 : 1);
