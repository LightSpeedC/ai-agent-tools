/*
	issue choice next の、番号の範囲の予約のテスト (i261227-04 の決定 373-A 〜 376-A)。
	- まとめて予約し (--from ・ --count)、いつもの choice next で、使い残しの小さい番号から 1 つずつ取り出す
	- 使い切ったら、番号を出さずに止まる。--no-range なら、範囲の後ろから取る
	- 範囲を予約していないプロジェクトの動きは変えない (足りなかった試験も、ここに足す)

	期待値は、課題の設計から先に手で書いた（実装の出力から作っていない）。
	本物のホームには触らない。予約の置き場は、環境変数 AI_AGENT_TOOLS_NUMBERS_DIR で tmp/ の下に向ける。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withRangeLock } from '../../src/issue/number-ranges.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-choice-range-tests' + (process.versions.bun == null ? '-node' : '-bun'));
const main = path.join(root, 'src', 'issue', 'main.ts');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: unknown = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 800)); }
}

const Uuid = '7b0c4e1a9f3d4a62b8d51c2e6f90a3b7';
const Day = 24 * 3600 * 1000;
type Result = { code: number; out: string; err: string };
type Project = { dir: string; numbers: string; base: string };

function issue(p: Project, args: string[], env: Record<string, string> = {}): Promise<Result> {
	return new Promise((resolve) => {
		const c = spawn(process.execPath, [main, ...args, '--root', p.dir], {
			cwd: p.dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000,
			env: { ...process.env, ISSUE_TEST_TODAY: '2026-11-05', AI_AGENT_TOOLS_NUMBERS_DIR: p.numbers, ...env },
		});
		let out = '';
		let err = '';
		c.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
		c.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
		c.on('close', (code) => resolve({ code: code ?? -1, out: out.trim(), err: err.trim() }));
	});
}
const next = (p: Project, ...args: string[]): Promise<Result> => issue(p, ['choice', 'next', ...args]);
const take = (p: Project, from: number, count: number, ...args: string[]): Promise<Result> => next(p, '--from', String(from), '--count', String(count), ...args);

/** titles は、手元の決定の題の頭の番号 */
function project(name: string, titles: number[] = [], uuid: string | null = Uuid): Project {
	const dir = path.join(work, name);
	const items = path.join(dir, 'notes/40_issues/items');
	fs.mkdirSync(items, { recursive: true });
	if (uuid !== null) { fs.writeFileSync(path.join(items, 'project-uuid.txt'), `schema: 2\nproject_uuid: ${uuid}\nproject_id: ${name}\n`); }
	const numbers = path.join(work, 'n-' + name);
	const p = { dir, numbers, base: path.join(numbers, `uuid_${uuid}_${name}`) };
	for (const n of titles) { decide(p, n); }
	return p;
}
function decide(p: Project, n: number): void {
	const dir = path.join(p.dir, 'notes/40_issues/decisions');
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, `i261101-01-d${n}-x.md`), `---\nschema: 1\nid: i261101-01-d${n}\ntitle: "${n}: 問い"\nparent: i261101-01\ndecided: 2026-11-01\nchosen: A\n---\n\n## 案\n\n- A: a\n`);
}
/** choices/ の予約。ageDays 日前のもの */
function choice(p: Project, n: number, ageDays: number = 0): void {
	const d = path.join(p.base, 'choices', String(n));
	fs.mkdirSync(d, { recursive: true });
	const when = new Date(Date.now() - ageDays * Day);
	fs.utimesSync(d, when, when);
}
const list = (dir: string): string => { try { return fs.readdirSync(dir).sort((a, b) => Number(a) - Number(b) || (a < b ? -1 : 1)).join(','); } catch { return '(無い)'; } };
const used = (p: Project, range: string): string => list(path.join(p.base, 'ranges', range, 'used'));
const same = (r: Result, code: number, out: string): boolean => r.code === code && r.out === out;

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

type Scene = [string, () => Promise<void>];
const scenes: Scene[] = [
	['範囲が無いときの、今ある動き', async () => {
		const p = project('plain', [40]);
		const many = await Promise.all(Array.from({ length: 6 }, () => next(p)));
		check('同時に走らせても重ならない (41 〜 46)', many.every((r) => r.code === 0) && many.map((r) => Number(r.out)).sort((a, b) => a - b).join(',') === '41,42,43,44,45,46', many);
		check('標準エラーには何も出さず、ranges/ も残さない', many.every((r) => r.err === '') && !fs.existsSync(path.join(p.base, 'ranges')) && list(p.base) === 'choices,ids,key.json', list(p.base));

		const q = project('plain-prune');
		choice(q, 5, 4); choice(q, 6, 1); choice(q, 7, 4);
		const r = await next(q);
		check('choice next 自身が古い予約を消す。3 日より新しいものと、最大の 1 つは残る', same(r, 0, '8') && list(path.join(q.base, 'choices')) === '6,7,8', [r, list(path.join(q.base, 'choices'))]);

		const none = await next(project('no-uuid', [], null));
		check('project-uuid.txt が無ければ 1 で止まり、issue init を案内する', none.code === 1 && none.out === '' && none.err.includes('issue init'), none);
		const bad = await Promise.all([issue(p, ['choice']), issue(p, ['choice', 'prev']), next(p, '--what'), next(p, 'x')]);
		check('choice だけ ・ 知らない操作 ・ 知らない引数は 5', bad.every((b) => b.code === 5 && b.out === ''), bad.map((b) => b.code));
	}],
	['範囲の予約と取り出し', async () => {
		const p = project('take', [350]);
		const r = await take(p, 530, 3);
		check('--from 530 --count 3 は、範囲だけを出す。番号は取り出さない', same(r, 0, '530-532') && r.err === '' && list(path.join(p.base, 'choices')) === '' && used(p, '530-532') === '', r);
		const info = JSON.parse(fs.readFileSync(path.join(p.base, 'ranges', '530-532', 'info.json'), 'utf8')) as Record<string, unknown>;
		check('範囲の記録に、いつ ・ どこから取ったかを書く (試験の見張りが読む)', typeof info.reserved === 'string' && path.resolve(String(info.from)) === p.dir && path.resolve(String(info.root)) === p.dir, info);
		const a = await next(p);
		const b = await next(p, '--json');
		check('choice next は、範囲の小さい番号から出す (530、--json は {"number":531})', same(a, 0, '530') && same(b, 0, '{"number":531}'), [a, b]);
		check('取り出した番号は、choices/ と used/ の両方に残る', list(path.join(p.base, 'choices')) === '530,531' && used(p, '530-532') === '530,531', used(p, '530-532'));
		const c = await next(p);
		const over = await next(p);
		const overJson = await next(p, '--json');
		check('使い切ったら 1 で止まり、標準出力は空。次の範囲の予約と --no-range を案内する', same(c, 0, '532') && same(over, 1, '') && ['530-532', '--from', '--count', '--no-range'].every((t) => over.err.includes(t)), over);
		check('使い切ったときは、--json でも標準出力は空', same(overJson, 1, ''), overJson);
		const out = await next(p, '--no-range');
		check('--no-range は、範囲の後ろから取る (533)', same(out, 0, '533'), out);
		check('--no-range で取った後も、範囲は使い切ったまま', same(await next(p), 1, ''));
		const more = await take(p, 550, 2, '--json');
		check('--json の範囲は {"from":550,"to":551,"count":2}', same(more, 0, '{"from":550,"to":551,"count":2}'), more);
		check('次の範囲を予約すれば、続きが取れる (550)', same(await next(p), 0, '550'));
	}],
	['使い残しと、別の PC の番号', async () => {
		const p = project('other', [350]);
		await take(p, 370, 4); await take(p, 360, 2);
		// 別の PC が push した、もっと大きい決定を取り込んだ
		decide(p, 389); decide(p, 371);
		const got: string[] = [];
		for (let i = 0; i < 5; i++) { got.push((await next(p)).out); }
		check('大きい決定を取り込んでも、範囲の使い残しを小さい順に出す。決定にある 371 は飛ばす', got.join(',') === '360,361,370,372,373', got);
		const nr = await next(p, '--no-range');
		check('--no-range は、決定の最大も見る (390)', same(nr, 0, '390'), nr);

		// 同じ予約の置き場を使う、もう 1 つの作業フォルダ (worktree)。取り込んだ決定が違う
		const q = project('worktree');
		const wt: Project = { ...q, dir: path.join(work, 'worktree-2') };
		fs.cpSync(q.dir, wt.dir, { recursive: true });
		await take(q, 370, 4);
		decide(wt, 370);
		const first = await next(wt);
		const second = await next(q);
		check('決定にあるので飛ばした番号は、決定を取り込んでいない worktree でも出さない', same(first, 0, '371') && same(second, 0, '372') && used(q, '370-373') === '370,371,372', [first, second, used(q, '370-373')]);
		// まだ通り過ぎていない、先の番号の決定も
		await take(q, 380, 4);
		decide(wt, 382);
		const order = [await next(q), await next(wt), await next(q), await next(q)].map((r) => r.out).join(',');
		check('先の番号の決定も、取り込んでいない worktree でも出さない', order === '373,380,381,383', order);
	}],
	['重なり', async () => {
		const p = project('overlap', [101, 350]);
		choice(p, 102, 9); choice(p, 360);
		const before = list(path.join(p.base, 'choices'));
		const r = await take(p, 100, 5);
		check('予約済みと使用済みに重なれば 1。重なった番号を全部出し、標準出力は空', same(r, 1, '') && /101/.test(r.err) && /102/.test(r.err) && !/103/.test(r.err), r);
		check('断ったときは、何も予約しない。重なりの証拠の古い予約も消さない', list(path.join(p.base, 'choices')) === before && ['', '(無い)'].includes(list(path.join(p.base, 'ranges'))), list(p.base));
		await take(p, 400, 10);
		const again = await Promise.all([take(p, 409, 3), take(p, 400, 10), take(p, 395, 6)]);
		check('ほかの範囲とは、使っていない番号でも重ならせない', again.every((x) => same(x, 1, '')) && list(path.join(p.base, 'ranges')) === '400-409', again);
		const low = await take(p, 200, 2);
		check('始まりが今の最大以下なら、予約して 1 行警告する', same(low, 0, '200-201') && low.err.split('\n').length === 1 && low.err.includes('[警告]'), low);
		const race = await Promise.all(Array.from({ length: 5 }, (_, i) => take(p, 500 + i, 5)));
		check('重なる範囲を同時に予約しても、取れるのは 1 つだけ', race.filter((x) => x.code === 0).length === 1 && race.filter((x) => same(x, 1, '') && x.err.includes('重なる')).length === 4, race);
	}],
	['同時の取り出し ・ 古い版の道具', async () => {
		const p = project('race');
		await take(p, 10, 5);
		const got = await Promise.all(Array.from({ length: 7 }, () => next(p)));
		check('範囲から同時に取っても重ならず、足りない分は 1 で止まる', got.filter((r) => r.code === 0).map((r) => r.out).sort().join(',') === '10,11,12,13,14' && got.filter((r) => same(r, 1, '') && r.err.includes('使い切った')).length === 2, got);

		const q = project('old-tool');
		await take(q, 10, 5);
		// 古い版の道具は、choices/ にだけ置く
		choice(q, 10); choice(q, 12);
		const a = await next(q);
		check('古い版が取った番号は飛ばし、used/ に写す', same(a, 0, '11') && used(q, '10-14') === '10,11,12', [a, used(q, '10-14')]);
		fs.rmSync(path.join(q.base, 'choices'), { recursive: true });
		check('古い版が choices/ の印を消しても、同じ番号を出さない', same(await next(q), 0, '13'));
	}],
	['古い予約を消すとき', async () => {
		const p = project('prune');
		await take(p, 50, 5);
		await next(p); await next(p);
		for (const n of [50, 51]) { choice(p, n, 9); }
		choice(p, 7, 9); choice(p, 8, 9);
		for (const d of ['ranges/50-54', 'ranges/50-54/used/50', 'ranges/50-54/used/51']) { const w = new Date(Date.now() - 9 * Day); fs.utimesSync(path.join(p.base, d), w, w); }
		const r = await issue(p, ['new', '--title', '消す', '--group', 'g']);
		check('範囲の中の番号と記録は、古くても消さない。範囲の外は、外だけの最大を残す', r.code === 0 && list(path.join(p.base, 'choices')) === '8,50,51' && used(p, '50-54') === '50,51', [r, list(path.join(p.base, 'choices'))]);
		check('使い残しは、日が過ぎても取れる (376-A)', same(await next(p), 0, '52'));
	}],
	['引数の誤り', async () => {
		const p = project('args');
		const bad: string[][] = [['--from', '10'], ['--count', '5'], ['--from', '0', '--count', '5'], ['--from', '10', '--count', '0'], ['--from', '1.5', '--count', '5'], ['--from', 'x', '--count', '5'],
			['--from', '10', '--count', '101'], ['--from', '9999', '--count', '2'], ['--from', '10', '--count', '5', '--no-range']];
		const got = await Promise.all(bad.map((a) => next(p, ...a)));
		check('片方だけ ・ 1 未満 ・ 整数でない ・ 100 個より多い ・ 9999 を超える ・ --no-range と一緒は 5', got.every((r) => r.code === 5 && r.out === ''), got.map((r) => r.code));
		check('引数の誤りでは、何も予約しない', !fs.existsSync(path.join(p.base, 'ranges')));
		const edge = await take(p, 9900, 100);
		check('100 個 ・ 9999 までは取れる', same(edge, 0, '9900-9999'), edge);
		const five = await next(p, '--no-range');
		check('9999 の次は、出さずに止まる (決定の題の番号は 4 桁まで)', same(five, 1, '') && five.err.includes('9999'), five);
	}],
	['--no-range (範囲が無い)', async () => {
		const p = project('no-range', [20]);
		check('いつもと同じ、最大 + 1 (21)', same(await next(p, '--no-range'), 0, '21'));
	}],
	['残ったロック ・ 読めない置き場', async () => {
		const p = project('lock', [3]);
		const wait = { ISSUE_TEST_LOCK_WAIT_MS: '300' };
		const lock = path.join(p.base, 'ranges.lock');
		fs.mkdirSync(lock, { recursive: true });
		check('範囲が無ければ、ロックが残っていても取れる (4)', same(await issue(p, ['choice', 'next'], wait), 0, '4'));
		const r = await issue(p, ['choice', 'next', '--from', '10', '--count', '2'], wait);
		check('--from は 1 で止まり、ロックの場所を出す。ロックは消さない', same(r, 1, '') && r.err.includes('ranges.lock') && fs.existsSync(lock), r);
		fs.rmdirSync(lock);
		await take(p, 10, 2);
		check('終わったらロックを残さない', !fs.existsSync(lock));
		fs.mkdirSync(lock);
		const held = await issue(p, ['choice', 'next'], wait);
		check('範囲があれば、取り出しもロックで止まる', same(held, 1, '') && held.err.includes('ranges.lock'), held);
		fs.rmdirSync(lock);
		// 中にファイルがあると外せない。間合いに頼らないよう、部品を直接呼ぶ
		let said = '';
		const write = process.stderr.write;
		process.stderr.write = ((s: string) => { said += s; return true; }) as typeof process.stderr.write;
		let value = 0;
		try { value = withRangeLock(p.base, () => { fs.writeFileSync(path.join(lock, 'x'), ''); return 5; }); } finally { process.stderr.write = write; }
		check('ロックを外せなければ、結果を返したうえで、場所を知らせる', value === 5 && said.includes('[警告]') && said.includes('ranges.lock') && said.trim().split('\n').length === 1, [value, said]);
		fs.rmSync(lock, { recursive: true, force: true });
		// 途中で止まった予約の、仮の名前
		fs.mkdirSync(path.join(p.base, 'ranges', '.tmp-1-1', 'used'), { recursive: true });
		check('仮の名前は無視する (10)', same(await next(p), 0, '10'));

		const q = project('unreadable', [3]);
		choice(q, 1, 9); choice(q, 2, 9);
		fs.writeFileSync(path.join(q.base, 'ranges'), 'フォルダでない');
		const n = await next(q);
		check('ranges/ を読めなければ、範囲が無いとみなさず 1 で止まる', same(n, 1, '') && n.err.includes('ranges'), n);
		const made = await issue(q, ['new', '--title', '続ける', '--group', 'g']);
		check('issue new は止めない。choices/ の古い予約は、消さずに飛ばす', made.code === 0 && list(path.join(q.base, 'choices')) === '1,2', [made, list(path.join(q.base, 'choices'))]);
	}],
	['uuid を変えたとき', async () => {
		const p = project('newid');
		await take(p, 70, 3); await next(p);
		fs.mkdirSync(path.join(p.base, 'ranges.lock')); fs.mkdirSync(path.join(p.base, 'ranges', '.tmp-1-1'));
		const r = await issue(p, ['init', '--new-id']);
		const name = fs.readdirSync(p.numbers).find((n) => !n.includes(Uuid)) ?? '(無い)';
		check('範囲も写す。ロックと仮の名前は写さない (222-A)', r.code === 0 && list(path.join(p.numbers, name, 'ranges')) === '70-72' && !fs.existsSync(path.join(p.numbers, name, 'ranges.lock')), [r, list(path.join(p.numbers, name))]);
		check('写した先でも、続きから取る (71)', same(await next(p), 0, '71'));

		const q = project('orphan');
		const other = '0123456789abcdef0123456789abcdef';
		fs.mkdirSync(path.join(q.numbers, `uuid_${other}_orphan`, 'ranges', '70-72', 'used'), { recursive: true });
		const w = await next(q);
		check('同じ id の前の置き場に範囲があれば、警告に書く (227-A)', same(w, 0, '1') && w.err.includes('[警告]') && w.err.includes('70-72'), w);
	}],
];

const started = Date.now();
for (const [title, body] of scenes) {
	console.log('\n[' + title + ']');
	try { await body(); } catch (e) { check('最後まで流れる', false, String(e)); }
}
if (fail === 0) { fs.rmSync(work, { recursive: true, force: true }); }
console.log(`\n=== issue (番号の範囲の予約): ${pass} 件成功 ・ ${fail} 件失敗 (${Math.round((Date.now() - started) / 1000)} 秒) ===`);
process.exit(fail === 0 ? 0 : 1);
