/*
	一括実行の部品 (suite-runner.ps1) の試験。

	・1 本の起動に失敗しても (exe が無い等)、失敗と記録して、残りを続ける (i261221-01 の決定 324-A)。
	  Start-Process の失敗は終了エラーになり、囲まないと一括実行ごと止まる
	・失敗した回は、失敗の名前と commit を 1 つのファイルに足していく (i261119-01 の決定 329-A)。
	  _run-all-times.json は回ごとに上書きするので、前の失敗が残らない

	本物の試験は流さない。眠らない node だけを起動する。bun でも node でも走る。
*/
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, '..', '..', 'tmp', 'suite-runner-tests-' + process.pid);

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + '  ' + detail); }
}

const q = (s: string): string => "'" + s.replace(/'/g, "''") + "'";

/** run-all-tests.ps1 と同じ変数を置いて部品を取り込み、body を流す */
function run(body: string): { code: number; out: string } {
	const script = path.join(work, 'driver.ps1');
	const lines = [
		"$ErrorActionPreference = 'Stop'",
		'$failed = @()',
		'$Times = [ordered]@{}',
		'$DefaultTimeoutSec = 20',
		'$Invoke = ' + q(path.join(here, 'invoke-with-timeout.ps1')),
		'function Write-Progress-File([string]$current) { }',
		'. ' + q(path.join(here, 'suite-runner.ps1')),
		body,
	];
	fs.writeFileSync(script, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
	const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

fs.mkdirSync(work, { recursive: true });
console.log('');
console.log('=== 一括実行の部品の試験 ===');

{
	const result = path.join(work, 'result.json');
	const good = path.join(work, 'good.mjs');
	const bad = path.join(work, 'bad.mjs');
	fs.writeFileSync(good, '', 'utf8');
	fs.writeFileSync(bad, 'process.exit(3);\n', 'utf8');
	const node = q(process.execPath);
	const r = run([
		"Invoke-Suite @{ Name = 'a' } " + q(path.join(work, 'nothing.exe')) + " '' 'broken'",
		"Invoke-Suite @{ Name = 'b' } " + node + ' ' + q(good) + " 'good'",
		"Invoke-Suite @{ Name = 'c' } " + node + ' ' + q(bad) + " 'bad'",
		'[System.IO.File]::WriteAllText(' + q(result) + ', (@{ failed = @($failed); times = @($Times.Keys) } | ConvertTo-Json))',
	].join('\r\n'));
	const got = fs.existsSync(result) ? JSON.parse(fs.readFileSync(result, 'utf8')) as { failed: string[]; times: string[] } : { failed: [], times: [] };
	check('1 本の起動に失敗しても、残りを続ける', r.code === 0 && got.times.includes('good') && got.times.includes('bad'), JSON.stringify({ r, got }));
	check('起動に失敗した 1 本を、失敗の一覧に足す', got.failed.some((f) => f.includes('broken')), JSON.stringify(got));
	check('終了コードが 0 でない 1 本も、失敗の一覧に足す', got.failed.includes('bad'), JSON.stringify(got));
	check('成功した 1 本は、失敗の一覧に入らない', got.times.includes('good') && !got.failed.includes('good'), JSON.stringify(got));
}

{
	const file = path.join(work, 'failures.jsonl');
	const r = run([
		'Add-FailureRecord ' + q(file) + " '2026-01-01 03:00' 'aaa' @('x')",
		'Add-FailureRecord ' + q(file) + " '2026-01-02 03:00' 'bbb' @('y', 'z')",
		'Add-FailureRecord ' + q(file) + " '2026-01-03 03:00' 'ccc' @()",
	].join('\r\n'));
	const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l) as { finished: string; commit: string; failed: string[] }) : [];
	check('失敗した回を、上書きせずに足す', rows.length === 2, JSON.stringify({ r, rows }));
	check('失敗の名前と commit が残る', rows[0]?.commit === 'aaa' && rows[0]?.failed?.[0] === 'x' && rows[1]?.failed?.length === 2, JSON.stringify(rows));
	check('どの PC の回かが分かるよう、ホスト名が残る', rows.length > 0 && rows.every((x) => (x as { host?: string }).host === os.hostname()), JSON.stringify(rows));
	check('失敗が無い回は足さない', rows.length > 0 && !rows.some((x) => x.commit === 'ccc'), JSON.stringify(rows));
}

removeDirRetry(work);
console.log('');
console.log(fail === 0 ? '=== ' + pass + ' 件すべて成功 ===' : '=== ' + fail + ' 件失敗 (成功 ' + pass + ' 件) ===');
process.exit(fail === 0 ? 0 : 1);
