/*
	一括実行の部品 (suite-runner.ps1) の試験。

	・1 本の起動に失敗しても (exe が無い等)、失敗と記録して、残りを続ける (i261221-01 の決定 324-A)。
	  Start-Process の失敗は終了エラーになり、囲まないと一括実行ごと止まる
	・失敗した回は、失敗の名前と commit を 1 つのファイルに足していく (i261119-01 の決定 329-A)。
	  _run-all-times.json は回ごとに上書きするので、前の失敗が残らない

	本物の試験は流さない。眠らない node だけを起動する。bun でも node でも走る。
*/
import './test-mark.ts';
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
function run(body: string, shell = 'powershell'): { code: number; out: string } {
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
	const r = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', timeout: 90000 });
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

// 本物の番号の置き場の前後を比べる (i261227-01 の決定 371-A) と、子へ渡す印 (370-A)。置き場は tmp/ の下の代役
{
	const numbers = path.join(work, 'numbers');
	const result = path.join(work, 'guard.json');
	const repo = path.resolve(here, '..', '..');
	const mine = path.join(repo, 'tmp', 'どこか');
	const key = (name: string): string => path.join(numbers, name);
	fs.mkdirSync(path.join(key('old'), 'choices', '1'), { recursive: true });
	fs.writeFileSync(path.join(key('old'), 'choices', '1', 'info.json'), JSON.stringify({ from: mine }));
	/** 予約を 1 つ足す試験の代役。remove があれば、同じ数だけ消す */
	const writer = (name: string, dir: string, json: string | null, more = ''): string => {
		const f = path.join(work, name + '.mjs');
		fs.writeFileSync(f, [
			"import fs from 'node:fs';",
			'fs.mkdirSync(' + JSON.stringify(dir) + ', { recursive: true });',
			json === null ? '' : 'fs.writeFileSync(' + JSON.stringify(path.join(dir, ['ids', 'choices', 'ranges'].some((k) => dir.includes(k)) ?'info.json' : 'key.json')) + ', ' + JSON.stringify(json) + ');',
			more,
		].join('\n'), 'utf8');
		return f;
	};
	const J = (o: object): string => JSON.stringify(o);
	const cases: [string, string][] = [
		['from', writer('from', path.join(key('a'), 'ids', 'i1'), J({ from: mine, title: '日本語の題' }))],
		['root', writer('root', path.join(key('b'), 'ids', 'i1'), J({ from: 'D:\\dummy', root: mine.replace(/\\/g, '/').toUpperCase() }))],
		['range', writer('range', path.join(key('l'), 'ranges', '530-539'), J({ from: mine }))],
		['key', writer('key', key('c'), J({ root: mine }))],
		['swap', writer('swap', path.join(key('d'), 'choices', '2'), J({ from: mine }), 'fs.rmSync(' + JSON.stringify(path.join(key('old'), 'choices', '1')) + ', { recursive: true });')],
		['other', writer('other', path.join(key('e'), 'ids', 'i1'), J({ from: 'D:\\other-place\\tmp\\x', root: 'D:\\other-place' }))],
		['subst', writer('subst', path.join(key('i'), 'ids', 'i1'), J({ from: 'Q:\\' + path.basename(repo) + '\\tmp\\x' }))],
		['renamed', writer('renamed', path.join(key('j'), 'ids', 'i1'), J({ from: mine, reserved: '2026-01-01T00:00:00.000Z' }))],
		['now', writer('now', path.join(key('k'), 'ids', 'i1'), J({ from: mine, reserved: new Date(Date.now() + 3600000).toISOString() }))],
		['tmp2', writer('tmp2', path.join(key('f'), 'ids', 'i1'), J({ from: path.join(repo, 'tmp2') }))],
		['noinfo', writer('noinfo', path.join(key('g'), 'ids', 'i1'), null)],
		['both', writer('both', path.join(key('h'), 'ids', 'i1'), J({ from: mine }), 'process.exit(3);')],
		['quiet', writer('quiet', path.join(work, 'elsewhere'), null)],
	];
	const seen = path.join(work, 'seen.json');
	const show = path.join(work, 'show.mjs');
	fs.writeFileSync(show, "import fs from 'node:fs';\nfs.writeFileSync(" + JSON.stringify(seen) + ', JSON.stringify([process.env.AI_AGENT_TOOLS_TESTING ?? null, process.env.AI_AGENT_TOOLS_NUMBERS_DIR ?? null, process.env.UI_LOCK_DIR ?? null]));\n');
	const node = q(process.execPath);
	const r = run([
		"$script:SubstMap = @{ 'q:' = " + q(path.dirname(repo)) + ' }',
		'$env:AI_AGENT_TOOLS_NUMBERS_DIR = ' + q(numbers),
		"$env:UI_LOCK_DIR = 'x'",
		'$env:AI_AGENT_TOOLS_TESTING = $null',
		'$env:ISSUE_TEST_TODAY = $null',
		...cases.map(([name, f]) => "Invoke-Suite @{ Name = 'g' } " + node + ' ' + q(f) + ' ' + q(name)),
		"Invoke-Suite @{ Name = 'g' } " + node + ' ' + q(show) + " 'show'",
		'$left = @([string]$env:AI_AGENT_TOOLS_TESTING, $env:AI_AGENT_TOOLS_NUMBERS_DIR, $env:UI_LOCK_DIR)',
		"$env:AI_AGENT_TOOLS_NUMBERS_DIR = " + q(path.join(work, 'nothing')),
		"Invoke-Suite @{ Name = 'g' } " + node + ' ' + q(show) + " 'nodir'",
		'[System.IO.File]::WriteAllText(' + q(result) + ', (@{ failed = @($failed); times = @($Times.Keys); left = $left } | ConvertTo-Json))',
	].join('\r\n'));
	const got = fs.existsSync(result) ? JSON.parse(fs.readFileSync(result, 'utf8')) as { failed: string[]; times: string[]; left: string[] } : { failed: [], times: [], left: [] };
	const wrote = (name: string): boolean => got.failed.includes(name + ' (本物の番号の置き場に書いた)');
	const detail = JSON.stringify({ got, r });
	check('このプロジェクトの tmp/ から予約が増えたら (from)、その試験を不合格にする', wrote('from'), detail);
	check('root が tmp/ の下でも不合格にする (区切りと大小は区別しない)', wrote('root'), detail);
	check('番号の範囲の予約 (ranges/) が増えたときも不合格にする', wrote('range'), detail);
	check('予約の無いキーのフォルダも、key.json の root が tmp/ の下なら不合格にする', wrote('key'), detail);
	check('同じ数だけ消えていても、増えた分を見つける', wrote('swap'), detail);
	check('ほかの場所からの予約は、不合格にせず表示する', !wrote('other') && r.out.includes('D:\\other-place'), detail);
	check('subst のドライブからの分も、実体の場所で見分ける', wrote('subst'), detail);
	check('試験より前に取った予約 (キーの名前の付け直しで増えて見える分) は、不合格にしない', !wrote('renamed') && got.times.includes('renamed'), detail);
	check('試験の間に取った予約は、時刻があっても不合格にする', wrote('now'), detail);
	check('tmp2 を tmp/ の下とみなさない', !wrote('tmp2') && got.times.includes('tmp2'), detail);
	check('info.json の無い予約は、不合格にせず ⚠️ で知らせる', !wrote('noinfo') && /⚠️.*noinfo/.test(r.out), detail);
	check('試験の失敗と重なったら、両方を一覧に足す', got.failed.includes('both') && wrote('both'), detail);
	check('何も書かない試験は、不合格にしない', !got.failed.some((f) => f.startsWith('quiet')), detail);
	check('置き場が無くても、残りを続ける', got.times.includes('nodir') && !got.failed.some((f) => f.startsWith('nodir')), detail);
	check('子に印を渡し、置き場の指定は渡さない', fs.existsSync(seen) && fs.readFileSync(seen, 'utf8') === '["1",null,null]', fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8') : '記録なし');
	// 空の値で残すと、issue の予約の置き場などが変わる (pwsh 7 は、.NET のメソッドに渡した $null を空の値として入れる)
	for (const shell of ['powershell', 'pwsh']) {
		if (spawnSync(shell, ['-NoProfile', '-Command', 'exit 0'], { encoding: 'utf8', timeout: 60000 }).status !== 0) { console.log('  ⬜ ' + shell + ' が無いので、印を残さないことを確かめていない'); continue; }
		const file = path.join(work, 'left-' + shell + '.json');
		const x = run([
			"foreach ($n in 'AI_AGENT_TOOLS_TESTING', 'ISSUE_TEST_TODAY', 'AI_AGENT_TOOLS_NUMBERS_DIR') { Remove-Item -LiteralPath ('Env:' + $n) -ErrorAction SilentlyContinue }",
			'$env:AI_AGENT_TOOLS_NUMBERS_DIR = ' + q(path.join(work, 'nothing')),
			"$env:UI_LOCK_DIR = 'x'",
			"Invoke-Suite @{ Name = 'g' } " + node + ' ' + q(show) + " 'ok'",
			"Invoke-Suite @{ Name = 'g' } " + q(path.join(work, 'nothing.exe')) + " '' 'broken'",
			'[System.IO.File]::WriteAllText(' + q(file) + ", (@((Test-Path Env:AI_AGENT_TOOLS_TESTING), (Test-Path Env:ISSUE_TEST_TODAY), $env:UI_LOCK_DIR) | ConvertTo-Json -Compress))",
		].join('\r\n'), shell);
		const left = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '記録なし';
		check(shell + ': もともと無かった変数を、空の値でも残さない (起動に失敗した後も)', left === '[false,false,"x"]', left + ' ' + x.out.slice(-500));
	}
	check('終わったら、印と置き場の指定を元の値へ戻す', JSON.stringify(got.left) === JSON.stringify(['', numbers, 'x']), detail);
}

removeDirRetry(work);
console.log('');
console.log(fail === 0 ? '=== ' + pass + ' 件すべて成功 ===' : '=== ' + fail + ' 件失敗 (成功 ' + pass + ' 件) ===');
process.exit(fail === 0 ? 0 : 1);
