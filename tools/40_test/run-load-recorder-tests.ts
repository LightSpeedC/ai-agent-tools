/*
	試験の間の PC の負荷の記録 (load-recorder.ps1 ・ load-recorder-start.ps1) の試験 (i261221-01 の決定 337-A)。

	夜の全件がときどき遅くなる原因を調べるための記録なので、
	・遅い夜に何が動いていたかを読める値が残ること
	・記録が、試験の終わり方 ・ 終了コード ・ 出力を変えないこと
	・記録のプロセスが残らないこと (残ると、それ自体が負荷になる)
	を見る。

	置き場は tmp/。本物の _load-logs には触れない。止める相手は、この試験が起動した番号だけ。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, '..', '..', 'tmp', 'load-recorder-tests-' + process.pid);
const lib = path.join(here, 'load-recorder-start.ps1');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + '  ' + detail); }
}

const q = (s: string): string => "'" + s.replace(/'/g, "''") + "'";
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

type Row = Record<string, unknown> & { kind?: string; host?: string; current?: string | null; top?: { name: string; pid: number; cpu: number; test: boolean }[] };

function script(name: string, body: string[]): string {
	const file = path.join(work, name + '.ps1');
	fs.writeFileSync(file, '\ufeff' + ["$ErrorActionPreference = 'Stop'", '. ' + q(lib), ...body].join('\r\n') + '\r\n', 'utf8');
	return file;
}
const psArgs = (file: string): string[] => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file];

function rowsIn(dir: string): Row[] {
	if (!fs.existsSync(dir)) return [];
	const rows: Row[] = [];
	for (const f of fs.readdirSync(dir).filter((x) => /^load_.*\.jsonl$/.test(x))) {
		for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
			// 止めた瞬間の、半端な最後の行は許す
			try { if (line) rows.push(JSON.parse(line) as Row); } catch { /* 半端な行 */ }
		}
	}
	return rows;
}

fs.mkdirSync(work, { recursive: true });
console.log('');
console.log('=== 負荷の記録の試験 ===');

// 1. 値 ・ 終了コード ・ 後始末。親は exit 3 で終わる (一括実行が失敗で終わる形)
{
	const dir = path.join(work, 'logs1');
	const pidFile = path.join(work, 'pid1.txt');
	const progress = path.join(work, 'progress1.json');
	const busy = path.join(work, 'busy.mjs');
	// 固定の時間にせず、試験の負荷が記録に出るまで回す (PC が混んでいると、記録の始まりが遅れるため)。上限 60 秒
	fs.writeFileSync(busy, [
		"import fs from 'node:fs';",
		'const dir = ' + JSON.stringify(dir) + ';',
		'const t = Date.now();',
		'let next = 0;',
		'while (Date.now() - t < 60000) {',
		'	if (Date.now() < next) continue;',
		'	next = Date.now() + 500;',
		'	const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];',
		"	if (files.some((f) => /\"testCpu\":([1-9]\\d|\\d{3,})/.test(fs.readFileSync(dir + '/' + f, 'utf8')))) break;",
		'}',
	].join('\n') + '\n', 'utf8');
	const file = script('normal', [
		'[System.IO.File]::WriteAllText(' + q(progress) + ', (@{ pid = $PID; current = "試験の名前（bun）" } | ConvertTo-Json))',
		'$r = Start-LoadRecorder -LogDir ' + q(dir) + ' -ProgressFile ' + q(progress) + ' -IntervalSec 2',
		'[System.IO.File]::WriteAllText(' + q(pidFile) + ', [string]$r.Process.Id)',
		'try {',
		'	$busy = Start-Process -FilePath ' + q(process.execPath) + ' -ArgumentList ' + q('"' + busy + '"') + ' -NoNewWindow -PassThru',
		'	$busy.WaitForExit()',
		'	exit 3',
		'} finally { Stop-LoadRecorder $r }',
	]);
	const r = spawnSync('powershell', psArgs(file), { encoding: 'utf8', timeout: 100000 });
	const rows = rowsIn(dir);
	const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
	check('ファイル名に、日時とホスト名が入る', names.length === 1 && /^load_\d{4}-\d\d-\d\d_\d{6}_/.test(names[0]) && names[0].includes('_' + os.hostname() + '_') && /_\d+\.jsonl$/.test(names[0]), names.join(' '));
	const start = rows.find((x) => x.kind === 'start');
	const samples = rows.filter((x) => x.kind === 'sample');
	const last = samples[samples.length - 1];
	check('終了コードを変えない (exit 3 のまま)', r.status === 3, JSON.stringify({ status: r.status, out: r.stdout, err: r.stderr }));
	check('始めの行に、ホスト名と優先度が残る', start?.host === os.hostname() && typeof start?.priority === 'string', JSON.stringify(start));
	check('どの行にもホスト名が残る', samples.length > 0 && samples.every((x) => x.host === os.hostname()), JSON.stringify(samples[0]));
	check('いま流している試験の名前が、化けずに残る', samples.some((x) => x.current === '試験の名前（bun）'), JSON.stringify(last));
	for (const key of ['cpu', 'cpuPerf', 'memFreeMB', 'pagesPerSec', 'diskQueue', 'diskIdle', 'testCpu', 'selfCpu', 'otherCpu', 'gapSec', 'sampleSec']) {
		check('値が数で残る: ' + key, samples.some((x) => typeof x[key] === 'number'), JSON.stringify(last));
	}
	check('上位のプロセスは 5 つまでで、名前がある', samples.some((x) => (x.top?.length ?? 0) > 0) && samples.every((x) => (x.top?.length ?? 0) <= 5 && (x.top ?? []).every((t) => t.name.length > 0)), JSON.stringify(last));
	check('試験の子孫の CPU を、外の負荷と分けて数える', samples.some((x) => (x.testCpu as number) >= 10), JSON.stringify(samples));
	// 1 本のスレッドで回すだけなので、100 前後になる。単位を誤ると、桁が変わる
	const busyRows = samples.flatMap((x) => (x.top ?? []).filter((t) => t.test));
	check('CPU の % は、1 コアで 100 の単位になる', busyRows.length > 0 && busyRows.every((t) => t.cpu <= 150), JSON.stringify(busyRows));
	const pid = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : 0;
	check('終わったら、記録のプロセスが残らない', pid > 0 && !alive(pid), 'pid ' + pid);
}

// 2. 親が強制終了されたら、記録も自分で終わる。別の回の進み具合は使わない
{
	const dir = path.join(work, 'logs2');
	const pidFile = path.join(work, 'pid2.txt');
	const progress = path.join(work, 'progress2.json');
	fs.writeFileSync(progress, JSON.stringify({ pid: 1, current: '別の回' }), 'utf8');
	const file = script('killed', [
		'$r = Start-LoadRecorder -LogDir ' + q(dir) + ' -ProgressFile ' + q(progress) + ' -IntervalSec 1',
		'[System.IO.File]::WriteAllText(' + q(pidFile) + ', [string]$r.Process.Id)',
		'Start-Sleep -Seconds 60',
	]);
	const p = spawn('powershell', psArgs(file), { stdio: 'ignore' });
	for (let i = 0; i < 150 && !rowsIn(dir).some((x) => x.kind === 'sample'); i++) await sleep(200);
	const pid = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : 0;
	const before = pid > 0 && alive(pid);
	p.kill('SIGKILL');
	for (let i = 0; i < 75 && pid > 0 && alive(pid); i++) await sleep(200);
	check('親が強制終了されたら、記録も自分で終わる', before && !alive(pid), JSON.stringify({ pid, before }));
	const samples = rowsIn(dir).filter((x) => x.kind === 'sample');
	check('別の回の進み具合は、試験の名前に使わない', samples.length > 0 && samples.every((x) => x.current === null), JSON.stringify(samples[0]));
	if (pid > 0 && alive(pid)) process.kill(pid);
}

// 3. 呼び出し元の出力のパイプを持ち続けない (持つと、夜のログの読みが閉じない)
{
	const dir = path.join(work, 'logs3');
	const pidFile = path.join(work, 'pid3.txt');
	const file = script('pipe', [
		'$r = Start-LoadRecorder -LogDir ' + q(dir) + " -ProgressFile 'none.json' -IntervalSec 30 -ParentId " + process.pid,
		'[System.IO.File]::WriteAllText(' + q(pidFile) + ', [string]$r.Process.Id)',
	]);
	const p = spawn('powershell', psArgs(file), { stdio: ['ignore', 'pipe', 'pipe'] });
	p.stdout.resume();
	p.stderr.resume();
	const closed = await Promise.race([new Promise<boolean>((r) => p.on('close', () => r(true))), sleep(20000).then(() => false)]);
	const pid = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : 0;
	check('記録が動いたままでも、呼び出し元の出力は閉じる', closed && pid > 0 && alive(pid), JSON.stringify({ closed, pid }));
	if (pid > 0 && alive(pid)) process.kill(pid);
}

// 4. 記録を始められなくても、試験は続ける。古い記録だけを消す
{
	const blocked = path.join(work, 'blocked');
	fs.writeFileSync(blocked, '', 'utf8');
	const r = spawnSync('powershell', psArgs(script('blocked', [
		'$r = Start-LoadRecorder -LogDir ' + q(path.join(blocked, 'x')) + " -ProgressFile 'none.json'",
		'Stop-LoadRecorder $r',
		"Write-Output 'CONTINUED'",
		'exit 0',
	])), { encoding: 'utf8', timeout: 60000 });
	check('記録を始められなくても、続けて終了コードも変えない', r.status === 0 && r.stdout.includes('CONTINUED'), JSON.stringify({ status: r.status, out: r.stdout, err: r.stderr }));

	const dir = path.join(work, 'logs4');
	fs.mkdirSync(dir);
	const old = new Date(Date.now() - 31 * 86400000);
	for (const n of ['load_old.jsonl', 'other.jsonl', 'load_new.jsonl']) fs.writeFileSync(path.join(dir, n), '', 'utf8');
	for (const n of ['load_old.jsonl', 'other.jsonl']) fs.utimesSync(path.join(dir, n), old, old);
	spawnSync('powershell', psArgs(script('old', [
		'$r = Start-LoadRecorder -LogDir ' + q(dir) + " -ProgressFile 'none.json'",
		'Stop-LoadRecorder $r',
	])), { encoding: 'utf8', timeout: 60000 });
	const names = fs.readdirSync(dir);
	check('30 日を過ぎた記録だけを消す', !names.includes('load_old.jsonl') && names.includes('other.jsonl') && names.includes('load_new.jsonl'), names.join(' '));
}

// 5. 一括実行の中の位置。-List や「流さない」回、ログ用に流し直す前の親で始めると、余計な記録ができる
{
	const src = fs.readFileSync(path.join(here, 'run-all-tests.ps1'), 'utf8');
	const at = src.indexOf('Start-LoadRecorder');
	const before = ["run-with-log.ps1') -Script", 'if ($List)'].map((s) => src.indexOf(s));
	check('一括実行は、流すと決まった後に記録を始める', before.every((n) => n >= 0 && at > n), JSON.stringify({ at, before }));
	// これが無いと、流している試験の名前がずっと null になる
	check('一括実行は、進み具合に自分の番号を書く', /\$data = \[ordered\]@\{[^}]*\bpid = \$PID/.test(src), '');
	check('一括実行は、どう終わっても記録を止める (finally)', /finally\s*\{\s*Stop-LoadRecorder/.test(src), '');
	check('一括実行の始めの行に、ホスト名を出す', /'=== 開始 '.*Get-RecordHostName/.test(src), '');
	// 後だと、関数が無くて、一括実行が始めに止まる
	const loaded = src.indexOf("'suite-runner.ps1')");
	check('一括実行は、ホスト名を使う前に、部品を取り込む', loaded >= 0 && loaded < src.indexOf('Get-RecordHostName'), String(loaded));
	check('所要時間の記録に、ホスト名を足す', /\$record = .*host = /.test(src), '');
}

removeDirRetry(work);
console.log('');
console.log(fail === 0 ? '=== ' + pass + ' 件すべて成功 ===' : '=== ' + fail + ' 件失敗 (成功 ' + pass + ' 件) ===');
process.exit(fail === 0 ? 0 : 1);
