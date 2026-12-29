/*
	issue todo --add の成功メッセージ・[OK] [NG] 始まりの拒否・検査 todo-echo のテスト。課題 i261219-03 (file-manager の依頼 m261219-0b)。
	困った場面: --add の標準出力 ([OK] <id> にやることを足した (n): <文>) が、次の --add の文になり、前の出力が積み重なった行ができた。
	期待値は、依頼の文から先に手で書いた (実装の出力から作っていない)。
	  1. 成功メッセージは [OK] <id> にやることを足した (n) だけ (足した文を写さない)。--json の出力は変えない
	  2. --add の文 (状態の語のあと) が [OK] か [NG] で始まる (後ろは空白か行末) と、足さずに終了コード 5
	  3. issue check の警告 todo-echo: やることの行の文頭 (状態の語のあと) が [OK] <id> にやることを足した で始まる
	本物のプロジェクトには触らない。tmp/ の下に、ケースごとの小さなプロジェクトを作り、終わったら消す。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-addout-tests');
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

console.log('--- 成功メッセージに、足した文を写さない');
{
	const { dir, file } = project('out', '\n## やること\n- [済] a\n');
	const r = run(add('秘密の文 b'), dir);
	check('成功メッセージは「[OK] <id> にやることを足した (n)」だけで、足した文を含まない', r.code === 0 && r.out === '[OK] i261103-01 にやることを足した (2)', r.out);
	check('足した文は、課題の中に書かれている', read(file).endsWith('\n- [済] a\n- [未] 秘密の文 b\n'), read(file));
	const j = JSON.parse(run([...add('c'), '--json'], dir).out) as { changed: { n: number; text: string } };
	check('--json の changed には、番号と文が従来どおり入る', j.changed.n === 3 && j.changed.text === 'c', JSON.stringify(j));
	const s = run(['todo', 'i261103-01', '--done', '2'], dir);
	check('--done の成功メッセージは変えない (文を出す)', s.out.startsWith('[OK] i261103-01 のやること 2 を 済 にした: '), s.out);
}

console.log('--- [OK] [NG] で始まる文は、足さずに拒否する');
{
	const { dir, file } = project('reject', '\n## やること\n- [済] a\n');
	const before = read(file);
	const cases = ['[OK] i261103-01 にやることを足した (2): x', '[NG] 失敗した', '[OK]', '[済] [OK] i261103-01 にやることを足した (2): x', '[未]  [NG] y', '[OK]\tz'];
	for (const c of cases) {
		const r = run(add(c), dir);
		check(`「${c.replace('\t', '\\t')}」は終了コード 5 で拒否し、ファイルを変えない`, r.code === 5 && read(file) === before && /ツールの出力/.test(r.err), `code=${r.code} err=${r.err}`);
	}
	run(add('[OKAY] 本物'), dir);
	run(add('OK です'), dir);
	run(add('文の途中の [OK] は足せる'), dir);
	check('[OKAY] ・ OK ・ 文の途中の [OK] は、足せる', read(file).endsWith('\n- [未] [OKAY] 本物\n- [未] OK です\n- [未] 文の途中の [OK] は足せる\n'), read(file));
}

console.log('--- 検査 todo-echo: 文頭がツールの成功メッセージの行');
{
	const body = '\n## やること\n- [未] [OK] i261103-01 にやることを足した (2): [OK] i261103-01 にやることを足した (1): 本題\n- [着手] [OK] i261103-01 にやることを足した (3)\n- [済] [OK] i261103-01 にやることを足した (3)\n- [未] [OK] 別の文\n- [未] 本題 [OK] i261103-01 にやることを足した (1)\n```\n- [未] [OK] i261103-01 にやることを足した (9)\n```\n';
	const { dir } = project('echo', body);
	const r = run(['check'], dir);
	const w = r.out.split('\n').filter((l) => l.includes('todo-echo'));
	check('文頭が成功メッセージの行 (未 ・ 着手 ・ 済のどれでも) だけを警告にし、行番号 (10, 11, 12 行目) を出す', w.length === 1 && w[0].includes('10, 11, 12 行目'), r.out);
	check('警告だけでエラーにしない (終了コード 0)', r.code === 0, `code=${r.code}`);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n結果: ${pass} 件 ✅ / ${fail} 件 ❌`);
process.exit(fail === 0 ? 0 : 1);
