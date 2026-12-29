/*
	issue todo --skip (やることを見送りにする) と、見送りの行の検査 (todo-skip) のテスト。課題 i261219-01。
	決定 318-A (--skip を足し、検査もこの形を正にする) ・ 319-A (括弧は 誰・日付・理由 の 3 つを必須)。
	正とする形:  - [済] [見送り] (<誰>・<yyyy-mm-dd>・理由: <理由>) <元の文>
	期待値は、決定と file-manager の実例から先に手で書いた (実装の出力から作っていない)。
	本物のプロジェクトには触らない。tmp/ の下に、ケースごとの小さなプロジェクトを作り、終わったら消す。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-skip-tests');
const main = path.join(root, 'src', 'issue', 'main.ts');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

// ---- 材料 ----

const uuidText = (name: string): string => `schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: ${name}\n`;
const Items = 'notes/40_issues/items/';
const Doing = Items + 'doing/';
const Done = Items + 'done/';

function issueText(body: string, id: string = 'i261103-01'): string {
	return `---\nschema: 1\nid: ${id}\ntitle: 題\ngroup: g\ncreated: 2026-11-03\n---\n${body}`;
}

/** 着手の課題 i261103-01 を 1 件持つプロジェクト */
function project(name: string, body: string): { dir: string; file: string } {
	const dir = path.join(work, name);
	fs.rmSync(dir, { recursive: true, force: true });
	const file = path.join(dir, ...(Doing + 'i261103-01-a.md').split('/'));
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(path.join(dir, ...(Items + 'project-uuid.txt').split('/')), uuidText(name));
	fs.writeFileSync(file, issueText(body));
	return { dir, file };
}

/** 済 (done/) の課題 i261103-01 を持つプロジェクト (検査用) */
function doneProject(name: string, body: string): string {
	const dir = path.join(work, name);
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(path.join(dir, ...Done.split('/')), { recursive: true });
	fs.writeFileSync(path.join(dir, ...(Items + 'project-uuid.txt').split('/')), uuidText(name));
	fs.writeFileSync(path.join(dir, ...(Done + 'i261103-01-a.md').split('/')), issueText(body));
	return dir;
}

type Result = { code: number; out: string; err: string };

const Env = { ...process.env, ISSUE_TEST_TODAY: '2026-11-05' } as Record<string, string>;

function run(args: string[], dir: string): Result {
	const r = spawnSync(process.execPath, [main, ...args, '--root', dir], { cwd: dir, env: Env, encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

const read = (file: string): string => fs.readFileSync(file, 'utf8');
const lines = (r: Result): string[] => r.out.split('\n');
const Skip = (n: string, by: string, reason: string): string[] => ['todo', 'i261103-01', '--skip', n, '--by', by, '--reason', reason];

// ---- 書く側 ----

console.log('--- --skip: 行を「- [済] [見送り] (誰・日付・理由: …) 元の文」にする');
{
	const { dir, file } = project('basic', '\n## やること\n- [済] a\n- [未] b 本文\n- [着手] c\n');
	const r = run(Skip('2', 'fm-w01', '再現せず'), dir);
	check('未の行を見送りにすると、日付は今日 (JST) が入り、元の文が括弧の後ろに残る', r.code === 0 && read(file).endsWith('\n- [済] a\n- [済] [見送り] (fm-w01・2026-11-05・理由: 再現せず) b 本文\n- [着手] c\n'), `code=${r.code} ${r.err}\n${read(file)}`);
	check('終了メッセージに [OK] と、見送りにしたやること番号と、書いた行が出る', r.out.startsWith('[OK]') && r.out.includes('やること 2 を見送りにした') && r.out.includes('(fm-w01・2026-11-05・理由: 再現せず) b 本文'), r.out);
	check('todo の一覧では、状態は 済 で、文の頭に [見送り] が付く', lines(run(['todo', 'i261103-01'], dir)).join('|') === '1 [済] a|2 [済] [見送り] (fm-w01・2026-11-05・理由: 再現せず) b 本文|3 [着手] c', run(['todo', 'i261103-01'], dir).out);
	const j = JSON.parse(run(['todo', 'i261103-01', '--json'], dir).out) as { todos: { n: number; state: string }[] };
	check('todo --json の state は 済 (見送りは済として数える)', j.todos[1].state === '済', JSON.stringify(j.todos));
	const g = run(Skip('3', 'ai-agent-tools', '必要になってから作る (条件: 利用者の依頼)'), dir);
	check('着手の行も見送りにできる。理由に括弧があってもよい', g.code === 0 && read(file).endsWith('\n- [済] [見送り] (ai-agent-tools・2026-11-05・理由: 必要になってから作る (条件: 利用者の依頼)) c\n'), `${g.err}\n${read(file)}`);
}
{
	const { dir } = project('only-skip', '\n## やること\n- [未] a\n');
	run(Skip('1', 'w', '不要'), dir);
	const r = run(['set', 'i261103-01', '--state', '済'], dir);
	check('見送りだけが残る課題は、済にできる (見送りは済として数える)', r.code === 0 && fs.existsSync(path.join(dir, ...(Done + 'i261103-01-a.md').split('/'))), `code=${r.code} ${r.err}`);
	check('済にしたあとの課題を check しても、見送りの行は警告にならない', !run(['check'], dir).out.includes('todo-skip'), run(['check'], dir).out);
}
{
	const { dir, file } = project('md-form', '\n- [ ] a\n- [x] b\n');
	run(Skip('1', 'w', '不要'), dir);
	check('markdown の形 (- [ ]) の行も見送りにでき、ほかの行も語の形になる (書くのは語の形)', read(file).endsWith('\n- [済] [見送り] (w・2026-11-05・理由: 不要) a\n- [済] b\n'), read(file));
}

console.log('--- --skip の書き方の細部 (tools-review の指摘 2 ・ 3 ・ 5)');
{
	const { dir, file } = project('spacing', '\n## やること\n- [未]空白なし\n- [未]\n    - [ ] 字下げ\n```\n- [未] 例\n```\n');
	run(Skip('1', 'w', '不要'), dir);
	check('括弧の後ろに空白が無い行 (- [未]文) も、- [済] [見送り] (…) の 1 空白区切りの正しい形になる', read(file).includes('\n- [済] [見送り] (w・2026-11-05・理由: 不要) 空白なし\n'), read(file));
	const r2 = run(Skip('2', 'w', '不要'), dir);
	check('文が空の行は、行末に空白を残さず書く', r2.code === 0 && read(file).includes('\n- [済] [見送り] (w・2026-11-05・理由: 不要)\n'), `${r2.err}\n${read(file)}`);
	const r3 = run(Skip('3', 'w', '不要'), dir);
	check('字下げした - [ ] の行は、字下げを保って見送りにする', r3.code === 0 && read(file).includes('\n    - [済] [見送り] (w・2026-11-05・理由: 不要) 字下げ\n'), `${r3.err}\n${read(file)}`);
	check('フェンスの中の - [未] は数えない (番号 4 は範囲外)', run(Skip('4', 'w', '不要'), dir).code !== 0 && read(file).includes('```\n- [未] 例\n```'), read(file));
	check('書いた結果は、check が警告にしない (todo-skip が出ない)', run(['check'], dir).code === 0 && !run(['check'], dir).out.includes('todo-skip'), run(['check'], dir).out);
}
{
	const { dir, file } = project('dash-reason', '\n## やること\n- [未] a\n');
	const r = run(Skip('1', 'w', '-x を見送る'), dir);
	check('--reason の値が - で始まっても、値として読む', r.code === 0 && read(file).includes('理由: -x を見送る) a'), `code=${r.code} ${r.err}\n${read(file)}`);
}
{
	const { dir, file } = project('repair', '\n## やること\n- [未] [見送り] (w・2026-12-19・理由: 再検討の条件つき) 文\n');
	const r = run(Skip('1', 'w', '不要'), dir);
	check('[未] [見送り] の行に --skip は断り、メッセージで --done を案内する', r.code !== 0 && r.err.includes('--done'), `code=${r.code} ${r.err}`);
	run(['todo', 'i261103-01', '--done', '1'], dir);
	check('その行は --done で正しい形 (- [済] [見送り] …) になり、check の警告が消える', read(file).includes('\n- [済] [見送り] (w・2026-12-19・理由: 再検討の条件つき) 文\n') && !run(['check'], dir).out.includes('todo-skip'), `${read(file)}\n${run(['check'], dir).out}`);
}

console.log('--- --skip を断る場合 (ファイルは変えない)');
{
	const body = '\n- [済] a\n- [未] b\n- [済] [見送り] (w・2026-11-01・理由: x) c\n';
	const { dir, file } = project('refuse', body);
	const before = read(file);
	const cases: [string, string[]][] = [
		['--by が無い', ['todo', 'i261103-01', '--skip', '2', '--reason', '不要']],
		['--reason が無い', ['todo', 'i261103-01', '--skip', '2', '--by', 'w']],
		['--by が空', Skip('2', '', '不要')],
		['--reason が空 (空白だけ)', Skip('2', 'w', '   ')],
		['--by に ・ を含む (括弧の区切りと衝突する)', Skip('2', 'a・b', '不要')],
		['--by に括弧を含む', Skip('2', 'a(b)', '不要')],
		['--reason に改行を含む', Skip('2', 'w', '1 行目\n2 行目')],
		['番号が範囲外', Skip('9', 'w', '不要')],
		['番号が整数でない', Skip('x', 'w', '不要')],
		['済の行 (見送りにする前に済んだ行)', Skip('1', 'w', '不要')],
		['すでに見送りの行', Skip('3', 'w', '不要')],
		['--done と同時 (操作は 1 つだけ)', ['todo', 'i261103-01', '--skip', '2', '--done', '2', '--by', 'w', '--reason', '不要']],
		['--by だけ (--skip が無い)', ['todo', 'i261103-01', '--by', 'w']],
		['--reason だけ (--skip が無い)', ['todo', 'i261103-01', '--reason', '不要']],
	];
	for (const [name, args] of cases) {
		const r = run(args, dir);
		check(`${name}: 失敗し、ファイルは変わらない`, r.code !== 0 && read(file) === before, `code=${r.code} ${r.err}\n${read(file)}`);
	}
}

console.log('--- 検査 (todo-skip): 見送りの行は 誰・日付・理由 の括弧が要る');
{
	const good = doneProject('check-good', '\n## やること\n- [済] [見送り] (fm-w01・2026-12-19・理由: 再現せず。直す案は後で) 文\n');
	const r = run(['check'], good);
	check('正しい形 (誰・日付・理由) は、警告にならない', r.code === 0 && !r.out.includes('todo-skip'), r.out);
}
{
	const bads: [string, string][] = [
		['括弧が無い', '- [済] [見送り] 文だけ'],
		['理由: が無い', '- [済] [見送り] (fm-w01・2026-12-19・再現せず) 文'],
		['理由が空', '- [済] [見送り] (fm-w01・2026-12-19・理由: ) 文'],
		['日付が無い', '- [済] [見送り] (fm-w01・理由: 再現せず) 文'],
		['日付の形が違う (年が無い)', '- [済] [見送り] (fm-w01・12/19・理由: 再現せず) 文'],
		['誰が無い', '- [済] [見送り] (・2026-12-19・理由: 再現せず) 文'],
		['括弧が閉じない', '- [済] [見送り] (fm-w01・2026-12-19・理由: 再現せず 文'],
		['理由だけの括弧 (file-manager の別形)', '- [済] [見送り] (理由: 再現せず) 文'],
		// tools-review の指摘 1: 括弧を閉じる ) を、文の中の ) で代用できてはいけない
		['理由が空で、文の中に ) がある', '- [済] [見送り] (w・2026-12-19・理由: ) 文 (注)'],
		// (括弧が閉じず、文の中に ") " がある形は、理由に ) を含めてよいので見分けられない。検知しない限界として、仕様に書いた)
		['日付が実在しない (2026-99-99)', '- [済] [見送り] (w・2026-99-99・理由: x) 文'],
		['日付が実在しない (2026-02-30)', '- [済] [見送り] (w・2026-02-30・理由: x) 文'],
	];
	for (const [name, line] of bads) {
		const dir = doneProject('check-bad', `\n## やること\n${line}\n`);
		const r = run(['check'], dir);
		check(`${name}: 警告 [todo-skip] を 1 件出す (エラーにしない)`, r.code === 0 && (r.out.match(/\[todo-skip\]/g) ?? []).length === 1 && r.out.includes('10 行目'), `code=${r.code} ${r.out}`);
	}
}
{
	const { dir } = project('check-open','\n## やること\n- [未] [見送り] (w・2026-12-19・理由: 再検討の条件つき) 文\n- [着手] [見送り] (w・2026-12-19・理由: x) 文\n');
	const r = run(['check'], dir);
	check('[未] [見送り] ・ [着手] [見送り] は、見送りは [済] [見送り] の形、と警告する (2 行とも)', r.out.includes('[todo-skip]') && r.out.includes('10, 11 行目'), r.out);
}
{
	const { dir } = project('check-fence','\n## やること\n```\n- [済] [見送り] 例\n```\n- [済] 本物\n');
	const r = run(['check'], dir);
	check('コードフェンスの中の見送りの行は、警告にならない', !r.out.includes('todo-skip'), r.out);
}
{
	const { dir } = project('check-text','\n## やること\n- [済] 見送りの話をした。[見送り] と文の途中に書く\n');
	const r = run(['check'], dir);
	check('文の途中の [見送り] は、行頭の印ではないので警告にしない', !r.out.includes('todo-skip'), r.out);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n=== issue (見送り --skip): ${pass} 件成功 ・ ${fail} 件失敗 ===`);
process.exit(fail > 0 ? 1 : 0);
