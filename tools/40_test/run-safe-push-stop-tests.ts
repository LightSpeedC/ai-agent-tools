/*
	safe-push が取り込みの途中で止まった後の、次の回のテスト (i261227-02 の 364-A ・ 設計 3)。
	ほかの動きは run-safe-push-tests.ts (1 〜 39 番) が見る。番号は、その続き。

	止まり方は 2 つ。safe-push ごと子孫まで強制終了する形と、取り込みがふつうに失敗する形。
	強制終了は taskkill で作るので、Windows だけで流す。

	本物には触らない。リポジトリは tmp/ の下に作る。
	止まった後に戻す所は、試験の中で git とファイルの操作で行う。人が使う戻し方の試験は、決まってから足す (決定 366)。

	SAFE_PUSH_TESTS_MAIN で、試す本体を替えられる (既定は src/safe-push/main.ts)。

	材料と道具は safe-push-stop-scenes.ts にある (戻すコマンドの試験と共用)。

	使い方: node run-safe-push-stop-tests.ts [番号,番号]
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { Before, Files, Half, NewName, Ordinary, WithTheirs, ask, busy, check, copy, cut, day, exec, fresh, fwd, git, half, head0, heads, left, list, play, put, read, run, scaled, unlock } from './safe-push-stop-scenes.ts';
import type { Run, Scene } from './safe-push-stop-scenes.ts';

/** 半端な取り込みで止めたことを言う文。戻し方の案内は決まっていないので、ここだけを見る */
const StopText = '取り込みの途中で止ま';

/** 何もせずに 3 で止まり、そう書いて、一覧を残したか。judged は、判定に使ってよい git の数 */
async function stopped(s: Scene, name: string, before: string, r: Run, restore: string[], remove: string[], judged: number = 6): Promise<boolean> {
	const same = await heads(s) === before;
	check(s, name + ': 終了コード 3 で、取り込みの途中で止まったと書く', r.code === 3 && r.err.includes(StopText), { code: r.code, out: r.out, err: r.err });
	check(s, name + ': 戻し方の案内に、--recover を書く', r.err.includes('--recover'), r.err);
	check(s, name + ': commit も push もしない', same && !r.git.includes('add'), { same, git: r.git });
	const lists = [list(s, 'restore'), list(s, 'remove')];
	const ok = lists[0] === [...restore].sort().join(' ・ ') && lists[1] === [...remove].sort().join(' ・ ');
	check(s, name + ': 戻す名前と除く名前の一覧を残し、印も残す', ok && fs.existsSync(path.join(s.git, Files.mark)), { lists, left: left(s) });
	check(s, name + ': 判定で増える git は ' + judged + ' 回まで', r.code === 3 && !r.git.includes('add') && r.git.length - Before.length <= judged, r.git);
	return ok;
}

// ---- 戻す ----

/** 一覧の名前だけを使って、取り込む前へ戻す。1 段目は前からあるファイル、2 段目は取り込みで出来たファイル */
async function restoreOld(s: Scene): Promise<void> {
	for (const f of [path.join(s.git, 'index.lock'), path.join(s.git, 'HEAD.lock'), path.join(s.common, 'refs', 'heads', 'develop.lock')]) { fs.rmSync(f, { force: true }); }
	const names = read(path.join(s.git, Files.restore)).split('\n').filter(Boolean);
	if (names.length > 0) { await git(s.a, '--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...names); }
}
async function removeNew(s: Scene): Promise<void> {
	const names = read(path.join(s.git, Files.remove)).split('\n').filter(Boolean);
	if (names.length > 0) { await git(s.a, '--literal-pathspecs', 'rm', '-q', '--cached', '--ignore-unmatch', '--', ...names); }
	for (const n of names) { fs.rmSync(path.join(s.a, n), { force: true }); }
}

// ---- 場面 ----

const Scenes: [number, string, () => Promise<Scene>][] = [
	[40, 'ふつうの回は、git の起動が増えない ・ 取り込むものが無い。印の無い古い一覧に迷わない', async () => {
		const s = copy('t40-none');
		await git(s.a, 'pull', '-q', '--ff-only');
		put(s.git, Files.restore, 'c.md\n'); put(s.git, Files.remove, 'b-new.md\n');
		put(s.a, 'c.md', '人が書いた\n');
		const r = await run(s);
		check(s, '終了コード 0 で送る', r.code === 0 && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:c.md') === '人が書いた', r);
		check(s, '直に起動する git は、いつもの 11 回', r.git.join(' ') === Ordinary.join(' '), r.git);
		check(s, '印も記録も、古い一覧も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[40, 'ふつうの回は、git の起動が増えない ・ 相手の commit がある', async () => {
		const s = copy('t40-theirs');
		put(s.a, 'other.md', '人が書いた\n');
		const r = await run(s);
		check(s, '終了コード 0 で、両方の変更が揃う', r.code === 0 && fresh(s) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:other.md') === '人が書いた', r);
		check(s, '直に起動する git は、いつもの 12 回', r.git.join(' ') === WithTheirs.join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[41, '早送りの途中で強制終了 → index.lock だけが消された → 戻す (途中で裏の同期が走る)', async () => {
		const s = await half('t41');
		const lock = path.join(s.git, 'index.lock');
		check(s, '止まった所で index.lock が残っている (材料の確かめ)', fs.existsSync(lock) && read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n');
		// 人が、止まった後に書いた分
		put(s.a, 'other.md', '人が書いた other\n'); put(s.a, 'z.md', 'z.md 1\n人が書いた z\n'); put(s.a, NewName, '上流の新');
		unlock(s);
		const before = await heads(s);
		const r = await run(s);
		const ok = await stopped(s, '次の回', before, r, [...Half.restore, 'z.md'], [...Half.remove, NewName]);
		check(s, '人が書いた分に触らない', read(path.join(s.a, 'z.md')) === 'z.md 1\n人が書いた z\n' && read(path.join(s.a, 'other.md')) === '人が書いた other\n');
		if (!ok) { check(s, '戻す', false, '一覧が無いので戻せない'); return s; }
		let mark: { startedMs?: unknown; head?: unknown; upstream?: unknown } = {};
		try { mark = JSON.parse(read(path.join(s.git, Files.mark))); } catch { /* 下で落とす */ }
		check(s, '印に、時刻と、取り込む前の HEAD と、上流がある', typeof mark.startedMs === 'number' && Math.abs(Date.now() - mark.startedMs) < scaled(30 * 60 * 1000) && mark.head === head0 && mark.upstream === 'origin/develop' && !fs.existsSync(path.join(s.git, Files.mark + '.tmp')), mark);
		await restoreOld(s);
		const mid = await run(s);
		check(s, '半分だけ戻した所で裏の同期が走っても、3 で止まる', mid.code === 3 && await heads(s) === before && list(s, 'restore') === '' && list(s, 'remove') === [...Half.remove, NewName].sort().join(' ・ '), { code: mid.code, err: mid.err, restore: list(s, 'restore'), remove: list(s, 'remove') });
		await removeNew(s);
		const last = await run(s);
		check(s, '戻し終われば 0 で、上流の中身が揃い、ほかの書きかけも送る', last.code === 0 && fresh(s) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:other.md') === '人が書いた other', last);
		check(s, '印も記録も一覧も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[42, '早送りの最後で強制終了 (ブランチだけが古い) ・ worktree ・ 名指し', async () => {
		const s = copy('t42');
		await git(s.a, 'switch', '-qc', 'side'); await git(s.a, 'worktree', 'add', '-q', '../wt', 'develop');
		s.a = path.join(s.dir, 'wt');
		s.git = path.resolve(await git(s.a, 'rev-parse', '--absolute-git-dir'));
		await cut(s, 'ref');
		const locks = (): string => (fs.readdirSync(s.common, { recursive: true }) as string[]).map(fwd).filter((n) => n.endsWith('.lock') && !n.endsWith('safe-push.lock')).sort().join(' ・ ');
		check(s, 'HEAD とブランチのロックが残っている (材料の確かめ)', locks() === 'refs/heads/develop.lock ・ worktrees/wt/HEAD.lock', locks());
		put(s.a, 'other.md', '名指ししない書きかけ\n'); put(s.a, 'mine.md', '名指し\n');
		const before = await heads(s);
		const ok = await stopped(s, '名指しの次の回', before, await run(s, ['mine.md']), [...Half.restore, 'z.md'], [...Half.remove, NewName]);
		if (!ok) { check(s, '戻す', false, '一覧が無いので戻せない'); return s; }
		await restoreOld(s); await removeNew(s);
		const named = await run(s, ['mine.md']);
		check(s, '戻した後、書きかけが残る名指しは、決まりどおり 4 で、書きかけだけが残る', named.code === 4 && await ask(s.a, 'status', '--porcelain') === ' M other.md', { named, status: await ask(s.a, 'status', '--porcelain') });
		put(s.a, 'other.md', 'other.md 1\n'); put(s.a, 'mine.md', '名指し 2\n');
		const r = await run(s, ['mine.md']);
		check(s, '書きかけが片付いた回で、取り込んで送る', r.code === 0 && fresh(s) && left(s).length === 0, { r, left: left(s) });
		return s;
	}],
	...(['早送り', 'rebase'] as const).map((way): [number, string, () => Promise<Scene>] => [43, '取り込みが、書き換えの途中でふつうに失敗 (' + way + ')', async () => {
		// rebase では、git が自分で rebase-merge を消すので、途中のフォルダが無いのに作業フォルダが半端になる
		const s = copy('t43-' + (way === 'rebase' ? 'rebase' : 'ff'));
		// 手元の commit がある形は、先に作っておく。止まる回とその次で、ブランチが動かないことを同じ形で見る
		if (way === 'rebase') { put(s.a, 'other.md', '手元\n'); await git(s.a, 'commit', '-qm', '手元', '--', 'other.md'); }
		const restore = [...Half.restore, ...(way === 'rebase' ? ['other.md'] : [])];
		const before = await heads(s);
		const first = await busy(s);
		check(s, '作業フォルダが半端で、途中のフォルダは無い (材料の確かめ)', read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n' && !fs.existsSync(path.join(s.git, 'rebase-merge')), await ask(s.a, 'status', '--porcelain'));
		check(s, '失敗した回も、終了コード 3 で、取り込みの途中で止まったと書く', first.code === 3 && first.err.includes(StopText), { code: first.code, err: first.err });
		const ok = await stopped(s, '次の回', before, await run(s), restore, [...Half.remove, NewName]);
		// 半端な作業フォルダは、手元の commit の変更を元へ戻した形でもある。送ると、手元の変更が取り消される
		if (way === 'rebase') { check(s, '次の回: リモートへ、手元の変更を取り消す commit を送らない', await ask(s.a, 'show', 'develop:other.md') === '手元', await ask(s.a, 'show', 'develop:other.md')); }
		if (way === '早送り') { return s; }
		if (!ok) { check(s, '戻す', false, '一覧が無いので戻せない'); return s; }
		await restoreOld(s); await removeNew(s);
		const r = await run(s);
		check(s, '戻した後の回が 0 で、両方の変更が揃う', r.code === 0 && fresh(s) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:other.md') === '手元' && left(s).length === 0, { r, left: left(s) });
		return s;
	}]),
	[44, '取得の途中で 2 回続けて強制終了', async () => {
		// 作業フォルダは変わっていない。上流でも変わるファイルに書いていても、止めない
		const s = copy('t44');
		await cut(s, 'fetch');
		put(s.a, 'other.md', '止まった後に書いた\n');
		await cut(s, 'fetch');
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const r = await run(s);
		check(s, '次の回が 0 で、書いた分を送る', r.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '書き足した\n'), r);
		check(s, '判定で git が増えない', r.git.join(' ') === WithTheirs.join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	...(['途中', '始まる前'] as const).map((when): [number, string, () => Promise<Scene>] => [45, 'rebase の' + when + 'で強制終了' + (when === '途中' ? ' → 人が取り消す' : '') + ' → 書き足す', async () => {
		const s = copy('t45-' + (when === '途中' ? 'mid' : 'pre'));
		put(s.a, 'other.md', '手元\n');
		await cut(s, when === '途中' ? 'smudge' : 'pre-rebase', '*');
		check(s, '途中のフォルダが' + (when === '途中' ? 'ある' : '無い') + ' (材料の確かめ)', fs.existsSync(path.join(s.git, 'rebase-merge')) === (when === '途中'));
		if (when === '途中') { unlock(s); await git(s.a, 'rebase', '--abort'); }
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const r = await run(s);
		check(s, '次の回が 0 で、書いた分を送る', r.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '書き足した\n'), r);
		// 取得は止まった回で済んでいるので、取り込んだ数を数える 1 回は無い
		check(s, '判定で git が増えない', r.git.join(' ') === Ordinary.join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}]),
	[46, '早送りの途中で強制終了 → 後から別の取得があり、記録も無い', async () => {
		// 相手が c.md を元へ戻した。最新との差だけを見ると、半端な c.md が一覧から落ちる
		const s = await half('t46-later'); unlock(s);
		await git(s.dir, 'clone', '-q', '-c', 'core.autocrlf=false', fwd(path.join(s.dir, 'o.git')), 'b');
		const b = path.join(s.dir, 'b');
		put(b, 'c.md', 'c.md 1\n'); await git(b, 'commit', '-qm', '3', '--', 'c.md'); await git(b, 'push', '-q');
		await git(s.a, 'fetch', '-q');
		fs.rmSync(path.join(s.git, Files.trace), { force: true });
		await stopped(s, '次の回', await heads(s), await run(s), Half.restore, Half.remove, 8);
		return s;
	}],
	[46, '早送りの途中で強制終了 → 上流の控えが無い置き場', async () => {
		const s = await half('t46-missing'); unlock(s);
		await git(s.a, 'config', 'remote.origin.fetch', '+refs/heads/none*:refs/remotes/origin/none*');
		await git(s.a, 'update-ref', '-d', 'refs/remotes/origin/develop');
		await stopped(s, '次の回', await heads(s), await run(s), Half.restore, Half.remove);
		return s;
	}],
	[46, '早送りの途中で強制終了 → 印が読めない', async () => {
		const s = await half('t46-torn'); unlock(s);
		put(s.git, Files.mark, '{"startedMs":17');
		await stopped(s, '次の回', await heads(s), await run(s), Half.restore, Half.remove);
		return s;
	}],
	[46, '早送りの途中で強制終了 → 判定の git が失敗する', async () => {
		const s = await half('t46-broken'); unlock(s);
		put(s.git, 'index', 'こわれた');
		const before = await heads(s);
		const r = await run(s);
		check(s, 'add に進まず終了コード 1 で、印を残す', r.code === 1 && !r.git.includes('add') && fs.existsSync(path.join(s.git, Files.mark)) && await heads(s) === before, { r, left: left(s) });
		return s;
	}],
	[46, '早送りの途中で強制終了 → 人が先へ進めて、書いた', async () => {
		const s = await half('t46-ahead'); unlock(s);
		await git(s.a, 'restore', '--source=HEAD', '--staged', '--worktree', '.'); await git(s.a, 'clean', '-qfd'); await git(s.a, 'pull', '-q', '--ff-only');
		put(s.a, 'c.md', '進めた後に書いた\n');
		const r = await run(s);
		check(s, '次の回が 0 で、書いた分を送る', r.code === 0 && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:c.md') === '進めた後に書いた', r);
		check(s, '判定で増える git は 3 回まで', r.git.length <= Ordinary.length + 3, r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[46, '早送りの途中で強制終了 → 作業フォルダは元どおり → 関係ないファイルへ書いた', async () => {
		// 早送りは始まっているので、記録では決まらない。名前の違いを見て、進む
		const s = await half('t46-clean'); unlock(s);
		await git(s.a, 'restore', '--source=HEAD', '--staged', '--worktree', '.'); await git(s.a, 'clean', '-qfd');
		put(s.a, 'other.md', '関係ないファイルへ書いた\n'); put(s.a, 'mine.md', '新しいノート\n');
		const r = await run(s);
		const sent = async (f: string): Promise<string> => await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:' + f);
		check(s, '次の回が 0 で、書いた分を送り、上流の中身も揃う', r.code === 0 && fresh(s) && await sent('other.md') === '関係ないファイルへ書いた' && await sent('mine.md') === '新しいノート', r);
		check(s, '判定で増える git は 6 回まで', r.git.length <= WithTheirs.length + 6, r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[47, 'rebase.backend=apply の置き場で、切り替えの途中で強制終了', async () => {
		// この方式は、途中のフォルダを作る前に作業フォルダを変える
		const s = copy('t47');
		await git(s.a, 'config', 'rebase.backend', 'apply');
		put(s.a, 'other.md', '手元\n');
		await cut(s, 'smudge'); unlock(s);
		check(s, '作業フォルダが半端で、途中のフォルダは無い (材料の確かめ)', read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n' && !['rebase-apply', 'rebase-merge'].some((n) => fs.existsSync(path.join(s.git, n))));
		await stopped(s, '次の回', await heads(s), await run(s), [...Half.restore, 'other.md'], Half.remove);
		return s;
	}],
	[48, '取得に失敗 (回線など)。作業フォルダは変わっていない', async () => {
		const s = copy('t48-offline');
		await git(s.a, 'config', 'remote.origin.uploadpack', 'false');
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const r = await run(s);
		check(s, '終了コード 1 で、取り込みの失敗と書き、途中で止まったとは言わない', r.code === 1 && r.err.includes('取り込みに失敗しました') && !r.err.includes(StopText), { code: r.code, err: r.err });
		check(s, '判定で git が増えない', r.git.join(' ') === [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'rev-parse'].join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		await git(s.a, 'config', '--unset', 'remote.origin.uploadpack');
		// 失敗の後に、相手も変えるファイルへ書いた分も、半端と取り違えない
		put(s.a, 'day.md', day('行 1', '書き足した\n失敗の後に書いた\n'));
		const again = await run(s);
		check(s, '相手も変えるファイルへ書き足しても、次の回が 0 で送る', again.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '書き足した\n失敗の後に書いた\n'), again);
		check(s, '次の回の後にも、印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}],
	[48, '取り込みでぶつかる。取り消した後の書きかけを、半端と取り違えない', async () => {
		const s = copy('t48-conflict');
		put(s.a, 's.md', 's.md 手元\n');
		const r = await run(s);
		check(s, '終了コード 3 で、ぶつかったと書き、途中で止まったとは言わない', r.code === 3 && r.err.includes('ぶつかりました') && !r.err.includes(StopText), { code: r.code, err: r.err });
		check(s, '判定で git が増えない', r.git.join(' ') === [...Before, 'add', 'diff', 'commit', 'status', 'rev-parse', 'pull', 'diff', 'rebase'].join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		put(s.a, 'day.md', day('行 1', '書き足した\n'));
		const again = await run(s);
		check(s, '取り込みで変わるファイルへ書き足した次の回も、同じ理由 (衝突) で止まり、書いた分は残る', again.code === 3 && again.err.includes('ぶつかりました') && !again.err.includes(StopText) && read(path.join(s.a, 'day.md')) === day('行 1', '書き足した\n'), { code: again.code, err: again.err });
		check(s, '次の回の後にも、印も記録も残らない', left(s).length === 0, left(s));
		// 人が衝突を解いて取り込んだ後は、ふつうに通る
		await exec('git', ['pull', '-q', '--rebase'], s.a);
		put(s.a, 's.md', '両方を合わせた\n'); await git(s.a, 'add', '--', 's.md'); await git(s.a, '-c', 'core.editor=true', 'rebase', '--continue');
		put(s.a, 'c.md', '解いた後に書いた\n');
		const solved = await run(s);
		check(s, '人が衝突を解いた後の回は、0 で送る', solved.code === 0 && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:c.md') === '解いた後に書いた' && left(s).length === 0, { solved, left: left(s) });
		return s;
	}],
	...([['早送り ・ 相手も変えるファイルへ書く', 'day.md', false], ['早送り ・ 相手の新しいファイルと同じ名前を作る', 'b-new.md', false], ['rebase ・ 相手の新しいファイルと同じ名前を作る', 'b-new.md', true]] as [string, string, boolean][]).map(([how, file, local], i): [number, string, () => Promise<Scene>] => [49, '取得の間に別のセッションが書き、git が始める前に断る (' + how + ')', async () => {
		// git は、書き換える前に全部を確かめてから断る。人が書いたものを、半端と取り違えない
		const s = copy('t49-' + i);
		const text = file === 'day.md' ? day('行 1', '取得の間に書いた\n') : '取得の間に作った\n';
		const f = fwd(path.join(s.dir, 'during'));
		fs.writeFileSync(f + '-text', text);
		fs.writeFileSync(f, 'if [ ! -e "' + f + '-done" ]; then echo x > "' + f + '-done"; cat "' + f + '-text" > "' + fwd(path.join(s.a, file)) + '"; fi\nexec git-upload-pack "$@"\n');
		await git(s.a, 'config', 'remote.origin.uploadpack', 'sh "' + f + '"');
		if (local) { put(s.a, 'other.md', '手元\n'); }
		const r = await run(s);
		check(s, '断られた後の作業フォルダは、書いた 1 件だけが違う (材料の確かめ)', await ask(s.a, 'status', '--porcelain') === (file === 'day.md' ? ' M day.md' : '?? b-new.md') && read(path.join(s.a, file)) === text, await ask(s.a, 'status', '--porcelain'));
		check(s, '終了コード 1 で、途中で止まったとは言わない', r.code === 1 && r.err.includes('取り込みに失敗しました') && !r.err.includes(StopText), { code: r.code, err: r.err });
		check(s, '判定で git が増えない', r.git.join(' ') === [...Before, 'add', 'diff', ...(local ? ['commit'] : []), 'status', 'rev-parse', 'pull', 'rev-parse'].join(' '), r.git);
		check(s, '印も記録も残らない', left(s).length === 0, left(s));
		const again = await run(s);
		const right = file === 'day.md'
			? again.code === 0 && fresh(s, ['day.md']) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:day.md') + '\n' === day('行 1 上流', '取得の間に書いた\n')
			: again.code === 3 && again.err.includes('ぶつかりました') && !again.err.includes(StopText) && read(path.join(s.a, file)) === text;
		check(s, file === 'day.md' ? '次の回が 0 で、書いた分を送る' : '次の回は、ふつうの衝突として 3 で止まり、作った分は残る', right, again);
		check(s, '次の回の後にも、印も記録も残らない', left(s).length === 0, left(s));
		return s;
	}]),
	[49, '浅い clone で、1 回目の取り込みが半端で失敗', async () => {
		// やり直すと、2 回目は「書きかけがある」と断られ、その記録だけでは、変わっていないように見える
		const s = copy('t49-shallow');
		put(s.git, 'shallow', head0 + '\n');
		const before = await heads(s);
		const r = await busy(s);
		check(s, '浅い clone で、作業フォルダが半端 (材料の確かめ)', /* 浅いと見なされなければ 4 回 */ r.git.filter((g) => g === 'rev-parse').length === 5 && read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n', { git: r.git, c: read(path.join(s.a, 'c.md')) });
		check(s, 'やり直さずに、終了コード 3 で、取り込みの途中で止まったと書く', r.code === 3 && r.err.includes(StopText) && !r.git.includes('fetch'), { code: r.code, err: r.err, git: r.git });
		await stopped(s, '次の回', before, await run(s), Half.restore, [...Half.remove, NewName]);
		return s;
	}],
];

await play('safe-push が途中で止まった後のテスト', Scenes);
