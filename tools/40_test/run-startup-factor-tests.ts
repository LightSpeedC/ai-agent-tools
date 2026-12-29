/*
	起動の時間から倍率を決め、試験の上限と待ちを延ばす部品 (startup-factor.ps1 ・ suite-runner.ps1) の試験 (i261226-01 の決定 341-A)。

	PC が遅いと、道具は正しくても、試験が時間の上限だけで落ちた (12/27 の夜に 4 本)。
	・遅い PC では上限が延び、速い PC では今の上限より短くならない
	・延ばす幅に上の限りがある (固まった試験を、いつまでも待たない)
	・倍率は、試験の子に届き、流し終わった後の窓に残らない
	を見る。

	置き場は tmp/。本物の一括実行は流さない。bun でも node でも走る。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, '..', '..', 'tmp', 'startup-factor-tests-' + process.pid);

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + '  ' + detail); }
}
const q = (s: string): string => "'" + s.replace(/'/g, "''") + "'";

/** 部品を取り込んで body を流し、$result を JSON で受け取る */
function run<T>(name: string, body: string[], env: NodeJS.ProcessEnv = process.env): { got: T | null; detail: string } {
	const script = path.join(work, name + '.ps1');
	const file = path.join(work, name + '.json');
	const lines = [
		"$ErrorActionPreference = 'Stop'",
		'$failed = @()',
		'$Times = [ordered]@{}',
		'$DefaultTimeoutSec = 120',
		'$Invoke = ' + q(path.join(work, 'fake-invoke.ps1')),
		'function Write-Progress-File([string]$current) { }',
		'. ' + q(path.join(here, 'suite-runner.ps1')),
		...body,
		'[System.IO.File]::WriteAllText(' + q(file) + ', (ConvertTo-Json $result -Depth 5))',
	];
	fs.writeFileSync(script, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
	const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', timeout: 120000, env });
	const detail = JSON.stringify({ status: r.status, out: r.stdout, err: r.stderr });
	return { got: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as T : null, detail };
}

fs.mkdirSync(work, { recursive: true });
// 上限付きの起動の代役。渡された上限と、子に見える倍率を残すだけ
fs.writeFileSync(path.join(work, 'fake-invoke.ps1'), '\ufeff' + [
	'param([string]$FilePath, [string]$ArgumentLine, [int]$TimeoutSec, [string]$Name)',
	'[System.IO.File]::AppendAllText((Join-Path $PSScriptRoot ($FilePath + ".txt")), ("$TimeoutSec " + $env:RUN_ALL_TESTS_TIME_FACTOR + "`n"))',
	'exit 0',
].join('\r\n') + '\r\n', 'utf8');
const seen = (name: string): string => { try { return fs.readFileSync(path.join(work, name + '.txt'), 'utf8').trim(); } catch { return ''; } };

console.log('');
console.log('=== 起動の時間と倍率の試験 ===');

// 1. 倍率の計算。期待値は、基準 30 ms ・ 0.1 刻みの切り上げ ・ 1 以上 4 以下から手で計算した
{
	const cases: [string, string, number][] = [
		['速い PC は 1 (今の上限より短くしない)', '@(10, 12, 11)', 1],
		['基準ちょうどは 1', '@(30, 30, 30)', 1],
		['組の中央値のうち、いちばん大きいもので決める', '@(48, 28, 29)', 1.6],
		['0.1 刻みで切り上げる', '@(61, 40, 40)', 2.1],
		['割り切れる値を、切り上げで増やさない', '@(66)', 2.2],
		['遅い PC でも、4 を超えない', '@(905, 100, 100)', 4],
		['測れなければ 1', '@()', 1],
	];
	const r = run<number[]>('calc', ['$result = @(' + cases.map((c) => '(Get-TimeFactor ' + c[1] + ')').join(', ') + ')']);
	cases.forEach((c, i) => check(c[0] + ': ' + c[1] + ' → ' + c[2], r.got?.[i] === c[2], JSON.stringify(r.got?.[i]) + ' ' + (r.got ? '' : r.detail)));
}

// 2. 測る。3 組の中央値が、正の数で返る
{
	const r = run<{ ms: number[]; few: number[] }>('measure', ['$result = @{ ms = @(Measure-StartupMs -Count 3 -BudgetSec 100); few = @(Measure-StartupMs -BudgetSec 0) }']);
	check('3 組の中央値を返す', r.got?.ms.length === 3 && r.got.ms.every((v) => v > 0), r.detail + JSON.stringify(r.got));
	check('時間の限りを過ぎたら、そこまでの分 (1 組) で終える', r.got?.few.length === 1, JSON.stringify(r.got));
}

// 3. 上限が延び、倍率が子に届く
{
	const r = run<{ inWindow: string | null }>('limit', [
		"Invoke-Suite @{ Name = 'a' } 'before' '' 'a'",
		'$TimeFactor = 2.5',
		"Invoke-Suite @{ Name = 'b' } 'default' '' 'b'",
		"Invoke-Suite @{ Name = 'c'; TimeoutSec = 301 } 'own' '' 'c'",
		"$Invoke = 'nothing-to-run.ps1'",
		"Invoke-Suite @{ Name = 'd' } 'broken' '' 'd'",
		'$result = @{ inWindow = $env:RUN_ALL_TESTS_TIME_FACTOR }',
	], { ...process.env, RUN_ALL_TESTS_TIME_FACTOR: '3' });
	check('既定の上限が延びる (120 秒 × 2.5)', seen('default').startsWith('300 '), seen('default') + r.detail);
	check('個別の上限も延び、秒に切り上げる (301 秒 × 2.5)', seen('own').startsWith('753 '), seen('own'));
	check('倍率が試験の子に届く', seen('default') === '300 2.5', seen('default'));
	check('倍率を決める前は、今までの上限のまま (窓に残った値を使わない)', seen('before') === '120 1', seen('before'));
	check('起動に失敗しても、終わったら環境変数が窓に残らない', r.got !== null && !r.got.inWindow, r.detail + JSON.stringify(r.got));
}

// 4. 失敗した回の記録に、倍率が残る
{
	const file = path.join(work, 'failures.jsonl');
	run('record', ['$TimeFactor = 2.5', 'Add-FailureRecord ' + q(file) + " '2026-01-01 03:00' 'aaa' @('x')", '$result = 1']);
	const row = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as { timeFactor?: number } : {};
	check('失敗した回の行に、倍率が残る', row.timeFactor === 2.5, JSON.stringify(row));
}

// 5. 負荷の記録は、夜のタスクの上限 (6 時間。決定 362-C) と、その後に流し終える 1 本 (最長 1 時間) より先に切れない
{
	const src = fs.readFileSync(path.join(here, 'load-recorder.ps1'), 'utf8');
	const hours = Number(/\$MaxHours = (\d+)/.exec(src)?.[1] ?? 0);
	check('負荷の記録の終わりが、夜のタスクの上限の 6 時間 ＋ 1 時間より長い', hours > 7, String(hours));
}

removeDirRetry(work);
console.log('');
console.log(fail === 0 ? '=== ' + pass + ' 件すべて成功 ===' : '=== ' + fail + ' 件失敗 (成功 ' + pass + ' 件) ===');
process.exit(fail === 0 ? 0 : 1);
