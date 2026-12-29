/*
	issue の「やること」が、markdown の書き方 (- [ ] ・ - [x]) も、語の書き方 (- [未] ・ - [着手] ・ - [済]) と同じに扱われることのテスト。
	課題 i261205-01。決定 298-1-A (読む側で数え、書き換えるときは行の書き方を保つ) ・ 298-2-A (着手の別の書き方は足さない)。
	期待値は、課題の「決めたこと」から先に手で書いた (実装の出力から作っていない)。
	本物のプロジェクトには触らない。tmp/ の下に、ケースごとの小さなプロジェクトを作り、終わったら消す。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-todo-md-tests');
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

type Result = { code: number; out: string; err: string };

const Env = { ...process.env, ISSUE_TEST_TODAY: '2026-11-05' } as Record<string, string>;

function run(args: string[], dir: string): Result {
	const r = spawnSync(process.execPath, [main, ...args, '--root', dir], { cwd: dir, env: Env, encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

const read = (file: string): string => fs.readFileSync(file, 'utf8');
const lines = (r: Result): string[] => r.out.split('\n');

// ---- 読む側 ----

console.log('--- 読む側 (数える ・ 番号 ・ 状態の値)');
{
	const { dir } = project('read', '\n- [ ] a\n- [x] b\n- [X] c\n- [着手] d\n- [未] e\n- [済] f\n');
	const r = run(['todo', 'i261103-01'], dir);
	check('- [ ] は未、- [x] ・ - [X] は済として、語の形と同じ通し番号で数える', r.code === 0 && lines(r).join('|') === '1 [未] a|2 [済] b|3 [済] c|4 [着手] d|5 [未] e|6 [済] f', r.out);
	const j = JSON.parse(run(['todo', 'i261103-01', '--json'], dir).out) as { todos: { n: number; state: string; text: string }[] };
	check('todo --json の state は 未 / 着手 / 済 のまま (空白 ・ x ・ X を出さない)', j.todos.map((t) => t.state).join(',') === '未,済,済,着手,未,済', JSON.stringify(j.todos));
	const s = JSON.parse(run(['show', 'i261103-01', '--json'], dir).out) as { todos: { state: string; text: string }[] };
	check('show --json の todos の state も 未 / 着手 / 済 のまま', s.todos.map((t) => t.state).join(',') === '未,済,済,着手,未,済', JSON.stringify(s.todos));
}
{
	const { dir } = project('indent', '\n- [ ] 親\n    - [x] 子\n');
	check('字下げした - [x] も、1 つのやることとして数える', lines(run(['todo', 'i261103-01'], dir)).join('|') === '1 [未] 親|2 [済] 子');
}

console.log('--- 数えないもの');
{
	const { dir } = project('notcount', '\n* [ ] a\n+ [ ] b\n1. [ ] c\n- [x](http://example.com) リンク\n- [未](http://example.com) リンク\n');
	const r = run(['todo', 'i261103-01'], dir);
	check('箇条の記号が * ・ + ・ 1. の行と、リンクの形 (- [x](url)) は数えない', r.out === 'やることは 0 件', r.out);
}
{
	const { dir } = project('fence', '\n```\n- [ ] 例\n- [未] 例\n```\n- [済] 本物\n');
	check('コードフェンスの中の行は数えない', lines(run(['todo', 'i261103-01'], dir)).join('|') === '1 [済] 本物');
	check('フェンスの中の - [ ] は、済にするのを止めない', run(['set', 'i261103-01', '--state', '済'], dir).code === 0);
}

console.log('--- 済の判定と検査');
{
	const { dir } = project('blockers-md', '\n- [x] a\n- [ ] b\n');
	const r = run(['set', 'i261103-01', '--state', '済'], dir);
	check('- [ ] が残っている課題は、済にできない', r.code !== 0 && fs.existsSync(path.join(dir, ...(Doing + 'i261103-01-a.md').split('/'))), `code=${r.code} ${r.err}`);
	const ok = project('allx', '\n- [x] a\n- [X] b\n');
	check('- [x] ・ - [X] だけなら、済にできる', run(['set', 'i261103-01', '--state', '済'], ok.dir).code === 0);
}
{
	const dir = path.join(work, 'check-done');
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(path.join(dir, ...Done.split('/')), { recursive: true });
	fs.writeFileSync(path.join(dir, ...(Items + 'project-uuid.txt').split('/')), uuidText('check-done'));
	fs.writeFileSync(path.join(dir, ...(Done + 'i261103-01-a.md').split('/')), issueText('\n- [ ] 残り\n'));
	const r = run(['check'], dir);
	check('済 (done/) に - [ ] が残っていれば、check がエラー ([todo])', r.code === 1 && r.out.includes('[todo]') && r.out.includes('未・着手のやることが 1 件'), r.out);
	fs.writeFileSync(path.join(dir, ...(Done + 'i261103-01-a.md').split('/')), issueText('\n- [x] 済み\n'));
	check('済 (done/) が - [x] だけなら、check は問題なし', run(['check'], dir).code === 0, run(['check'], dir).out);
	fs.writeFileSync(path.join(dir, ...(Done + 'i261103-01-a.md').split('/')), issueText('\n```\n- [ ] 例\n```\n- [済] 本物\n'));
	check('済 (done/) の、フェンスの中の - [ ] は、check がエラーにしない', run(['check'], dir).code === 0, run(['check'], dir).out);
	for (const bad of ['- []', '- [  ]', '- [ x]', '- [~]', '- [保留]']) {
		fs.writeFileSync(path.join(dir, ...(Done + 'i261103-01-a.md').split('/')), issueText(`\n${bad} 文\n`));
		const rb = run(['check'], dir);
		check(`${bad} は、md の形に数えず、check がエラー ([todo])`, rb.code === 1 && rb.out.includes('[todo]'), rb.out);
	}
}

console.log('--- 書き換え (決定 299-1-B: 書くのは語の形。操作したファイルのやることを全行、語の形に直す)');
{
	const { dir, file } = project('write', '\n- [ ] a\n- [x] b\n- [X] c\n- [未] d\n- [済] e\n');
	run(['todo', 'i261103-01', '--done', '1'], dir);
	check('--done で、操作した行 (- [ ] → - [済]) と、ほかの md の形の行 (- [x] ・ - [X] → - [済]) も、語の形になる', read(file).endsWith('\n- [済] a\n- [済] b\n- [済] c\n- [未] d\n- [済] e\n'), read(file));
	run(['todo', 'i261103-01', '--undone', '2'], dir);
	check('--undone で - [済] が - [未] になる', read(file).includes('\n- [済] a\n- [未] b\n- [済] c\n'), read(file));
}
{
	const { dir, file } = project('same-state', '\n- [X] c\n- [ ] d\n');
	const r = run(['todo', 'i261103-01', '--done', '1'], dir);
	check('状態が変わらない操作 (- [X] の --done) でも、全行が語の形になる', r.code === 0 && read(file).endsWith('\n- [済] c\n- [未] d\n'), read(file));
}
{
	const { dir, file } = project('doing', '\n- [ ] a\n- [x] b\n');
	run(['todo', 'i261103-01', '--doing', '1'], dir);
	check('--doing で、- [ ] は - [着手]、- [x] は - [済] (語の形) になる', read(file).endsWith('\n- [着手] a\n- [済] b\n'), read(file));
	run(['todo', 'i261103-01', '--doing', '2'], dir);
	run(['todo', 'i261103-01', '--done', '1'], dir);
	run(['todo', 'i261103-01', '--undone', '2'], dir);
	check('語の形の行の往復 (--doing → --done / --undone) は、語の形のまま', read(file).endsWith('\n- [済] a\n- [未] b\n'), read(file));
}
{
	const { dir, file } = project('indent-write', '\n- [ ] 親\n    - [x] 子\n');
	run(['todo', 'i261103-01', '--undone', '2'], dir);
	check('字下げした行の書き換えは、字下げを保ち、語の形になる (親の - [ ] も)', read(file).endsWith('\n- [未] 親\n    - [未] 子\n'), read(file));
}
{
	const { dir, file } = project('add', '\n- [x] a\n- [ ] b\n\n後ろの文。\n');
	run(['todo', 'i261103-01', '--add', 'z'], dir);
	check('--add は、最後のやることの次に - [未] の形で足し、既存の行も語の形にする', read(file).includes('\n- [済] a\n- [未] b\n- [未] z\n'), read(file));
}
{
	const { dir, file } = project('fence-write', '\n```\n- [ ] 例\n```\n- [ ] 本物\n');
	run(['todo', 'i261103-01', '--done', '1'], dir);
	check('フェンスの中の - [ ] は、書き換えない (例のまま)', read(file).endsWith('\n```\n- [ ] 例\n```\n- [済] 本物\n'), read(file));
}
{
	const { dir, file } = project('other-ops', '\n- [ ] a\n- [x] b\n');
	run(['set', 'i261103-01', '--note', 'x'], dir);
	check('やることを書き換えない操作 (issue set --note) は、行を直さない', read(file).endsWith('\n- [ ] a\n- [x] b\n'), read(file));
}

console.log('--- tools-review の指摘 (12/5): 閉じないフェンス ・ ~~~ ・ ウィキリンク ・ frontmatter ・ 空白 + リンク');
{
	// 指摘 1: 閉じないフェンス (``` が 1 つだけ) は、フェンスとして扱わず、前と同じに数える (後ろのやることを数え落として済にできてしまわない)
	const { dir } = project('open-fence', '\n```\n- [未] 後ろ\n');
	check('閉じないフェンスのあとの - [未] は、前と同じに数える', lines(run(['todo', 'i261103-01'], dir)).join('|') === '1 [未] 後ろ', run(['todo', 'i261103-01'], dir).out);
	const r = run(['set', 'i261103-01', '--state', '済'], dir);
	check('``` が 1 つで、後ろに - [未] があれば、済にできない (set --state 済 が拒まれる)', r.code !== 0 && fs.existsSync(path.join(dir, ...(Doing + 'i261103-01-a.md').split('/'))), `code=${r.code} ${r.err}`);
	const cdir = path.join(work, 'check-open-fence');
	fs.rmSync(cdir, { recursive: true, force: true });
	fs.mkdirSync(path.join(cdir, ...Done.split('/')), { recursive: true });
	fs.writeFileSync(path.join(cdir, ...(Items + 'project-uuid.txt').split('/')), uuidText('check-open-fence'));
	fs.writeFileSync(path.join(cdir, ...(Done + 'i261103-01-a.md').split('/')), issueText('\n```\n- [未] 後ろ\n'));
	const rc = run(['check'], cdir);
	check('済 (done/) に、閉じないフェンスと後ろの - [未] があれば、check が「済に未が残る」エラー ([todo])', rc.code === 1 && rc.out.includes('[todo]') && rc.out.includes('未・着手のやることが 1 件'), rc.out);
}
{
	// 指摘 3: ~~~ もフェンス。開いた字で閉じる
	const { dir, file } = project('tilde-fence', '\n~~~\n- [ ] 例\n~~~\n- [ ] 本物\n');
	check('~~~ の中の - [ ] は数えない', lines(run(['todo', 'i261103-01'], dir)).join('|') === '1 [未] 本物', run(['todo', 'i261103-01'], dir).out);
	run(['todo', 'i261103-01', '--done', '1'], dir);
	check('~~~ の中の - [ ] は、書き換えない', read(file).endsWith('\n~~~\n- [ ] 例\n~~~\n- [済] 本物\n'), read(file));
	const mixed = project('mixed-fence', '\n```\n- [ ] x\n~~~\n- [ ] y\n```\n- [済] z\n');
	check('``` で開いたフェンスは、~~~ では閉じない (開いた字と同じ字で閉じる)', lines(run(['todo', 'i261103-01'], mixed.dir)).join('|') === '1 [済] z', run(['todo', 'i261103-01'], mixed.dir).out);
}
{
	// 指摘 4: - [[ノート名]] (ウィキリンクの箇条) は、状態の誤りにしない。指摘 6: - [ ](url) (空白 + リンク) は数えない
	const dir = path.join(work, 'check-wiki');
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(path.join(dir, ...Done.split('/')), { recursive: true });
	fs.writeFileSync(path.join(dir, ...(Items + 'project-uuid.txt').split('/')), uuidText('check-wiki'));
	fs.writeFileSync(path.join(dir, ...(Done + 'i261103-01-a.md').split('/')), issueText('\n- [[ノート名]] 参照\n- [ ](http://example.com) リンク\n- [済] 本物\n'));
	const r = run(['check'], dir);
	check('- [[ノート名]] は状態の誤りにならず、- [ ](url) は数えない (check は問題なし)', r.code === 0, r.out);
	const w = project('wiki-todo', '\n- [[ノート名]] 参照\n- [ ](http://example.com) リンク\n- [ ] 本物\n');
	check('- [[ノート名]] と - [ ](url) は、やることとして数えない', lines(run(['todo', 'i261103-01'], w.dir)).join('|') === '1 [未] 本物', run(['todo', 'i261103-01'], w.dir).out);
}
{
	// 指摘 5: frontmatter の中の - [x] … の形の行は、数えず、書き換えない (番号もずれない)
	const { dir, file } = project('fm-todo', '\n- [ ] a\n');
	fs.writeFileSync(file, '---\nschema: 1\nid: i261103-01\ntitle: 題\ngroup: g\ncreated: 2026-11-03\nnote: |\n  - [x] 内\n  - [ ] 内 2\n---\n\n- [ ] a\n');
	check('frontmatter の note にある - [x] ・ - [ ] は数えず、番号がずれない', lines(run(['todo', 'i261103-01'], dir)).join('|') === '1 [未] a', run(['todo', 'i261103-01'], dir).out);
	run(['todo', 'i261103-01', '--done', '1'], dir);
	check('frontmatter の note にある - [x] ・ - [ ] は、書き換えない', read(file).includes('note: |\n  - [x] 内\n  - [ ] 内 2\n---\n') && read(file).endsWith('\n- [済] a\n'), read(file));
	run(['todo', 'i261103-01', '--add', 'z'], dir);
	check('--add も、frontmatter の note を書き換えない', read(file).includes('note: |\n  - [x] 内\n  - [ ] 内 2\n---\n') && read(file).endsWith('\n- [済] a\n- [未] z\n'), read(file));
}

console.log('--- render ・ view');
{
	const { dir } = project('render', '\n- [ ] 未の文\n- [x] 済の文\n- [X] 大文字の文\n- [着手] 着手の文\n');
	const out = path.join(dir, 'out.html');
	const r = run(['render', '--out', out], dir);
	const html = fs.existsSync(out) ? read(out) : '';
	check('render が終わる', r.code === 0 && html !== '', r.err);
	check('- [ ] は未、- [x] ・ - [X] は済のバッジで出す (字のまま出さない)',
		html.includes('<span class="badge b-none">未</span> 未の文') && html.includes('<span class="badge b-ok">済</span> 済の文') && html.includes('<span class="badge b-ok">済</span> 大文字の文') && !html.includes('[x]'),
		html.slice(html.indexOf('未の文') - 120, html.indexOf('未の文') + 300));
	check('- [着手] は着手のバッジのまま', html.includes('<span class="badge b-warn">着手</span> 着手の文'));
}
{
	// 指摘 2: render も、scanTodos と同じ範囲だけをバッジにする。(a) 箇条が - のときだけ (b) 括弧の後ろに空白が無い - [x]文 も (c) リンクの形はバッジにしない
	const { dir } = project('render-same', '\n- [x]詰めた文\n* [x] 星の文\n1. [ ] 番号の文\n- [ ](http://example.com) リンク\n- [[ノート名]] 参照\n');
	const out = path.join(dir, 'out.html');
	const r = run(['render', '--out', out], dir);
	const html = fs.existsSync(out) ? read(out) : '';
	check('render が終わる (scanTodos と揃える)', r.code === 0 && html !== '', r.err);
	check('- [x]文 (括弧の後ろに空白なし) は、済のバッジにする (数えるため)', html.includes('<span class="badge b-ok">済</span> 詰めた文'), html.slice(html.indexOf('詰めた文') - 120, html.indexOf('詰めた文') + 100));
	check('* [x] ・ 1. [ ] は、数えないので、バッジにしない', !html.includes('badge b-ok">済</span> 星の文') && !html.includes('badge b-none">未</span> 番号の文'), html.slice(html.indexOf('星の文') - 120, html.indexOf('星の文') + 200));
	check('- [ ](url) ・ - [[ノート名]] は、バッジにしない', (html.match(/<li class="todo">/g) ?? []).length === 1, html.slice(html.indexOf('詰めた文') - 120, html.indexOf('詰めた文') + 500));
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n=== issue (やること の md の形): ${pass} 件成功 ・ ${fail} 件失敗 ===`);
process.exit(fail > 0 ? 1 : 0);
