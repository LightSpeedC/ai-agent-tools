/*
	issue を同じプロセスで呼ぶ部品 (issue-in-process.ts) の試験 (i261226-01 の 362-A)。

	- 守り: 試験の置き場の外を向いたら、呼ばずに止まる。12/30 に、試作が本物の課題に偽の課題を 10 件作った形も入れる
	- 戻し: 作業フォルダ ・ 環境変数 ・ 引数 ・ 出力の口が、例外のときも元へ戻る。途中の process.exit を見逃さない
	- 同じ動き: 子で起こしたときと、終了コード ・ 出力 ・ 番号の予約の場所 (from ・ root) が同じ
	本物の課題には書かない。守りの試験は、呼んでよいかの判定だけを呼び、issue は起こさない。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertInPlace, assertSwapped, issueInProcess, withSwapped, type Env, type Result } from './issue-in-process.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-in-process-tests');
const main = path.join(root, 'src', 'issue', 'main.ts');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}
/** 例外の文。投げなければ空 */
function thrown(fn: () => unknown): string {
	try { fn(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

function project(name: string): string {
	const dir = path.join(work, name);
	fs.mkdirSync(path.join(dir, 'notes', '40_issues', 'items', 'todo'), { recursive: true });
	fs.writeFileSync(path.join(dir, 'notes', '40_issues', 'items', 'project-uuid.txt'), `schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: ${name}\n`);
	return dir;
}

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
const dir = project('p');
const bare = path.join(work, 'bare');
fs.mkdirSync(bare);
const env: Env = { ...process.env, AI_AGENT_TOOLS_NUMBERS_DIR: path.join(work, '_numbers'), ISSUE_TEST_TODAY: '2026-11-05', ISSUE_TEST_NOW: '2026-11-05 10:00' };

console.log('--- 呼ぶ前の守り');
{
	const guard = (args: string[], cwd: string, over: Env = {}): string => thrown(() => assertInPlace(work, args, cwd, { ...env, ...over }));
	check('置き場の中のプロジェクトを、作業フォルダでも --root でも指せる', guard(['list'], dir) === '' && guard(['list'], path.join(dir, 'notes')) === '' && guard(['list', '--root', dir], work) === '', guard(['list'], dir) + guard(['list', '--root', dir], work));
	check('まだ無いフォルダも、置き場の中なら --root で指せる', guard(['init', '--root', path.join(work, 'ghost')], work) === '');
	check('作業フォルダが置き場の外なら、--root が正しくても止まる', guard(['list', '--root', dir], root).includes('作業フォルダ'), guard(['list', '--root', dir], root));
	check('作業フォルダが、置き場と名前の頭が同じだけの別のフォルダなら止まる', guard(['list', '--root', dir], work + '-other').includes('作業フォルダ'));
	check('課題の置き場が無いフォルダから --root なしで呼ぶと、親をたどって外へ出るので止まる (12/30 の形)', guard(['new', '--title', '題', '--group', 'g'], bare).includes('親をたどった先'), guard(['new'], bare));
	check('--root の先が置き場の外なら止まる', guard(['list', '--root', root], dir).includes('--root の先'));
	check('相対の --root は、作業フォルダから解いて見る', guard(['list', '--root', '../../..'], dir).includes('--root の先') && guard(['list', '--root', '.'], dir) === '');
	check('--root を 2 つ渡して、片方が外なら止まる', guard(['list', '--root', dir, '--root', root], dir).includes('--root の先'));
	check('番号の予約の置き場が外なら止まる', guard(['list'], dir, { AI_AGENT_TOOLS_NUMBERS_DIR: path.join(root, 'numbers') }).includes('番号の予約の置き場が'));
	check('番号の予約の置き場も、日付の固定も無ければ止まる', guard(['list'], dir, { AI_AGENT_TOOLS_NUMBERS_DIR: '', ISSUE_TEST_TODAY: undefined }).includes('指定が無い'));
	check('番号の予約の置き場が無くても、日付の固定があれば通る (予約はプロジェクトの中に入る)', guard(['list'], dir, { AI_AGENT_TOOLS_NUMBERS_DIR: undefined }) === '');
	check('試験中の印が無ければ止まる', guard(['list'], dir, { AI_AGENT_TOOLS_TESTING: undefined }).includes('印が無い'));
	const before = fs.readdirSync(work).sort().join();
	const message = thrown(() => issueInProcess(work, ['new', '--title', '題', '--group', 'g', '--root', path.join(work, '..', 'issue-in-process-outside')], dir, env));
	check('外れたら、issue を呼ばない (何も作らない)', message.includes('呼ばずに止めた') && fs.readdirSync(work).sort().join() === before && !fs.existsSync(path.join(work, '..', 'issue-in-process-outside')), message);
}

console.log('--- 呼ぶ直前の確かめ (替えたつもりで替わっていないとき)');
{
	// 判定の関数だけを呼ぶ。issue は起こさず、どこにも書かない
	const now: Env = { ...process.env };
	const swapped = (cwd: string, over: Env = {}): string => thrown(() => assertSwapped(cwd, { ...now, ...over }));
	check('いまの作業フォルダと環境変数が、渡したものと同じなら通る', swapped(process.cwd()) === '', swapped(process.cwd()));
	check('作業フォルダが、渡したものと違えば止まる', swapped(dir).includes('作業フォルダが、渡したものに替わっていない'), swapped(dir));
	for (const name of ['AI_AGENT_TOOLS_TESTING', 'AI_AGENT_TOOLS_NUMBERS_DIR', 'ISSUE_TEST_TODAY']) {
		check(`${name} が、渡したものと違えば止まり、名前を出す`, swapped(process.cwd(), { [name]: 'ちがう値' }).includes(name), swapped(process.cwd(), { [name]: 'ちがう値' }));
	}
	check('書く先に関わらない環境変数の違いでは止まらない', swapped(process.cwd(), { ISSUE_IN_PROCESS_ONLY_INSIDE: 'x' }) === '');
	const ghost = path.join(work, 'no-such-folder');
	const before = process.cwd();
	let called = false;
	const message = thrown(() => withSwapped([], ghost, env, () => { called = true; return 0; }));
	check('作業フォルダへ移れなければ、中身を呼ばずに例外にし、元へ戻す', message !== '' && !called && process.cwd() === before, message);
	check('替えた後は、呼ぶ中で確かめても通る', withSwapped([], dir, env, () => { assertSwapped(dir, env); return 0; }).code === 0);
}

console.log('--- 呼んだ後の戻し');
{
	const state = (): string => JSON.stringify([process.cwd(), process.argv, Object.entries(process.env).sort()]);
	const faces = [process.exit, console.log, console.error, process.stdout.write, process.stderr.write];
	const sameFaces = (): boolean => [process.exit, console.log, console.error, process.stdout.write, process.stderr.write].every((f, i) => f === faces[i]);
	const before = state();
	const inner: Env = { ...env, ISSUE_IN_PROCESS_ONLY_INSIDE: 'x', ISSUE_TEST_NOW: undefined };
	let seen = '';
	const r = withSwapped(['a', 'b'], dir, inner, (args) => {
		seen = [process.cwd() === dir, args.join(), process.argv.slice(2).join(), process.env.ISSUE_IN_PROCESS_ONLY_INSIDE, String(process.env.ISSUE_TEST_NOW)].join(' ');
		console.log('出 %s', 1);
		console.error('誤');
		process.stdout.write('書\n');
		process.stderr.write(Buffer.from('字'));
		return 5;
	});
	check('呼ぶ間は、作業フォルダ ・ 引数 ・ 環境変数が、渡したものになる', seen === 'true a,b a,b x undefined', seen);
	check('終了コードと、標準出力 ・ 標準エラーを分けて返す', r.code === 5 && r.out === '出 1\n書' && r.err === '誤\n字', JSON.stringify(r));
	check('終わったら、元へ戻る', state() === before && sameFaces());
	// issue は、git を env を渡さずに起こす。替えた環境変数と作業フォルダが、その子に届かないと、git を使う試験の意味が変わる
	const grandchild = (): string => {
		const c = spawnSync(process.execPath, ['-e', "console.log(JSON.stringify([process.env.ISSUE_IN_PROCESS_ONLY_INSIDE ?? null, process.env.ISSUE_TEST_NOW ?? null, process.cwd()]))"], { encoding: 'utf8', timeout: 60000 });
		return (c.stdout ?? '').trim();
	};
	const g = withSwapped([], dir, { ...inner, ISSUE_TEST_NOW: undefined }, () => { console.log(grandchild()); return 0; }).out;
	check('呼ぶ間に足した ・ 消した環境変数と作業フォルダが、env を渡さずに起こした子にも届く', g === JSON.stringify(['x', null, dir]), g);
	const after = withSwapped([], dir, { ...inner, ISSUE_IN_PROCESS_ONLY_INSIDE: undefined, ISSUE_TEST_NOW: '2026-11-06 10:00' }, () => { console.log(grandchild()); return 0; }).out;
	check('続けて呼んでも、前の回の環境変数が、その子に残らない', after === JSON.stringify([null, '2026-11-06 10:00', dir]), after);
	const message = thrown(() => withSwapped([], dir, inner, () => { throw new TypeError('予期しない'); }));
	check('予期しない例外は、終了コードに読み替えずに投げ、元へ戻す', message === '予期しない' && state() === before && sameFaces(), message);
	const exited = thrown(() => withSwapped([], dir, inner, () => { process.exit(0); }));
	check('process.exit を呼べば、試験のプロセスを終わらせずに例外にする', exited.includes('process.exit') && sameFaces(), exited);
	const caught = thrown(() => withSwapped([], dir, inner, () => { try { process.exit(0); } catch { /* 途中で捕まえる */ } return 0; }));
	check('process.exit の例外を途中の catch が捕まえても、見逃さない', caught.includes('process.exit') && sameFaces(), caught);
}

console.log('--- 子で起こしたときと同じ');
{
	/** 予約の中身 (from ・ root など)。取った時刻だけ除く */
	const reserved = (numbers: string): string => (fs.readdirSync(numbers, { recursive: true }) as string[]).filter((f) => f.endsWith('.json')).sort()
		.map((f) => f + ' ' + JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(numbers, f), 'utf8')), reserved: '' })).join('\n');
	const ops: string[][] = [
		['new', '--title', '題', '--group', 'g', '--body', '本文\n\n## やること\n- [未] 一'],
		['choice', 'next'],
		['list', '--json'],
		['set', 'i261105-01', '--state', '済'],
		['show', 'i261105-99'],
		['nothing'],
		['check'],
	];
	const outputs: string[] = [];
	const places: string[] = [];
	// 同じプロジェクトで 2 度流す。場所が同じなので、出力も予約の場所も、そのまま比べられる
	for (const way of ['子', '同じプロセス']) {
		fs.rmSync(path.join(work, 'same'), { recursive: true, force: true });
		const same = project('same');
		const numbers = path.join(same, '_numbers');
		const e: Env = { ...env, AI_AGENT_TOOLS_NUMBERS_DIR: numbers };
		outputs.push(JSON.stringify(ops.map((args): Result => {
			if (way === '同じプロセス') return issueInProcess(work, args, same, e);
			const c = spawnSync(process.execPath, [main, ...args], { cwd: same, env: e as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60000 });
			return { code: c.status ?? -1, out: c.stdout.trim(), err: c.stderr.trim() };
		})));
		places.push(reserved(numbers));
	}
	const codes = (JSON.parse(outputs[0]) as Result[]).map((r) => r.code).join();
	check('終了コード ・ 標準出力 ・ 標準エラーが同じ (成功 ・ 失敗 1 ・ 引数の誤り 5 を含む)', outputs[0] === outputs[1] && codes === '0,0,0,1,1,5,0', codes + '\n' + outputs.join('\n'));
	check('番号の予約の場所 (from ・ root) が同じ', places[0] === places[1] && places[0].includes('"from":' + JSON.stringify(path.join(work, 'same'))), places.join('\n'));
}

fs.rmSync(work, { recursive: true, force: true });
console.log('');
console.log(`=== issue を同じプロセスで呼ぶ部品: ${pass} 件成功 ・ ${fail} 件失敗 ===`);
process.exit(fail === 0 ? 0 : 1);
