/*
	issue todo --add の文頭の状態の語と、検査 todo-log (経過の記録の警告) のテスト。課題 i261219-02 (file-manager の依頼 m261219-06)。
	期待値は、依頼の文から先に手で書いた (実装の出力から作っていない)。
	  --add "[未] x" → - [未] x ・ "[着手] x" → - [着手] x ・ "[済] x" → - [済] x ・ 語が無い文 → - [未] x
	  todo-log: やるこの行が [未] ・ [着手] で、字数が上限 (既定 200) を超え、日時 (yyyy-mm-dd ・ hh:mm) を含むと警告 (行番号を出す)。todo-long とは重ねない。
	本物のプロジェクトには触らない。tmp/ の下に、ケースごとの小さなプロジェクトを作り、終わったら消す。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-addlog-tests');
const main = path.join(root, 'src', 'issue', 'main.ts');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

const Items = 'notes/40_issues/items/';
function project(name: string, body: string): { dir: string; file: string } {
	const dir = path.join(work, name);
	fs.rmSync(dir, { recursive: true, force: true });
	const file = path.join(dir, ...(Items + 'doing/i261103-01-a.md').split('/'));
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(path.join(dir, ...(Items + 'project-uuid.txt').split('/')), `schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: ${name}\n`);
	fs.writeFileSync(file, `---\nschema: 1\nid: i261103-01\ntitle: 題\ngroup: g\ncreated: 2026-11-03\n---\n${body}`);
	return { dir, file };
}
type Result = { code: number; out: string; err: string };
function run(args: string[], dir: string): Result {
	const r = spawnSync(process.execPath, [main, ...args, '--root', dir], { cwd: dir, encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
const read = (file: string): string => fs.readFileSync(file, 'utf8');
const add = (text: string): string[] => ['todo', 'i261103-01', '--add', text];

console.log('--- --add: 文頭の状態の語を、状態として扱う');
{
	const { dir, file } = project('add', '\n## やること\n- [済] a\n');
	run(add('[未] b'), dir);
	run(add('[着手] c'), dir);
	run(add('[済] d'), dir);
	run(add('e'), dir);
	check('[未] ・ [着手] ・ [済] の語は、その状態の行として足す (二重印にしない)。語が無い文は [未]', read(file).endsWith('\n- [済] a\n- [未] b\n- [着手] c\n- [済] d\n- [未] e\n'), read(file));
	check('足した結果を check しても、todo-double が出ない', !run(['check'], dir).out.includes('todo-double'), run(['check'], dir).out);
	const before = read(file);
	const r = run(add('[済]'), dir);
	check('語だけで文が空なら、使い方の誤り (終了コード 5) で、ファイルを変えない', r.code === 5 && read(file) === before, `code=${r.code} ${r.err}`);
	run(add('[済]空白なし'), dir);
	check('語の直後に空白が無い [済]文 も、語を状態にする', read(file).endsWith('\n- [済] 空白なし\n'), read(file));
	run(add('[見送り] f'), dir);
	check('[見送り] は状態の語ではない。従来どおり [未] を付けて足す', read(file).endsWith('\n- [未] [見送り] f\n'), read(file));
	run(add('[済] [未] g'), dir);
	check('語のあとにまた語が付くものは、最初の語だけを状態にする', read(file).endsWith('\n- [済] [未] g\n'), read(file));
}
{
	const { dir, file } = project('add-none', '\n本文だけ\n');
	run(add('[着手] x'), dir);
	check('やることの行が無い課題でも、語を状態にして ## やること を作る', read(file).endsWith('\n## やること\n- [着手] x\n'), read(file));
}

console.log('--- todo-log: 日時の入った長い経過の記録が、未 ・ 着手で残っている');
const Log = '12/19 22:05 子 fm-w01 が調査した。原因は ' + 'あ'.repeat(210) + ' と分かった (2026-12-19 22:05)';
{
	const { dir } = project('log', `\n## やること\n- [未] ${Log}\n- [着手] ${Log}\n- [済] ${Log}\n- [未] 日時なし ${'い'.repeat(210)}\n- [未] 短い 2026-12-19 22:05\n`);
	const r = run(['check'], dir);
	const w = r.out.split('\n').filter((l) => l.includes('todo-log'));
	check('[未] と [着手] の長い日時入りの行だけを todo-log にし、行番号 (10 行目と 11 行目) を出す', w.length === 1 && w[0].includes('10, 11 行目'), r.out);
	const l = r.out.split('\n').filter((x) => x.includes('todo-long'));
	check('todo-log にした行は todo-long にしない。todo-long は、済の長い行 (12 行目) と日時なしの長い行 (13 行目) だけ', l.length === 1 && l[0].includes('12, 13 行目'), r.out);
	check('短い行は、日時があっても警告にしない', !r.out.includes('14 行目'), r.out);
	check('警告だけでエラーにしない (終了コード 0)', r.code === 0, `code=${r.code}`);
}
{
	const { dir } = project('log-max', `\n## やること\n- [未] ${'う'.repeat(40)} 22:05\n`);
	check('--todo-max を小さくすると、同じ行が todo-log になる', run(['check', '--todo-max', '30'], dir).out.includes('todo-log') && !run(['check'], dir).out.includes('todo-log'), run(['check', '--todo-max', '30'], dir).out);
}

console.log('--- todo-log: 日時の目印の境界 (tools-review の指摘)');
{
	const pad = 'え'.repeat(210);
	const cases: [string, boolean][] = [
		['2026-12-19', true], ['9:05', true], ['22:05', true], ['v1.2:30', false], ['比は 3:1 です', false], ['ISO 22:05:10', false],
		['99:99', false], ['12026-12-199', false], ['https://x/a:30', false], ['12/19 だけ', false],
	];
	for (const [mark, expected] of cases) {
		const { dir } = project('log-edge', `\n## やること\n- [未] ${mark} ${pad}\n`);
		const out = run(['check'], dir).out;
		check(`目印 「${mark}」 は todo-log ${expected ? 'になる' : 'にならない (todo-long になる)'}`, out.includes('todo-log') === expected && out.includes('todo-long') === !expected, out);
	}
	const exact = 'お'.repeat(190) + ' 22:05 ' + 'お'.repeat(3);   // 200 字ちょうど
	const { dir } = project('log-boundary', `\n## やること\n- [未] ${exact}\n- [未] ${exact}お\n`);
	check('字数が上限ちょうど (200) は警告にしない。1 字超えると todo-log (11 行目だけ)', [...exact].length === 200 && run(['check'], dir).out.includes('(11 行目)'), run(['check'], dir).out);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n結果: ${pass} 件 ✅ / ${fail} 件 ❌`);
process.exit(fail === 0 ? 0 : 1);
