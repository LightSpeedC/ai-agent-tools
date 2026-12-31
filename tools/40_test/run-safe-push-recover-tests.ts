/*
	途中で止まった取り込みを戻すコマンド (safe-push "<リポジトリ>" --recover) のテスト (i261227-02 の 366-A ・ 380-A ・ 381-A)。
	番号は 50 から。止まった次の回が止まるかは run-safe-push-stop-tests.ts (40 〜 49 番) が見る。

	控えの置き場は、必ず AI_AGENT_TOOLS_RECOVER_DIR で、場面の置き場の中を指す。ユーザの本物の置き場には書かない。
	「何も変わらない」は、作業フォルダと .git の全ファイルの中身と更新時刻を、前後で比べて見る。

	項目の名前に「(材料の確かめ)」とあるものが ❌ なら、材料が作れていない。コマンドの良し悪しは分からない。

	本体に頼んである、試験だけで効くもの (試験中の印 AI_AGENT_TOOLS_TESTING=1 が無ければ、本体は無視する):
		SAFE_PUSH_TEST_RECOVER_HOLD   <所>|<ファイル>。その所に着いたら <ファイル>-reached を書き、<ファイル>-stop が出来るまで待つ
		                              所: write (書き換える直前の確かめの前) ・ remove (除く前) ・ mark (印を消す前)
		SAFE_PUSH_TEST_RECOVER_WAIT_MS   残った git の終わりを待つ長さ (本番は 30 秒)
		SAFE_PUSH_TEST_PROCESS_MATCH  残った git を、自分か先祖のコマンドの行にこの場所があるものに絞る (区切りは / に揃えて比べる。並べて流す別の場面の git を除く)

	使い方: node run-safe-push-recover-tests.ts [番号,番号]
*/
import './test-mark.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Env, Files, Half, NewName, arm, ask, busy, check, copy, cut, day, exec, fresh, fwd, git, half, head0, head1, heads, killAt, left, main, openFile, play, put, read, run, scaled, sleep, unlock, work } from './safe-push-stop-scenes.ts';
import type { Run, Scene } from './safe-push-stop-scenes.ts';

// ---- 道具 ----

const keepDir = (s: Scene): string => path.join(s.dir, 'keep');
const keeps = (s: Scene): string[] => { try { return fs.readdirSync(keepDir(s)).sort().map((n) => path.join(keepDir(s), n)); } catch { return []; } };
const recoverEnv = (s: Scene, env: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ AI_AGENT_TOOLS_RECOVER_DIR: keepDir(s), SAFE_PUSH_TEST_PROCESS_MATCH: fwd(s.dir) + '/', SAFE_PUSH_TEST_RECOVER_WAIT_MS: '1500', ...env });
/** 表示 (合言葉なし) か、戻す (合言葉あり)。合言葉が取れていなければ、形だけ正しいものを渡す */
const recover = (s: Scene, word: string | null = null, env: NodeJS.ProcessEnv = {}): Promise<Run> => run(s, ['--recover' + (word == null ? '' : '=' + word)], recoverEnv(s, env));
const wordOf = (r: { out: string; err: string }): string => /--recover=([0-9a-f]{8})\b/.exec(r.out + r.err)?.[1] ?? '';
const orZero = (w: string): string => (w === '' ? '00000000' : w);
const brief = (r: Run): object => ({ code: r.code, out: r.out.slice(0, 500), err: r.err.slice(0, 300) });

/** 作業フォルダと .git の全ファイル。safe-push 自身のロックは、流す間だけあるので除く */
function snap(s: Scene): Map<string, string> {
	const m = new Map<string, string>();
	for (const top of new Set([s.a, s.common])) {
		for (const d of fs.readdirSync(top, { withFileTypes: true, recursive: true })) {
			const p = path.join(d.parentPath, d.name);
			if (!d.isFile() || d.name === 'safe-push.lock') { continue; }
			let hash = '(読めない)';
			try { hash = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { /* 別のプロセスが開いている */ }
			m.set(fwd(path.relative(s.dir, p)), hash + ' ' + fs.statSync(p).mtimeMs);
		}
	}
	return m;
}
const changed = (a: Map<string, string>, b: Map<string, string>): string[] => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).sort();
function same(s: Scene, name: string, before: Map<string, string>, except: string[] = []): void {
	const c = changed(before, snap(s)).filter((k) => !except.includes(k));
	check(s, name + ': 作業フォルダも .git も変わらない', c.length === 0, c);
}
function noKeep(s: Scene, name: string): void { check(s, name + ': 控えを作らない', keeps(s).length === 0, keeps(s).map((p) => path.basename(p))); }

/** 名前が 1 行に出ているか。star は ★ が付くか */
function row(out: string, name: string): { shown: boolean; star: boolean; line: string } {
	const line = out.split('\n').map((l) => l.trimEnd()).find((l) => l.startsWith('  ') && (l.trim() === name || l.trim().startsWith(name + '  '))) ?? '';
	return { shown: line !== '', star: line.includes('★'), line };
}
const Shown = '取り込みが途中で止まっています。まだ何も変えていません';
/** 1 回目の表示になっているか。項目ごとに分けて見る */
function displayed(s: Scene, name: string, r: Run, names: string[]): string {
	check(s, name + ': 終了コード 3 で、まだ何も変えていないと書く', r.code === 3 && r.out.includes(Shown), brief(r));
	const missing = names.filter((n) => !row(r.out, n).shown);
	check(s, name + ': 対象の名前を全部出す', missing.length === 0, { missing });
	const w = wordOf(r);
	check(s, name + ': 合言葉つきのコマンドを出す', w !== '', brief(r));
	return w;
}
/** 何も変えずに止まったか。理由の文まで見て、「知らないオプション」の 5 と見分ける */
function refused(s: Scene, name: string, r: Run, code: number, words: string[], before: Map<string, string>): void {
	check(s, name + ': 終了コード ' + code, r.code === code, brief(r));
	const all = r.out + r.err;
	const missing = words.filter((w) => !all.includes(w));
	check(s, name + ': 理由を書く (' + words.join(' ・ ') + ')', missing.length === 0, { missing, ...brief(r) });
	same(s, name, before);
}
const Restored = '取り込む前の状態に戻しました';
/** 作業フォルダが、取り込む前の中身か */
async function old(s: Scene, except: string[] = []): Promise<string[]> {
	const want: Record<string, string> = { 'c.md': 'c.md 1\n', 's.md': 's.md 1\n', 'z.md': 'z.md 1\n', 'd.md': 'd.md 1\n', 'day.md': day('行 1'), 'b-new.md': '(読めない)', [NewName]: '(読めない)' };
	const wrong = Object.entries(want).filter(([f, t]) => !except.includes(f) && read(path.join(s.a, f)) !== t).map(([f]) => f);
	const status = (await ask(s.a, 'status', '--porcelain')).split('\n').filter((l) => l !== '' && !except.some((f) => l.includes(f)));
	return [...wrong, ...status];
}
async function restored(s: Scene, name: string, r: Run, except: string[] = []): Promise<void> {
	check(s, name + ': 終了コード 0 で、戻したと書く', r.code === 0 && r.out.includes(Restored), brief(r));
	const wrong = await old(s, except);
	check(s, name + ': 取り込む前の中身に戻る', wrong.length === 0, wrong);
	check(s, name + ': 印も記録も一覧も残らない', left(s).length === 0, left(s));
}

/** 印を手で置く。取り込みを流さずに、半端な形を作るとき */
async function handMark(s: Scene): Promise<void> {
	put(s.git, Files.mark, JSON.stringify({ startedMs: Date.now(), head: await git(s.a, 'rev-parse', 'HEAD'), upstream: 'origin/develop' }));
}
/** 印と、残った index.lock の時刻をずらす */
function shiftMark(s: Scene, ms: number): void {
	const file = path.join(s.git, Files.mark);
	const m = JSON.parse(read(file)) as { startedMs: number };
	m.startedMs += ms;
	const at = new Date(fs.statSync(file).mtimeMs + ms);
	fs.writeFileSync(file, JSON.stringify(m));
	for (const f of [file, path.join(s.git, 'index.lock')]) { if (fs.existsSync(f)) { fs.utimesSync(f, at, at); } }
}
const markTime = (s: Scene): number => fs.statSync(path.join(s.git, Files.mark)).mtimeMs;
/** 相手の側で 1 つ commit して送る */
async function theirs(s: Scene, change: (b: string) => Promise<void>): Promise<void> {
	const b = path.join(s.dir, 'b');
	if (!fs.existsSync(b)) { await git(s.dir, 'clone', '-q', '-c', 'core.autocrlf=false', fwd(path.join(s.dir, 'o.git')), 'b'); }
	await change(b);
	await git(b, 'commit', '-qm', '相手'); await git(b, 'push', '-q');
}
/** 狙った所で待たせて流す。着く前に終われば reached は false */
async function holdAt(s: Scene, stage: 'write' | 'remove' | 'mark', word: string, during: (f: string) => Promise<void>, env: NodeJS.ProcessEnv = {}): Promise<{ reached: boolean; r: Run }> {
	const f = fwd(path.join(s.dir, 'at-' + stage));
	let over = false;
	const going = recover(s, word, { SAFE_PUSH_TEST_RECOVER_HOLD: stage + '|' + f, ...env }).then((r) => { over = true; return r; });
	while (!over && !fs.existsSync(f + '-reached')) { await sleep(50); }
	const reached = fs.existsSync(f + '-reached');
	if (reached) { await during(f); }
	fs.writeFileSync(f + '-stop', 'x');
	return { reached, r: await going };
}
/** 本体の隣の recover.ts の関数。無ければ null */
async function fromRecover(name: string): Promise<((...a: unknown[]) => unknown) | null> {
	const file = path.join(path.dirname(main), 'recover.ts');
	if (!fs.existsSync(file)) { return null; }
	const m = await import(pathToFileURL(file).href) as Record<string, unknown>;
	return typeof m[name] === 'function' ? m[name] as (...a: unknown[]) => unknown : null;
}
/** Git for Windows の sh。PATH に無くても見つける */
async function shell(): Promise<string> {
	const file = path.resolve(await git(work, '--exec-path'), '..', '..', '..', 'bin', 'sh.exe');
	if (!fs.existsSync(file)) { throw new Error('材料: sh が見つからない'); }
	return file;
}
const Targets = [...Half.restore, ...Half.remove];
const AiLine = 'AI エージェントは、この表示を利用者に見せ、指示を受けてから';

// ---- 場面 ----

type Entry = [number, string, () => Promise<Scene>];
const Scenes: Entry[] = [
	[50, '早送りの途中で強制終了 → 入口を通して表示 → 戻す → 同期', async () => {
		const s = copy('t50');
		await cut(s, 'smudge');
		check(s, '止まった所で index.lock が残っている (材料の確かめ)', fs.existsSync(path.join(s.git, 'index.lock')) && read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n');
		const before = snap(s);
		const originals = new Map(Targets.filter((n) => fs.existsSync(path.join(s.a, n))).map((n) => [n, fs.readFileSync(path.join(s.a, n))]));
		// 入口は、試す本体の側のもの。今の src を起こさない
		const bin = path.resolve(path.dirname(main), '..', '..', 'bin');
		const env = { ...Env, ...recoverEnv(s) };
		let word = '';
		for (const [name, file, args] of [
			['safe-push.cmd', 'cmd', ['/d', '/c', path.join(bin, 'safe-push.cmd'), s.a, '--recover']],
			['bin/safe-push', await shell(), [fwd(path.join(bin, 'safe-push')), fwd(s.a), '--recover']],
		] as [string, string, string[]][]) {
			const r = { ...await exec(file, args, work, env), git: [] };
			// 止まってから 5 分以内なので、入口から起こした親は、残った回と時刻では見分けられない
			check(s, name + ': 自分の親を、残った回と取り違えない', !(r.out + r.err).includes('まだ動いています') && r.code === 3, brief(r));
			word = displayed(s, name, r, Targets);
			check(s, name + ': 残ったロックを出す', r.out.includes('.git/index.lock'), brief(r));
			check(s, name + ': ホスト名を出さない', !(r.out + r.err).toLowerCase().includes(os.hostname().toLowerCase()));
			same(s, name, before);
			noKeep(s, name);
		}
		const r = await recover(s, orZero(word));
		await restored(s, '戻す', r);
		check(s, '戻す: 件数を書く', r.out.includes('戻した 4 件') && r.out.includes('除いた 1 件') && r.out.includes('消したロック 1 件'), brief(r));
		check(s, '戻す: index.lock が残らない', !fs.existsSync(path.join(s.git, 'index.lock')));
		check(s, '戻す: 自分で書いた分は無いと書く', r.out.includes('自分で書いた分は見つかりませんでした'), brief(r));
		const [kept, ...more] = keeps(s);
		check(s, '控えが 1 つ出来て、info.json がある', kept != null && more.length === 0 && fs.existsSync(path.join(kept, 'info.json')) && fs.existsSync(path.join(kept, 'index')), keeps(s));
		const bad = [...originals].filter(([n, b]) => { try { return !fs.readFileSync(path.join(kept ?? '', 'files', n)).equals(b); } catch { return true; } }).map(([n]) => n);
		check(s, '控えの中身が、戻す前と同じ', bad.length === 0, bad);
		const last = await run(s);
		check(s, '同期: 終了コード 0 で、上流の中身が揃う', last.code === 0 && fresh(s) && left(s).length === 0, brief(last));
		return s;
	}],
	[51, '人の書き足し ・ 新しい名前への書きかけ ・ git add した中身がある', async () => {
		const s = await half('t51'); unlock(s);
		put(s.a, 'day.md', day('行 1 上流', '人が書いた\n')); put(s.a, NewName, '人が作った\n'); put(s.a, 'other.md', '対象でない書きかけ\n');
		const added = Buffer.from([0x61, 0x00, 0xff, 0x0d, 0x0a, 0xe3, 0x81]);
		fs.writeFileSync(path.join(s.a, 'c.md'), added); await git(s.a, 'add', '--', 'c.md'); put(s.a, 'c.md', 'c.md 2 上流\n');
		const r = await recover(s);
		const word = displayed(s, '表示', r, [...Targets, NewName]);
		const stars = [...Targets, NewName].filter((n) => row(r.out, n).star).sort();
		check(s, '★ が、書いた名前だけに付く', stars.join() === ['c.md', 'day.md', NewName].sort().join(), stars);
		check(s, 'add した中身だけが違う名前に、そう添える', row(r.out, 'c.md').line.includes('add した中身') && !row(r.out, 'day.md').line.includes('add した中身'), row(r.out, 'c.md').line);
		const done = await recover(s, orZero(word));
		await restored(s, '戻す', done, ['other.md']);
		check(s, '戻す: 対象でない書きかけは変わらない (実装の前から通る)', read(path.join(s.a, 'other.md')) === '対象でない書きかけ\n');
		check(s, '戻す: 書き足す名前を並べる', ['c.md', 'day.md', NewName].every((n) => done.out.split('\n').some((l) => l.trim().startsWith(n))), brief(done));
		const kept = keeps(s)[0] ?? '';
		check(s, '控えに、書いた中身がある', read(path.join(kept, 'files', 'day.md')) === day('行 1 上流', '人が書いた\n') && read(path.join(kept, 'files', NewName)) === '人が作った\n');
		let staged: Buffer | null = null;
		try { staged = fs.readFileSync(path.join(kept, 'staged', 'c.md')); } catch { /* 無い */ }
		check(s, 'add した中身が、文字でなくても、そのまま staged/ にある', staged != null && staged.equals(added), staged?.toString('hex') ?? '無い');
		check(s, 'staged/ には、ほかの名前を入れない', fs.existsSync(path.join(kept, 'staged')) && fs.readdirSync(path.join(kept, 'staged')).join() === 'c.md');
		return s;
	}],
	[52, 'worktree ・ ブランチだけが古い ・ 関係ないロック', async () => {
		const s = copy('t52');
		await git(s.a, 'switch', '-qc', 'side'); await git(s.a, 'worktree', 'add', '-q', '../wt', 'develop');
		s.a = path.join(s.dir, 'wt');
		s.git = path.resolve(await git(s.a, 'rev-parse', '--absolute-git-dir'));
		await cut(s, 'ref');
		// 強制終了の順で、git が自分で消すことがある (i261231-02)。見たいのは消す条件なので、無ければ同じ名前で置く
		const own = [path.join(s.git, 'HEAD.lock'), path.join(s.common, 'refs', 'heads', 'develop.lock')];
		const placed = own.filter((f) => !fs.existsSync(f));
		for (const f of placed) { fs.writeFileSync(f, ''); }
		s.log.push('  (残っていなかったので、試験が置いたロック: ' + placed.length + ' 個)');
		const other = path.join(s.common, 'refs', 'heads', 'side.lock');
		fs.writeFileSync(other, ''); const hourAgo = new Date(markTime(s) - 60 * 60 * 1000); fs.utimesSync(other, hourAgo, hourAgo);
		const before = snap(s);
		const r = await recover(s);
		const word = displayed(s, '表示', r, [...Half.restore, 'z.md', ...Half.remove, NewName]);
		check(s, '表示: 消すロックに、今のブランチのものと HEAD のものを出す', r.out.includes('refs/heads/develop.lock') && r.out.includes('HEAD.lock'), brief(r));
		same(s, '表示', before);
		await restored(s, '戻す', await recover(s, orZero(word)));
		check(s, '戻す: 共通の側と worktree の側のロックが消える', own.every((f) => !fs.existsSync(f)), own.filter((f) => fs.existsSync(f)).map((f) => path.basename(f)));
		check(s, '戻す: 関係ないロックは残る (実装の前から通る)', fs.existsSync(other));
		return s;
	}],
	[53, 'rebase の切り替えがふつうに失敗した形', async () => {
		const s = copy('t53');
		put(s.a, 'other.md', '手元\n'); await git(s.a, 'commit', '-qm', '手元', '--', 'other.md');
		const before = await heads(s);
		const first = await busy(s);
		check(s, '作業フォルダが半端で、途中のフォルダは無い (材料の確かめ)', first.code === 3 && read(path.join(s.a, 'c.md')) === 'c.md 2 上流\n' && !fs.existsSync(path.join(s.git, 'rebase-merge')), brief(first));
		const word = displayed(s, '表示', await recover(s), [...Targets, 'other.md', NewName]);
		await restored(s, '戻す', await recover(s, orZero(word)));
		check(s, '戻す: 手元の commit が残る (実装の前から通る)', await heads(s) === before);
		const last = await run(s);
		check(s, '同期: 両方の変更が揃う', last.code === 0 && fresh(s) && await ask(s.dir, '--git-dir', 'o.git', 'show', 'develop:other.md') === '手元', brief(last));
		return s;
	}],
	[54, '合言葉: 違う ・ 名前が増えた後 ・ 中身だけ変わった後', async () => {
		const s = await half('t54');
		const Moved = '前に表示したときから、対象が変わりました。まだ何も変えていません';
		const before = snap(s);
		const wrong = await recover(s, '00000000');
		refused(s, '違う合言葉', wrong, 3, [Moved], before);
		check(s, '違う合言葉: 新しい表示を続けて出す', wordOf(wrong) !== '' && Targets.every((n) => row(wrong.out + wrong.err, n).shown), brief(wrong));
		const first = wordOf(await recover(s));
		put(s.a, NewName, '後から作った\n');
		const more = snap(s);
		const r = await recover(s, orZero(first));
		refused(s, '名前が増えた後', r, 3, [Moved, NewName], more);
		noKeep(s, 'ここまで');
		const second = wordOf(await recover(s));
		check(s, '名前が増えると、合言葉が変わる', first !== '' && second !== '' && first !== second, { first, second });
		put(s.a, 'day.md', day('行 1 上流', '間に書いた\n'));
		check(s, '中身だけ変わっても、合言葉は同じ', second !== '' && wordOf(await recover(s)) === second);
		await restored(s, '中身だけ変わった後に戻す', await recover(s, orZero(second)));
		check(s, '間に書いた中身も、控えにある', read(path.join(keeps(s)[0] ?? '', 'files', 'day.md')) === day('行 1 上流', '間に書いた\n'));
		return s;
	}],
	[55, '控えられない: 読めない', async () => {
		const s = await half('t55-read');
		const word = wordOf(await recover(s));
		const close = await openFile(s, 'c.md', 'None');
		const before = snap(s);
		const r = await recover(s, orZero(word));
		refused(s, '読めないファイル', r, 1, ['控えを作れませんでした', 'c.md', '何も変えていません'], before);
		await close();
		noKeep(s, '読めないファイル');
		return s;
	}],
	[55, '控えられない: リンク', async () => {
		const s = await half('t55-link');
		const outside = path.join(s.dir, 'outside'); fs.mkdirSync(outside); put(outside, 'x.md', '外のファイル\n');
		fs.rmSync(path.join(s.a, 'c.md')); fs.symlinkSync(outside, path.join(s.a, 'c.md'), 'junction');
		const before = snap(s);
		refused(s, 'リンク', await recover(s), 3, ['自動では戻せない名前があります', 'c.md'], before);
		check(s, 'リンク: 外のファイルに触らない (実装の前から通る)', read(path.join(outside, 'x.md')) === '外のファイル\n');
		return s;
	}],
	[55, '控えられない: 大小だけが違う名前', async () => {
		const s = copy('t55-case');
		await theirs(s, async (b) => { await git(b, 'mv', 'c.md', 'C.md'); });
		await git(s.a, 'fetch', '-q'); await handMark(s);
		put(s.a, 'c.md', 'c.md 2 上流\n');
		const tree = async (rev: string): Promise<string> => (await ask(s.a, 'ls-tree', '--name-only', rev)).split('\n').filter((n) => n.toLowerCase() === 'c.md').join();
		check(s, '手元は c.md、先は C.md で、作業フォルダは半端 (材料の確かめ)', await tree('HEAD') === 'c.md' && await tree('origin/develop') === 'C.md' && (await ask(s.a, 'status', '--porcelain')).includes(' M c.md'), await ask(s.a, 'status', '--porcelain'));
		const before = snap(s);
		const r = await recover(s);
		refused(s, '大小だけが違う名前', r, 3, ['自動では戻せない名前があります', 'c.md', 'C.md'], before);
		return s;
	}],
	...([['ファイルがフォルダになる', 'x', 'x/y'], ['フォルダがファイルになる', 'x/y', 'x']] as [string, string, string][]).map(([how, from, to], i): Entry => [55, '控えられない: ' + how, async () => {
		const s = copy('t55-swap' + i);
		const place = (top: string, rel: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(top, rel)), { recursive: true }); put(top, rel, text); };
		await git(s.a, 'pull', '-q', '--ff-only');
		place(s.a, from, '前\n'); await git(s.a, 'add', '--', from); await git(s.a, 'commit', '-qm', '前'); await git(s.a, 'push', '-q');
		await theirs(s, async (b) => { await git(b, 'rm', '-q', '--', from); fs.rmSync(path.join(b, 'x'), { recursive: true, force: true }); place(b, to, '後\n'); await git(b, 'add', '--', to); });
		await git(s.a, 'fetch', '-q'); await handMark(s);
		fs.rmSync(path.join(s.a, 'x'), { recursive: true, force: true }); place(s.a, to, '後\n');
		const status = await ask(s.a, 'status', '--porcelain', '-uall');
		check(s, how + ': 入れ替わった形になっている (材料の確かめ)', status.includes(' D ' + from) && status.includes('?? ' + to), status);
		const before = snap(s);
		refused(s, how, await recover(s), 3, ['自動では戻せない名前があります', from, to], before);
		return s;
	}]),
	[55, '控えられない: 置き場がリポジトリの中 ・ 指定が無い', async () => {
		const s = await half('t55-inside');
		const link = path.join(s.dir, 'link'); fs.symlinkSync(s.a, link, 'junction');
		const word = orZero(wordOf(await recover(s)));
		const before = snap(s);
		for (const [name, dir] of [['リポジトリの中', path.join(s.a, 'keep')], ['.git の中', path.join(s.git, 'keep')], ['リンクの先がリポジトリの中', path.join(link, 'keep')]] as [string, string][]) {
			refused(s, name, await recover(s, word, { AI_AGENT_TOOLS_RECOVER_DIR: dir }), 5, ['控えの置き場が、リポジトリの中にあります', '何も変えていません'], before);
		}
		refused(s, '試験中の印があるのに指定が無い', await recover(s, word, { AI_AGENT_TOOLS_RECOVER_DIR: '' }), 5, ['AI_AGENT_TOOLS_RECOVER_DIR'], before);
		return s;
	}],
	[55, '控えられない: 空き不足 ・ 戻せない名前 (関数を直に呼ぶ)', async () => {
		const s = copy('t55-pure');
		// 空き: 合計の大きさに、余裕 (100 MB) を足して比べる
		const room = await fromRecover('enoughRoom');
		const MB = 1024 * 1024;
		check(s, '空きが、合計と余裕に足りなければ、足りないと言う', room != null && room(10 * MB, 109 * MB) === false && room(10 * MB, 111 * MB) === true);
		// Windows では作れない名前なので、判定だけを見る
		const bad = await fromRecover('badNames');
		const names = (list: string[], fold: boolean): string[] => (bad == null ? ['(無い)'] : (bad(list, fold) as { name: string }[]).map((b) => b.name).sort());
		check(s, '改行か先頭の " を含む名前を、戻せないと言う', names(['a.md', 'b\nc.md', '"d.md', 'e".md'], true).join('|') === ['"d.md', 'b\nc.md'].join('|'), names(['a.md', 'b\nc.md', '"d.md', 'e".md'], true));
		check(s, '大小を区別する置き場では、大小だけが違う名前を通す', names(['a.md', 'A.md'], false).length === 0 && names(['a.md', 'A.md'], true).length === 2, names(['a.md', 'A.md'], false));
		check(s, '名前の頭が同じだけの別の名前を、親フォルダと取り違えない', names(['x', 'x-y', 'x.md', 'xy/z'], true).length === 0 && names(['x', 'X/y'], true).length === 2, names(['x', 'x-y', 'x.md', 'xy/z'], true));
		return s;
	}],
	[56, '控えた後、書き換える直前に、人が書いた', async () => {
		const s = await half('t56');
		const word = orZero(wordOf(await recover(s)));
		let before = snap(s);
		const { reached, r } = await holdAt(s, 'write', word, async () => { put(s.a, 'day.md', day('行 1 上流', '控えた後に書いた\n')); before = snap(s); });
		check(s, '控えた後の所まで進む', reached, brief(r));
		refused(s, '控えた後に書き換わった', r, 1, ['控えている間に、ファイルが書き換わりました', 'day.md', '何も変えていません'], before);
		check(s, '控えた後に書き換わった: 印が残る (実装の前から通る)', fs.existsSync(path.join(s.git, Files.mark)));
		noKeep(s, '控えた後に書き換わった');
		return s;
	}],
	[56, '控えた後、書き換えを始められる時間を過ぎた', async () => {
		const s = await half('t56-late');
		const word = orZero(wordOf(await recover(s)));
		const before = snap(s);
		const limit = scaled(20 * 1000);
		const from = Date.now();
		const { reached, r } = await holdAt(s, 'write', word, async () => { await sleep(from + limit + 2000 - Date.now()); }, { SAFE_PUSH_TEST_RUN_MS: String(limit) });
		check(s, '控えた後の所まで進む', reached, brief(r));
		refused(s, '時間を過ぎた', r, 1, ['時間がかかりすぎたため、書き換えを始めずに止めました', '何も変えていません'], before);
		noKeep(s, '時間を過ぎた');
		await restored(s, 'もう一度、最初の合言葉で戻す', await recover(s, word));
		return s;
	}],
	[57, 'ロック: 印から離れた index.lock ・ 表示の後に替わった ・ 対象でないロック', async () => {
		const s = await half('t57');
		const lock = path.join(s.git, 'index.lock');
		if (!fs.existsSync(lock)) { fs.writeFileSync(lock, ''); s.log.push('  (残っていなかったので、試験が index.lock を置いた)'); }
		const set = (ms: number): void => { const t = new Date(markTime(s) + ms); fs.utimesSync(lock, t, t); };
		set(20 * 60 * 1000);
		let before = snap(s);
		refused(s, '20 分離れたロック', await recover(s), 3, ['止まった回のものと確かめられないロックがあります', '.git/index.lock', '何も変えずに止めました'], before);
		set(1000);
		const word = orZero(wordOf(await recover(s)));
		fs.rmSync(lock); fs.writeFileSync(lock, 'x'); set(2000);
		before = snap(s);
		refused(s, '表示の後に替わったロック', await recover(s, word), 3, ['前に表示したときから、対象が変わりました'], before);
		noKeep(s, 'ここまで');
		put(s.git, 'packed-refs.lock', '');
		const r = await recover(s);
		check(s, '対象でないロックは、消さないものとして出す', r.out.includes('ほかに残っているロック') && r.out.includes('.git/packed-refs.lock'), brief(r));
		await restored(s, '対象でないロックがあるまま戻す', await recover(s, orZero(wordOf(r))));
		check(s, '対象でないロックは残る (実装の前から通る)', fs.existsSync(path.join(s.git, 'packed-refs.lock')));
		return s;
	}],
	[58, '残った git ・ 動いている別の同期', async () => {
		const s = await half('t58');
		const word = orZero(wordOf(await recover(s)));
		const now = new Date(); fs.utimesSync(path.join(s.git, Files.mark), now, now);
		// 標準入力を待ち続ける git
		const c = spawn('git', ['-C', fwd(s.a), 'hash-object', '--stdin'], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
		let gone = false; c.on('exit', () => { gone = true; });
		await sleep(1000);
		check(s, '同じころに始まった git が動いている (材料の確かめ)', !gone && c.pid != null);
		const before = snap(s);
		for (const [name, w] of [['表示', null], ['戻す', word]] as [string, string | null][]) {
			refused(s, '残った git ・ ' + name, await recover(s, w), 1, ['止まった回のころに始まった git が、まだ動いています', String(c.pid), '何も変えていません'], before);
		}
		check(s, '残った git を止めない (実装の前から通る)', !gone);
		c.stdin?.end();
		while (!gone) { await sleep(50); }
		// 本番と同じく、場面で絞らない回。別のリポジトリの git にも当たる (並べて流す別の場面の git も、一緒に当たってよい)
		const elsewhere = path.join(s.dir, 'elsewhere'); await git(s.dir, 'init', '-q', 'elsewhere');
		const far = spawn('git', ['-C', fwd(elsewhere), 'hash-object', '--stdin'], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
		let farGone = false; far.on('exit', () => { farGone = true; });
		await sleep(1000);
		refused(s, '別のリポジトリの git (絞らない)', await recover(s, null, { SAFE_PUSH_TEST_PROCESS_MATCH: '' }), 1, ['止まった回のころに始まった git が、まだ動いています', String(far.pid), '何も変えていません'], before);
		check(s, '別のリポジトリの git を止めない (実装の前から通る)', !farGone);
		far.stdin?.end();
		while (!farGone) { await sleep(50); }
		const lock = path.join(s.git, 'safe-push.lock');
		const body = JSON.stringify({ host: os.hostname(), pid: process.pid, startedMs: Date.now(), started: '' });
		fs.writeFileSync(lock, body);
		refused(s, '別の同期', await recover(s, word), 1, ['別の同期が動いています', '何も変えていません'], before);
		check(s, '別の同期のロックを消さない (実装の前から通る)', read(lock) === body);
		noKeep(s, 'どちらも');
		return s;
	}],
	[59, '戻す git の途中で強制終了 → もう一度', async () => {
		const s = await half('t59-git');
		// 印と時刻が離れていても、前の --recover の時刻から、自分のロックと分かる
		shiftMark(s, -60 * 60 * 1000);
		const word = orZero(wordOf(await recover(s)));
		const { reached } = await killAt(s, await arm(s, 'smudge'), ['--recover=' + word], recoverEnv(s));
		check(s, '戻す git の途中まで進む', reached);
		const lock = path.join(s.git, 'index.lock');
		if (reached && !fs.existsSync(lock)) { fs.writeFileSync(lock, ''); s.log.push('  (残っていなかったので、試験が index.lock を置いた)'); }
		const mid = await run(s);
		check(s, '途中で裏の同期が走っても、3 で止まる (実装の前から通る)', mid.code === 3, brief(mid));
		const first = keeps(s)[0] ?? '(無い)';
		const r = await recover(s);
		check(s, 'もう一度の表示: 前の回の控えの場所を出す', r.out.includes('前の回の控え') && r.out.includes(path.basename(first)), brief(r));
		check(s, 'もう一度の表示: 残った index.lock を、消すロックとして出す', r.code === 3 && r.out.includes('.git/index.lock'), brief(r));
		await restored(s, 'もう一度戻す', await recover(s, orZero(wordOf(r))));
		check(s, '前の回の控えが残っている', fs.existsSync(path.join(first, 'info.json')) && keeps(s).length === 2, keeps(s).map((p) => path.basename(p)));
		return s;
	}],
	...(['remove', 'mark'] as const).map((stage): Entry => [59, (stage === 'remove' ? '戻した後、除く前' : '全部済み、印を消す前') + 'で強制終了 → もう一度', async () => {
		const s = await half('t59-' + stage);
		const word = orZero(wordOf(await recover(s)));
		const f = fwd(path.join(s.dir, 'at-' + stage));
		const { reached } = await killAt(s, f, ['--recover=' + word], recoverEnv(s, { SAFE_PUSH_TEST_RECOVER_HOLD: stage + '|' + f }));
		check(s, '狙った所まで進む', reached);
		const r = await recover(s);
		if (stage === 'remove') {
			const w = displayed(s, 'もう一度の表示', r, Half.remove);
			check(s, 'もう一度の表示: 戻し終えた名前は出さない', r.code === 3 && Half.restore.every((n) => !row(r.out, n).shown), brief(r));
			await restored(s, 'もう一度戻す', await recover(s, orZero(w)));
		}
		else {
			check(s, 'もう一度の表示: 終了コード 0 で、戻すものは無いと書く', r.code === 0 && r.out.includes('戻すものはありません'), brief(r));
			check(s, '取り込む前の中身に戻っている', (await old(s)).length === 0, await old(s));
		}
		const last = await run(s);
		check(s, '同期: 終了コード 0 で、上流の中身が揃う', last.code === 0 && fresh(s) && left(s).length === 0, brief(last));
		return s;
	}]),
	[60, '戻すファイルを、別のアプリが開いている → 閉じて、もう一度', async () => {
		const s = await half('t60');
		const word = orZero(wordOf(await recover(s)));
		const close = await openFile(s, 'c.md');
		const r = await recover(s, word);
		await close();
		check(s, '終了コード 1 で、途中まで戻したことと、残りと、控えの場所を書く', r.code === 1 && ['途中まで戻しました', '残り', '控え: ', '--recover'].every((w) => (r.out + r.err).includes(w)), brief(r));
		check(s, '開いているアプリを閉じるように書く', (r.out + r.err).includes('開いているアプリを閉じて'), brief(r));
		check(s, '印が残る (実装の前から通る)', fs.existsSync(path.join(s.git, Files.mark)));
		await restored(s, 'もう一度戻す', await recover(s, orZero(wordOf(await recover(s)))));
		return s;
	}],
	...([
		['印が無い', 'none', false, 0, ['途中で止まった取り込みはありません', '何もしていません'], async () => { /* 作ったまま */ }],
		['印が無く、ブランチが外れている', 'none-detached', false, 0, ['途中で止まった取り込みはありません'], async (s) => { put(s.git, 'HEAD', head0 + '\n'); }],
		['半端で、上流が無い', 'noup', true, 5, ['ブランチに上流がありません'], async (s) => { await git(s.a, 'config', '--unset', 'branch.develop.remote'); }],
		['半端で、ブランチが外れている', 'detached', true, 5, ['ブランチの先頭を指していません'], async (s) => { put(s.git, 'HEAD', head0 + '\n'); }],
		['印が読めない', 'torn', true, 3, ['止まったときの印を読めない', 'ai-agent-tools'], async (s) => { put(s.git, Files.mark, '{"startedMs":17'); }],
		['印の HEAD が空', 'nohead', true, 3, ['止まったときの印を読めない'], async (s) => { put(s.git, Files.mark, JSON.stringify({ ...JSON.parse(read(path.join(s.git, Files.mark))) as object, head: '' })); }],
		['止まった後に HEAD が動いた', 'moved', true, 3, ['止まった後に、ブランチが動いています', '何も変えずに止めました'], async (s) => {
			await git(s.a, 'update-ref', 'refs/heads/develop', await git(s.a, 'commit-tree', head0 + '^{tree}', '-p', head0, '-m', '人の commit'));
		}],
		['rebase の途中', 'rebasing', true, 3, ['rebase の途中の状態が残っている'], async (s) => { fs.mkdirSync(path.join(s.git, 'rebase-merge')); }],
		['判定の git が失敗する', 'broken', true, 1, ['確かめられませんでした', '何も変えていません'], async (s) => { unlock(s); put(s.git, 'index', 'こわれた'); }],
	] as [string, string, boolean, number, string[], (s: Scene) => Promise<void>][]).map(([name, id, from, code, words, prepare]): Entry => [61, '動かない場面: ' + name, async () => {
		const s = from ? await half('t61-' + id) : copy('t61-' + id);
		await prepare(s);
		const before = snap(s);
		refused(s, '表示', await recover(s), code, words, before);
		refused(s, '合言葉つき', await recover(s, '00000000'), code, words, before);
		noKeep(s, 'どちらも');
		return s;
	}]),
	[68, '試験だけの環境変数は、試験中の印が無ければ効かない (関数を直に呼ぶ)', async () => {
		const s = copy('t68');
		const read3 = await fromRecover('testHooks');
		const given = { SAFE_PUSH_TEST_RECOVER_HOLD: 'write|D:/dummy/x', SAFE_PUSH_TEST_RECOVER_WAIT_MS: '1', SAFE_PUSH_TEST_PROCESS_MATCH: 'D:/dummy/' };
		const none = JSON.stringify({ hold: '', waitMs: 30000, match: '' });
		const got = (env: Record<string, string>): string => (read3 == null ? '(無い)' : JSON.stringify(read3(env)));
		check(s, '印があれば効く', got({ ...given, AI_AGENT_TOOLS_TESTING: '1' }) === JSON.stringify({ hold: given.SAFE_PUSH_TEST_RECOVER_HOLD, waitMs: 1, match: 'D:/dummy/' }), got({ ...given, AI_AGENT_TOOLS_TESTING: '1' }));
		check(s, '印が無ければ、3 つとも無視する', got(given) === none, got(given));
		check(s, '印が 1 でなければ、3 つとも無視する', got({ ...given, AI_AGENT_TOOLS_TESTING: '0' }) === none && got({ ...given, AI_AGENT_TOOLS_TESTING: '' }) === none);
		return s;
	}],
	[69, '残った git とみなすプロセスの名前 (関数を直に呼ぶ)', async () => {
		const s = copy('t69');
		const isGit = await fromRecover('isSyncProcess');
		const hit = (name: string, command: string): boolean | null => (isGit == null ? null : isGit(name, command) as boolean);
		check(s, 'git と、git が起こす子と、safe-push の本体に当たる', [['git.exe', 'git pull --rebase'], ['git', 'git status'], ['git-remote-https.exe', 'git-remote-https origin'], ['node.exe', 'node D:/dummy/src/safe-push/main.ts D:/dummy/v --all'], ['bun.exe', 'bun D:\\dummy\\src\\safe-push\\main.ts']].every(([n, c]) => hit(n, c) === true));
		check(s, 'Git Bash と Git CMD の窓には当たらない', hit('git-bash.exe', '"D:/dummy/Git/git-bash.exe"') === false && hit('git-cmd.exe', 'D:/dummy/Git/git-cmd.exe') === false && hit('Git-Bash.exe', '') === false);
		check(s, '見張りの git と、関係ない node には当たらない', hit('git.exe', 'git fsmonitor--daemon run') === false && hit('node.exe', 'node D:/dummy/main.ts') === false && hit('github.exe', '') === false);
		return s;
	}],
	[62, '引数の組み合わせ', async () => {
		const s = await half('t62');
		const before = snap(s);
		const Together = '--recover は、リポジトリだけと一緒に渡してください';
		const Shape = '合言葉の形が違います';
		for (const [args, word] of [[['--recover', '--all'], Together], [['--all', '--recover=1a2b3c4d'], Together], [['--recover', 'c.md'], Together], [['--recover=xyz'], Shape], [['--recover=1a2b3c4'], Shape], [['--recover=1a2b3c4d5'], Shape], [['--recover=1A2B3C4G'], Shape], [['--recover='], Shape]] as [string[], string][]) {
			const r = await run(s, args, recoverEnv(s));
			check(s, args.join(' ') + ': 終了コード 5 (実装の前から通る)', r.code === 5, brief(r));
			check(s, args.join(' ') + ': 文で、何が違うかを書く', r.err.includes(word), brief(r));
		}
		same(s, '全部の後 (実装の前から通る)', before);
		const help = await run(s, ['--help']);
		check(s, '--help に、表示と戻し方が出る', help.code === 0 && help.out.includes('--recover ') && help.out.includes('--recover=<合言葉>'), brief(help));
		return s;
	}],
	[63, 'ふつうの同期は、半端な置き場で何も戻さず、控えも作らない (守り)', async () => {
		const s = await half('t63');
		const before = snap(s);
		const lists = [Files.restore, Files.remove].map((f) => 'a/.git/' + f);
		for (const [name, args] of [['--all', ['--all']], ['名指し', ['other.md']]] as [string, string[]][]) {
			const r = await run(s, args, recoverEnv(s));
			check(s, name + ': 終了コード 3 (実装の前から通る)', r.code === 3, brief(r));
			same(s, name + ' (実装の前から通る)', before, lists);
		}
		const shown = snap(s);
		for (const n of [1, 2]) {
			const r = await recover(s);
			check(s, '合言葉なしの ' + n + ' 回目: 終了コード 3 で、表示だけ', r.code === 3 && r.out.includes(Shown), brief(r));
			same(s, '合言葉なしの ' + n + ' 回目 (実装の前から通る)', shown);
		}
		noKeep(s, '全部の後 (実装の前から通る)');
		return s;
	}],
	...(['一覧だけがあり、記録は始まっていない', '記録で始まっていない', '半端'] as const).map((how, i): Entry => [64, 'ふつうの同期と答えが揃う: ' + how, async () => {
		const s = i === 2 ? await half('t64-half') : copy('t64-' + i);
		if (i < 2) {
			await cut(s, 'fetch');
			// 取得は止まったので、相手の変更を上流の控えに入れる。書き換えは始まっていない
			await git(s.a, 'fetch', '-q'); put(s.a, 'day.md', day('行 1', '人が書いた\n'));
			if (i === 0) { put(s.git, Files.restore, 'day.md\n'); }
			check(s, '記録があり、先が進んでいて、違うのは書いた 1 件だけ (材料の確かめ)', fs.existsSync(path.join(s.git, Files.trace)) && await ask(s.a, 'rev-parse', 'origin/develop') === head1 && await ask(s.a, 'status', '--porcelain') === ' M day.md', await ask(s.a, 'status', '--porcelain'));
		}
		const before = snap(s);
		const r = await recover(s);
		if (i === 1) {
			refused(s, '--recover', r, 0, ['作業フォルダは半端ではありません', '戻すものはありません'], before);
			check(s, '--recover: 印は残す (実装の前から通る)', fs.existsSync(path.join(s.git, Files.mark)));
		}
		else {
			displayed(s, '--recover', r, i === 0 ? ['day.md'] : Targets);
			same(s, '--recover', before);
		}
		const next = await run(s);
		check(s, 'ふつうの同期は ' + (i === 1 ? '0 で進む' : '3 で止まる') + ' (実装の前から通る)', next.code === (i === 1 ? 0 : 3), brief(next));
		return s;
	}]),
	[65, '合言葉つきのコマンドのすぐ上に、AI への 1 行が出る', async () => {
		const s = await half('t65');
		for (const [name, w] of [['1 回目の表示', null], ['合言葉が違って出し直した表示', '00000000']] as [string, string | null][]) {
			const r = await recover(s, w);
			const lines = (r.out + r.err).split('\n').map((l) => l.trim()).filter((l) => l !== '');
			const at = lines.findIndex((l) => /--recover=[0-9a-f]{8}\b/.test(l));
			check(s, name + ': コマンドのすぐ上に「' + AiLine + '」がある', at > 0 && lines[at - 1].includes(AiLine), brief(r));
		}
		const none = await recover(copy('t65-none'));
		check(s, '戻すものが無い回は、コマンドも AI への 1 行も出さない', none.code === 0 && !none.out.includes(AiLine) && wordOf(none) === '', brief(none));
		return s;
	}],
	[66, '.git/HEAD の行末が CRLF', async () => {
		const s = await half('t66');
		put(s.git, 'HEAD', 'ref: refs/heads/develop\r\n');
		const r = await recover(s);
		const word = displayed(s, '表示', r, Targets);
		check(s, '表示: ブランチの名前は git に聞き直す', r.git.includes('symbolic-ref'), r.git);
		await restored(s, '戻す', await recover(s, orZero(word)));
		return s;
	}],
	[67, '更新時刻だけが index と違うファイルがあっても、表示は index を書き換えない', async () => {
		const s = await half('t67'); unlock(s);
		const ago = new Date(Date.now() - 2 * 60 * 60 * 1000);
		fs.utimesSync(path.join(s.a, 'other.md'), ago, ago);
		// 同じ形の写しで、素の git status なら書き換わることを見る
		const twin = copy('t67-twin', s.dir);
		const hash = (x: Scene): string => crypto.createHash('sha256').update(fs.readFileSync(path.join(x.git, 'index'))).digest('hex');
		const was = hash(twin);
		await exec('git', ['status', '--porcelain'], twin.a, { ...Env, GIT_OPTIONAL_LOCKS: '1' });
		check(s, '素の git status は index を書き換える (材料の確かめ)', hash(twin) !== was);
		const before = snap(s);
		displayed(s, '表示', await recover(s), Targets);
		same(s, '表示 (実装の前から通る)', before);
		return s;
	}],
];

// 時間のかかる番を先に始めて、終わりを揃える
const Slow = [59, 50, 52, 53, 58];
Scenes.sort((x, y) => Number(Slow.includes(y[0])) - Number(Slow.includes(x[0])));
await play('safe-push の、途中で止まった取り込みを戻すコマンドのテスト', Scenes);
