/*
	課題を保留にする (pending/ フォルダ) のテスト。課題 i261225-03 (利用者の依頼 12/25)。
	期待値は、利用者に示した形から先に手で書いた (実装の出力から作っていない)。
	本物のプロジェクトには触らない。tmp/ の下に、ケースごとの小さなプロジェクトを作り、終わったら消す。
*/
import './test-mark.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeDirRetry } from './remove-dir-retry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-pending-tests');
const main = path.join(root, 'src', 'issue', 'main.ts');
const Now = '2026-12-25 23:00';

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

const Items = 'notes/40_issues/items/';
const at = (dir: string, rel: string): string => path.join(dir, ...(Items + rel).split('/'));
const read = (dir: string, rel: string): string => fs.readFileSync(at(dir, rel), 'utf8');
const exists = (dir: string, rel: string): boolean => fs.existsSync(at(dir, rel));

/** extra は created のあとに置くメタ情報の行 */
function issueText(id: string, group: string, extra: string[] = [], todo: string = '- [未] 残り'): string {
	return ['---', 'schema: 1', `id: ${id}`, `title: 題 ${id}`, `group: ${group}`, 'created: 2026-12-01', ...extra, '---', '', '## 概要 (目的・背景・依頼)', '', '本文の語', '', '## やること', todo, ''].join('\n');
}
function project(name: string, files: Record<string, string>): string {
	const dir = path.join(work, name);
	for (const [rel, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(at(dir, rel)), { recursive: true });
		fs.writeFileSync(at(dir, rel), text);
	}
	fs.mkdirSync(at(dir, 'todo'), { recursive: true });
	fs.writeFileSync(at(dir, 'project-uuid.txt'), `schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: ${name}\n`);
	return dir;
}
type Result = { code: number; out: string; err: string };
function run(args: string[], dir: string, now: string = Now): Result {
	const home = path.join(work, '_home');
	const r = spawnSync(process.execPath, [main, ...args, '--root', dir], {
		cwd: dir, encoding: 'utf8', timeout: 60000,
		env: { ...process.env, USERPROFILE: home, HOME: home, ISSUE_TEST_NOW: now, ISSUE_TEST_TODAY: now.slice(0, 10) },
	});
	return { code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
const show = (r: Result): string => `code=${r.code} out=${r.out} err=${r.err.split('\n')[0]}`;
const git = (dir: string, args: string[], date?: string): string => {
	const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', ...args], {
		cwd: dir, encoding: 'utf8', timeout: 30000, env: date === undefined ? process.env : { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
	});
	if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout;
};

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, '_home'), { recursive: true });

try {
	console.log('--- new --state 保留');
	{
		const dir = project('new', {});
		const a = run(['new', '--title', '後で', '--group', '道具', '--state', '保留', '--json'], dir);
		check('pending/ に作る', a.code === 0 && a.out === '{"id":"i261225-01","file":"notes/40_issues/items/pending/i261225-01-後で.md"}' && exists(dir, 'pending/i261225-01-後で.md') && !exists(dir, 'todo/i261225-01-後で.md'), show(a));
		check('中身は、未で作るときと同じ (started ・ closed ・ state は書かない)', a.code === 0 && read(dir, 'pending/i261225-01-後で.md') === '---\nschema: 1\nid: i261225-01\ntitle: 後で\ngroup: 道具\ncreated: 2026-12-25\n---\n\n## 概要 (目的・背景・依頼)\n\n## やること\n');
		const b = run(['new', '--title', '次', '--group', '道具', '--json'], dir);
		check('--state が無ければ、今までどおり todo/', b.code === 0 && b.out.includes('/todo/'), show(b));
		const c = run(['new', '--title', '未', '--group', '道具', '--state', '未', '--json'], dir);
		check('--state 未 は todo/', c.code === 0 && c.out.includes('/todo/'), show(c));
		for (const s of ['着手', '済', 'archived', 'pending', '']) {
			const r = run(['new', '--title', 'x', '--group', '道具', '--state', s], dir);
			check(`--state ${s === '' ? '(空)' : s} は引数の誤り (終了コード 5)`, r.code === 5, show(r));
		}
		const none = project('new-refuse', {});
		const n = run(['new', '--title', 'x', '--group', '道具', '--state', '着手'], none);
		check('--state 着手 は、何も作らない', n.code === 5 && fs.readdirSync(at(none, '')).sort().join(',') === 'project-uuid.txt,todo' && fs.readdirSync(at(none, 'todo')).length === 0, fs.readdirSync(at(none, '')).join(','));
	}

	console.log('--- 保留の番号と重ならない (番号の予約が無い PC でも)');
	{
		const dir = project('number', { 'pending/i261225-05-a.md': issueText('i261225-05', '道具') });
		const r = run(['new', '--title', '次', '--group', '道具', '--json'], dir);
		check('保留の i261225-05 の次は 06', r.code === 0 && r.out.includes('"i261225-06"'), show(r));
	}

	console.log('--- set --state 保留 (どの状態からでも。やることが残っていても)');
	{
		const dir = project('set', {
			'todo/i261201-01-a.md': issueText('i261201-01', '道具'),
			'doing/i261201-02-b.md': issueText('i261201-02', '道具', ['started: 2026-12-02 10:00']),
			'done/i261201-03-c.md': issueText('i261201-03', '道具', ['started: 2026-12-02 10:00', 'closed: 2026-12-03 10:00'], '- [済] 済んだ'),
			'archived/i261201-04-d.md': issueText('i261201-04', '道具', ['closed: 2026-12-03 10:00'], '- [済] 済んだ'),
		});
		const a = run(['set', 'i261201-01', '--state', '保留'], dir);
		check('未から', a.code === 0 && a.out === '[OK] i261201-01 を 未 から 保留 へ動かした (todo/ → pending/)' && read(dir, 'pending/i261201-01-a.md') === issueText('i261201-01', '道具'), show(a));
		const b = run(['set', 'i261201-02', '--state', '保留'], dir);
		check('着手から (started は残す)', b.code === 0 && read(dir, 'pending/i261201-02-b.md').includes('\nstarted: 2026-12-02 10:00\n'), show(b));
		const c = run(['set', 'i261201-03', '--state', '保留'], dir);
		check('済から (closed は消え、started は残る)', c.code === 0 && !read(dir, 'pending/i261201-03-c.md').includes('closed:') && read(dir, 'pending/i261201-03-c.md').includes('started:'), show(c));
		run(['render'], dir);
		const page = (name: string): string => fs.readFileSync(path.join(dir, 'notes', '40_issues', name), 'utf8');
		check('(前提) 動かす前は、保管の HTML にある', page('_issues-archive.html').includes('id="i261201-04"'));
		const d = run(['set', 'i261201-04', '--state', '保留', '--json'], dir);
		const dj = JSON.parse(d.out || '{}') as { state?: string; folder?: string; from?: { folder?: string }; stamps?: string[] };
		check('archived から (closed は消える)', d.code === 0 && dj.state === '保留' && dj.folder === 'pending' && dj.from?.folder === 'archived' && !exists(dir, 'archived/i261201-04-d.md') && !read(dir, 'pending/i261201-04-d.md').includes('closed:'), show(d));
		check('archived から動かしたら、保管の HTML から消え、_issues.html に出る', !page('_issues-archive.html').includes('id="i261201-04"') && page('_issues.html').includes('id="i261201-04"'));
		const w = run(['check'], dir);
		check('4 つとも保留にしたあと、check の警告は 0 件', w.code === 0 && w.out === '[OK] 課題 4 件 (未 0 件 ・ 着手 0 件 ・ 保留 4 件 ・ 済 0 件 ・ archived 0 件)。問題なし', show(w));
		const e = run(['set', 'i261201-01', '--state', '保留'], dir);
		check('既に保留なら動かさない', e.code === 0 && e.out === '[OK] i261201-01 は既に 保留 (pending/)。動かさない', show(e));
		const u = run(['set', 'i261201-01', '--state', '保留', '--unconfirmed'], dir);
		check('--unconfirmed は、保留には使えない', u.code === 5, show(u));

		const f = run(['set', 'i261201-01', '--state', '着手'], dir);
		check('保留から着手へ (started を書く)', f.code === 0 && read(dir, 'doing/i261201-01-a.md').includes(`\nstarted: ${Now}\n`), show(f));
		const g = run(['set', 'i261201-02', '--state', '着手'], dir);
		check('保留から着手へ (前の started を上書きしない)', g.code === 0 && read(dir, 'doing/i261201-02-b.md').includes('\nstarted: 2026-12-02 10:00\n'), show(g));
		const h = run(['set', 'i261201-03', '--state', '未'], dir);
		check('保留から未へ', h.code === 0 && exists(dir, 'todo/i261201-03-c.md'), show(h));
		const i = run(['set', 'i261201-04', '--state', '済'], dir);
		check('保留から済へ (closed を書く)', i.code === 0 && read(dir, 'done/i261201-04-d.md').includes(`\nclosed: ${Now}\n`), show(i));
	}
	{
		const dir = project('set-refuse', {
			'pending/i261201-01-a.md': issueText('i261201-01', '道具'),
			'archived/i261201-02-b.md': issueText('i261201-02', '道具', [], '- [済] 済んだ'),
		});
		const a = run(['set', 'i261201-01', '--state', '済'], dir);
		check('やることが残る保留は、済にできない', a.code === 1 && exists(dir, 'pending/i261201-01-a.md'), show(a));
		for (const s of ['未', '着手', '済']) {
			const b = run(['set', 'i261201-02', '--state', s], dir);
			check(`archived から ${s} へは、今までどおり動かさない`, b.code === 1 && exists(dir, 'archived/i261201-02-b.md'), show(b));
		}
	}

	console.log('--- 追跡中なら git mv ・ backfill-closed は保留を通った課題も読む');
	{
		const dir = project('git', { 'todo/i261201-01-a.md': issueText('i261201-01', '道具', [], '- [済] 済んだ') });
		git(dir, ['init', '-q', '-b', 'develop']);
		git(dir, ['add', '--', 'notes/40_issues/items']);
		git(dir, ['commit', '-q', '-m', '1'], '2026-12-01T10:00:00+09:00');
		const r = run(['set', 'i261201-01', '--state', '保留'], dir);
		check('名前の変更として stage される', r.code === 0 && git(dir, ['diff', '--cached', '--name-status', '-M']).startsWith('R100\t'), show(r));
		// 保留にできないと、次の commit に載せるものが無い。残りの試験まで止めない
		if (r.code === 0) {
			git(dir, ['commit', '-q', '-m', '2'], '2026-12-02T10:00:00+09:00');
			fs.mkdirSync(at(dir, 'done'), { recursive: true });
			git(dir, ['mv', Items + 'pending/i261201-01-a.md', Items + 'done/i261201-01-a.md']);
			git(dir, ['commit', '-q', '-m', '3'], '2026-12-03T10:00:00+09:00');
			const b = run(['backfill-closed', '--apply'], dir);
			check('保留から済に入った commit の日時を書く', b.code === 0 && read(dir, 'done/i261201-01-a.md').includes('\nclosed: 2026-12-03 10:00\n'), show(b));
		} else check('保留から済に入った commit の日時を書く', false, '保留にできなかった');
	}

	{
		// 初めから保留で立てた 10 件を、中身を大きく変えて済にすると、git は名前の変更と見ず、削除と追加に分ける。
		// pending/ を履歴の読み取りから落とすと、「無かったところから 10 件が現れた」= 移行とみなして飛ばしてしまう
		const names = Array.from({ length: 10 }, (_, i) => `i261201-1${i}-x.md`);
		const dir = project('git-bulk', Object.fromEntries(names.map((n) => ['pending/' + n, issueText(n.slice(0, 10), '道具')])));
		git(dir, ['init', '-q', '-b', 'develop']);
		git(dir, ['add', '--', 'notes/40_issues/items']);
		git(dir, ['commit', '-q', '-m', '1'], '2026-12-01T10:00:00+09:00');
		fs.mkdirSync(at(dir, 'done'), { recursive: true });
		for (const n of names) {
			fs.rmSync(at(dir, 'pending/' + n));
			const added = Array.from({ length: 60 }, (_, i) => `${n} の ${i} 行目に足した記録 ${(i * 7919).toString(36)}`).join('\n');
			fs.writeFileSync(at(dir, 'done/' + n), issueText(n.slice(0, 10), '道具', [], '- [済] 済んだ') + '\n' + added + '\n');
		}
		git(dir, ['add', '-A', '--', 'notes/40_issues/items']);
		const status = git(dir, ['diff', '--cached', '--name-status', '-M']);
		check('(前提) 名前の変更でなく、削除 10 と追加 10 に分かれる', (status.match(/^D/gm) ?? []).length === 10 && (status.match(/^A/gm) ?? []).length === 10, status);
		git(dir, ['commit', '-q', '-m', '2'], '2026-12-03T10:00:00+09:00');
		const b = JSON.parse(run(['backfill-closed', '--dry-run', '--json'], dir).out || '{}') as { skipped?: unknown[] };
		run(['backfill-closed', '--apply'], dir);
		check('10 件まとめて保留から済にしても、移行とみなさず closed を書く', b.skipped?.length === 0 && names.every((n) => read(dir, 'done/' + n).includes('\nclosed: 2026-12-03 10:00\n')), JSON.stringify(b).slice(0, 300));
	}

	console.log('--- migrate は、保留にある番号を「既にある」と扱う');
	{
		const dir = project('migrate', { 'pending/i260101-01-a.md': issueText('i260101-01', 'グループ甲') });
		fs.writeFileSync(path.join(dir, 'notes', '40_issues', 'issues.html'), '<html><body><section class="ch01" id="ch01"><h1>グループ甲</h1>\n<details><summary><span class="badge b-none">未</span><span class="no">i260101-01</span>一つ目</summary>\n<div class="issue-body"><p>x</p></div></details>\n</section></body></html>');
		const r = run(['migrate', '--apply'], dir);
		check('同じ番号を todo/ に書かない', r.code === 0 && fs.readdirSync(at(dir, 'todo')).length === 0 && exists(dir, 'pending/i260101-01-a.md'), show(r));
	}

	console.log('--- list ・ search ・ show ・ todo');
	{
		const dir = project('list', {
			'todo/i261201-01-a.md': issueText('i261201-01', '道具'),
			'pending/i261201-02-b.md': issueText('i261201-02', '道具', ['from: x', 'confirmed: false']),
		});
		const a = run(['list'], dir);
		check('list の既定 (未・着手) には出ない', a.code === 0 && a.out === 'i261201-01  未  道具  題 i261201-01\n1 件', show(a));
		const b = run(['list', '--state', '保留'], dir);
		check('list --state 保留', b.code === 0 && b.out === 'i261201-02  保留  道具  題 i261201-02\n1 件', show(b));
		const c = run(['list', '--state', '未,保留'], dir);
		check('list --state 未,保留', c.code === 0 && c.out.endsWith('\n2 件'), show(c));
		const d = run(['list', '--all', '--json'], dir);
		check('list --all は保留も出す', d.code === 0 && d.out.includes('"state":"保留","folder":"pending"'), show(d));
		const e = run(['list', '--unconfirmed'], dir);
		check('list --unconfirmed は保留も含む', e.code === 0 && e.out.includes('i261201-02  保留'), show(e));
		const f = run(['search', '本文の語'], dir);
		check('search の既定には出ない', f.code === 0 && f.out.endsWith('\n1 件') && !f.out.includes('i261201-02'), show(f));
		const g = run(['search', '本文の語', '--all'], dir);
		check('search --all は保留も探す', g.code === 0 && g.out.includes('i261201-02  保留') && g.out.endsWith('\n2 件'), show(g));
		const h = run(['show', 'i261201-02'], dir);
		check('show', h.code === 0 && h.out.startsWith('i261201-02  保留 (pending/)  notes/40_issues/items/pending/i261201-02-b.md\n'), show(h));
		const i = run(['todo', 'i261201-02', '--add', '足す'], dir);
		check('保留の課題にも、やることを足せる', i.code === 0 && read(dir, 'pending/i261201-02-b.md').includes('- [未] 残り\n- [未] 足す\n'), show(i));
	}

	console.log('--- check');
	{
		const dir = project('check', {
			'todo/i261201-01-a.md': issueText('i261201-01', '道具', ['refs: i261201-02']),
			'pending/i261201-02-b.md': issueText('i261201-02', '道具'),
		});
		const a = run(['check'], dir);
		check('保留は置き場の誤りでなく、件数に出る', a.code === 0 && a.out.includes('課題 2 件 (未 1 件 ・ 着手 0 件 ・ 保留 1 件 ・ 済 0 件 ・ archived 0 件)') && !a.out.includes('[place]'), show(a));
		check('保留の課題への refs は、見つかる', !a.out.includes('[refs]'), a.out);
		const j = JSON.parse(run(['check', '--json'], dir).out || '{}') as { issues?: number; pending?: number };
		check('--json に pending の件数', j.issues === 2 && j.pending === 1, JSON.stringify(j));
		fs.writeFileSync(at(dir, 'pending/i261201-01-z.md'), issueText('i261201-01', '道具'));
		const b = run(['check'], dir);
		check('保留と未に同じ id があれば、重複の誤り', b.code === 1 && b.out.includes('[duplicate]'), show(b));
		const none = project('check-none', { 'todo/i261201-01-a.md': issueText('i261201-01', '道具') });
		const c = run(['check'], none);
		check('保留が 0 件なら、件数の行は今までと同じ', c.out.includes('(未 1 件 ・ 着手 0 件 ・ 済 0 件 ・ archived 0 件)'), show(c));
	}

	console.log('--- archive は、保留が残るグループを保管しない');
	{
		const dir = project('archive', {
			'done/i261201-01-a.md': issueText('i261201-01', '道具', ['closed: 2026-12-03 10:00'], '- [済] 済んだ'),
			'pending/i261201-02-b.md': issueText('i261201-02', '道具', [], '- [済] 済んだ'),
		});
		const a = run(['archive', '道具'], dir);
		check('グループの保管は止まり、保留の番号が出る', a.code === 1 && a.err.includes('i261201-02') && exists(dir, 'done/i261201-01-a.md'), show(a));
		const b = run(['archive', 'i261201-02'], dir);
		check('保留の 1 件は保管できず、保留と出る', b.code === 1 && b.err.includes('保留') && exists(dir, 'pending/i261201-02-b.md'), show(b));
	}

	console.log('--- regroup ・ stats');
	{
		const dir = project('regroup', { 'pending/i261201-01-a.md': issueText('i261201-01', '旧') });
		const a = run(['regroup', '旧', '新'], dir);
		check('regroup は保留も書き換える', a.code === 0 && read(dir, 'pending/i261201-01-a.md') === issueText('i261201-01', '新'), show(a));
		const s = JSON.parse(run(['stats', '--json'], dir).out || '{}') as { days?: { date: string; created: number; remaining: number }[] };
		const last = s.days?.[s.days.length - 1];
		check('stats は保留も、立てた数と残りに数える', s.days?.[0]?.created === 1 && last?.date === '2026-12-25' && last?.remaining === 1, JSON.stringify(last));
	}

	console.log('--- HTML');
	{
		const dir = project('html', {
			'todo/i261201-01-a.md': issueText('i261201-01', '道具'),
			'pending/i261201-02-b.md': issueText('i261201-02', '道具'),
		});
		run(['decide', 'new', '--parent', 'i261201-02', '--title', '保留の課題の決定', '--option', 'a', '--option', 'b', '--chosen', 'A'], dir);
		const r = run(['render'], dir);
		const html = fs.readFileSync(path.join(dir, 'notes', '40_issues', '_issues.html'), 'utf8');
		check('_issues.html に、保留のバッジ付きで、閉じて出る', r.code === 0 && /<details id="i261201-02"><summary>.*<span class="badge b-[a-z]+">保留<\/span>/.test(html), show(r));
		check('件数に保留が出る', html.includes('課題 2 件 (未 1 件 ・ 着手 0 件 ・ 保留 1 件 ・ 済 0 件)'));
		check('保留の課題に付いた決定も出る', html.includes('id="i261201-02-d1"'));
	}
} finally {
	removeDirRetry(work);
}

console.log('');
console.log(`=== issue (保留): ${pass} 件成功 ・ ${fail} 件失敗 (${path.basename(process.execPath)} ・ ${os.platform()}) ===`);
process.exit(fail === 0 ? 0 : 1);
