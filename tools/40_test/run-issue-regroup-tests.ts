/*
	issue regroup <旧> <新> [--dry-run] のテスト。課題 i261220-01 (file-manager の依頼 m261220-0a)。
	期待値は、課題の「仕様 (実装前)」から先に手で書いた (実装の出力から作っていない)。
	本物のプロジェクトには触らない。tmp/ の下に、ケースごとの小さなプロジェクトを作り、終わったら消す。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-regroup-tests');
const main = path.join(root, 'src', 'issue', 'main.ts');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

const Items = 'notes/40_issues/items/';
const at = (dir: string, rel: string): string => path.join(dir, ...(Items + rel).split('/'));
const issueText = (id: string, group: string): string => `---\nschema: 1\nid: ${id}\ntitle: 題\ngroup: ${group}\ncreated: 2026-11-03\n---\n\n## 概要 (目的・背景・依頼)\n\ngroup: 試験\n`;
const files: [string, string, string][] = [
	['todo/i261103-01-a.md', 'i261103-01', '試験'],
	['doing/i261103-02-b.md', 'i261103-02', '試験'],
	['done/i261103-03-c.md', 'i261103-03', '試験'],
	['archived/i261103-04-d.md', 'i261103-04', '試験'],
	['todo/i261103-05-e.md', 'i261103-05', '試験の落ち'],
];
function project(name: string, groups: string | null = null): string {
	const dir = path.join(work, name);
	fs.rmSync(dir, { recursive: true, force: true });
	for (const [rel, id, group] of files) {
		fs.mkdirSync(path.dirname(at(dir, rel)), { recursive: true });
		fs.writeFileSync(at(dir, rel), issueText(id, group));
	}
	fs.writeFileSync(at(dir, 'project-uuid.txt'), `schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: ${name}\n`);
	if (groups !== null) fs.writeFileSync(at(dir, 'groups.txt'), groups);
	return dir;
}
type Result = { code: number; out: string; err: string };
function run(args: string[], dir: string): Result {
	const r = spawnSync(process.execPath, [main, ...args, '--root', dir], { cwd: dir, encoding: 'utf8', timeout: 60000 });
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
const read = (dir: string, rel: string): string => fs.readFileSync(at(dir, rel), 'utf8');
const snapshot = (dir: string): string => files.map(([rel]) => read(dir, rel)).join('\n=====\n');
const Ids = 'i261103-01 ・ i261103-02 ・ i261103-03 ・ i261103-04';

console.log('--- 4 つのフォルダの group の行だけを書き換える');
{
	const dir = project('basic');
	const r = run(['regroup', '試験', '試験・道具'], dir);
	check('終了コード 0 で、件数と番号を出す', r.code === 0 && r.out === `[OK] グループ 試験 の 4 件を 試験・道具 に付け替えた: ${Ids}`, `code=${r.code} out=${r.out} err=${r.err}`);
	check('4 件の group の行だけが変わる (本文の group: の行は変えない)', files.slice(0, 4).every(([rel, id]) => read(dir, rel) === issueText(id, '試験・道具')), read(dir, files[0][0]));
	check('ほかのグループ (前が同じ名前) は変えない', read(dir, files[4][0]) === issueText('i261103-05', '試験の落ち'));
	check('groups.txt は作らない', !fs.existsSync(at(dir, 'groups.txt')));
}

console.log('--- --dry-run は書かない');
{
	const dir = project('dry', '試験\n試験の落ち\n');
	const before = snapshot(dir);
	const r = run(['regroup', '試験', '試験・道具', '--dry-run'], dir);
	check('件数と番号を出す', r.code === 0 && r.out === `[OK] 付け替える (--dry-run。まだ書いていない) 4 件: ${Ids}`, `code=${r.code} out=${r.out}`);
	check('課題も groups.txt も変えない', snapshot(dir) === before && read(dir, 'groups.txt') === '試験\n試験の落ち\n');
	const j = JSON.parse(run(['regroup', '試験', '試験・道具', '--dry-run', '--json'], dir).out || '{}') as { from?: string; to?: string; dryRun?: boolean; ids?: string[]; count?: number };
	check('--json は from ・ to ・ dryRun ・ ids ・ count', j.from === '試験' && j.to === '試験・道具' && j.dryRun === true && j.count === 4 && j.ids?.join(' ・ ') === Ids, JSON.stringify(j));
}

console.log('--- groups.txt');
{
	const a = project('rename', 'x\n試験\n試験の落ち\n');
	const r = run(['regroup', '試験', '試験・道具'], a);
	check('新が無ければ、旧の行を同じ位置で新にする', r.code === 0 && read(a, 'groups.txt') === 'x\n試験・道具\n試験の落ち\n', read(a, 'groups.txt'));
	const b = project('merge', 'x\n試験\n試験の落ち\n');
	const m = run(['regroup', '試験', '試験の落ち'], b);
	check('新があれば、旧の行を消す (まとめる)', m.code === 0 && read(b, 'groups.txt') === 'x\n試験の落ち\n' && read(b, files[0][0]) === issueText('i261103-01', '試験の落ち'), read(b, 'groups.txt'));
}

console.log('--- groups.txt: 旧も新も無い ・ 新だけ ・ 課題が無く行だけ残る');
{
	const a = project('append', 'x\n');
	const ra = run(['regroup', '試験', '新', '--json'], a);
	check('旧も新も無ければ、新を末尾に足す (groupsTxt は added)', ra.code === 0 && read(a, 'groups.txt') === 'x\n新\n' && ra.out.includes('"groupsTxt":"added"'), read(a, 'groups.txt') + ra.out);
	const b = project('keep', '新\nx\n');
	const rb = run(['regroup', '試験', '新', '--json'], b);
	check('新だけなら、変えない (課題は付け替える。groupsTxt は unchanged)', rb.code === 0 && read(b, 'groups.txt') === '新\nx\n' && read(b, files[0][0]) === issueText('i261103-01', '新') && rb.out.includes('"groupsTxt":"unchanged"'), rb.out);
	const c = project('rest', '古い\n試験\n');
	const r = run(['regroup', '古い', '新'], c);
	check('旧の課題が 0 件でも、行が残っていれば直して 0', r.code === 0 && read(c, 'groups.txt') === '新\n試験\n' && r.out.includes('0 件'), `code=${r.code} out=${r.out} ${read(c, 'groups.txt')}`);
	const d = project('crg', '試験\r\n');
	const q = run(['regroup', '試験', '新'], d);
	check('groups.txt に CR があれば、何も書かず 1', q.code === 1 && read(d, files[0][0]) === issueText('i261103-01', '試験'), `code=${q.code} err=${q.err}`);
	const e = project('bad', '試験\n');
	for (const v of ['|', 'i261103-09']) {
		const s = run(['regroup', '試験', v], e);
		check(`新が ${v} なら 5 で何も変えない`, s.code === 5 && read(e, files[0][0]) === issueText('i261103-01', '試験'), `code=${s.code}`);
	}
}

console.log('--- 壊さない ・ 変えない');
{
	const firstOld = (dir: string): boolean => read(dir, files[0][0]) === issueText('i261103-01', '試験');
	const a = project('bom', '試験\n');
	fs.writeFileSync(at(a, files[2][0]), '\uFEFF' + issueText('i261103-03', '試験'));
	check('BOM のある課題があれば、何も書かず 1', run(['regroup', '試験', '新'], a).code === 1 && firstOld(a));
	check('--dry-run も同じ検査をして 1', run(['regroup', '試験', '新', '--dry-run'], a).code === 1);
	const b = project('bomg', '\uFEFF試験\n');
	check('groups.txt に BOM があれば、何も書かず 1', run(['regroup', '試験', '新'], b).code === 1 && firstOld(b));
	const c = project('latin', '試験\n');
	const bytes = Buffer.concat([Buffer.from(issueText('i261103-03', '試験'), 'utf8'), Buffer.from([0x82, 0xa0, 0x0a])]);
	fs.writeFileSync(at(c, files[2][0]), bytes);
	check('UTF-8 でないバイトのある課題があれば、何も書かず 1 (中身を保つ)', run(['regroup', '試験', '新'], c).code === 1 && firstOld(c) && fs.readFileSync(at(c, files[2][0])).equals(bytes));
	const d = project('side');
	fs.mkdirSync(path.join(d, 'notes/40_issues/items/decisions'), { recursive: true });
	const decision = '---\nschema: 1\nid: i261103-01-d1\nparent: i261103-01\ngroup: 試験\n---\n';
	fs.writeFileSync(at(d, 'decisions/i261103-01-d1-x.md'), decision);
	const rd = run(['regroup', '試験', '新'], d);
	check('decisions は変えない', rd.code === 0 && read(d, 'decisions/i261103-01-d1-x.md') === decision, rd.err);
	const html = path.join(d, 'notes/40_issues/_issues.html');
	check('_issues.html を作り直し、新しいグループ名が出る', fs.existsSync(html) && fs.readFileSync(html, 'utf8').includes('新'));
}

console.log('--- 拒否するときは、何も書かない');
{
	const dir = project('refuse', '試験\n');
	const before = snapshot(dir);
	const unchanged = (): boolean => snapshot(dir) === before && read(dir, 'groups.txt') === '試験\n';
	const cases: [string, string[], number][] = [
		['旧の課題が無い', ['regroup', '無い', '新'], 1],
		['旧と新が同じ', ['regroup', '試験', '試験'], 5],
		['新が空', ['regroup', '試験', ''], 5],
		['新に改行', ['regroup', '試験', 'a\nb'], 5],
		['新が無い', ['regroup', '試験'], 5],
	];
	for (const [name, args, code] of cases) {
		const r = run(args, dir);
		check(`${name}: 終了コード ${code} で、何も変えない`, r.code === code && unchanged(), `code=${r.code} err=${r.err}`);
	}
	fs.writeFileSync(at(dir, files[2][0]), issueText('i261103-03', '試験').replace(/\n/g, '\r\n'));
	const r = run(['regroup', '試験', '新'], dir);
	check('対象に CR のある課題があれば、1 件も書き換えない (終了コード 1)', r.code === 1 && read(dir, files[0][0]) === issueText('i261103-01', '試験') && read(dir, 'groups.txt') === '試験\n', `code=${r.code} err=${r.err}`);
	fs.writeFileSync(at(dir, files[2][0]), issueText('i261103-03', '試験'));
	fs.writeFileSync(at(dir, files[4][0]), '壊れたメタ情報\n');
	const q = run(['regroup', '試験', '新'], dir);
	check('メタ情報を読めない課題があれば、1 件も書き換えない (終了コード 1)', q.code === 1 && read(dir, files[0][0]) === issueText('i261103-01', '試験'), `code=${q.code} err=${q.err}`);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n結果: ${pass} 件 ✅ / ${fail} 件 ❌`);
process.exit(fail === 0 ? 0 : 1);
