/*
	issue の出力の固定試験 (課題 i261216-01)。
	src/issue/main.ts を役目で分ける前後で、--help・代表コマンドの出力・誤り時の stderr と終了コード (5) が変わらないことを見る。
	期待値は tools/40_test/golden/issue-output/ の保存ファイル。分ける前の版 (git の HEAD の src/issue) で --update して保存した。
	  保存のしかた: git archive HEAD src/issue で取り出し、ISSUE_MAIN にその main.ts を指定して --update を流す。
	実行系は bun と node の両方で回す (あるものだけ)。
	予期しない例外の出方と、入口の bin/issue.cmd も、ここで見る。ほかの issue の試験の多くは、同じプロセスで呼んで入口を通らないため (i261226-01 の 362-A)。
	本物のプロジェクトには触らない。tmp/ の下に小さなプロジェクトを作る。
*/
import './test-mark.ts';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const work = path.join(root, 'tmp', 'issue-output-tests');
const main = process.env.ISSUE_MAIN ?? path.join(root, 'src', 'issue', 'main.ts');
const goldenDir = path.join(here, 'golden', 'issue-output');
const update = process.argv.includes('--update');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: string = ''): void {
	if (ok) { pass++; console.log('  ✅ [OK] ' + name); }
	else { fail++; console.log('  ❌ [NG] ' + name + (detail ? '  ' + detail : '')); }
}

/** 使える実行系。bun と node の両方で回す */
function runtimes(): string[] {
	const out: string[] = [];
	for (const r of ['bun', 'node']) {
		if (spawnSync(r, ['--version'], { encoding: 'utf8' }).status === 0) out.push(r);
	}
	return out;
}

/** 1 ケースの材料。固定の課題 1 件を持つプロジェクトを作る */
function makeProject(name: string): string {
	const dir = path.join(work, name);
	fs.rmSync(dir, { recursive: true, force: true });
	const items = path.join(dir, 'notes', '40_issues', 'items', 'todo');
	fs.mkdirSync(items, { recursive: true });
	fs.writeFileSync(path.join(dir, 'notes', '40_issues', 'items', 'project-uuid.txt'),
		'schema: 2\nproject_uuid: 7b0c4e1a9f3d4a62b8d51c2e6f90a3b7\nproject_id: fixture\n');
	fs.writeFileSync(path.join(items, 'i261101-01-fixture.md'),
		'---\nschema: 1\nid: i261101-01\ntitle: 固定の課題\ngroup: fixture\ncreated: 2026-11-01\n---\n\n## やること\n- [未] 確かめる\n');
	return dir;
}

/** 出力のうち、一時フォルダと本体の場所だけを伏せる (実行ごとに変わるため) */
function scrub(text: string): string {
	const slash = (p: string): string => p.split('\\').join('/');
	return text.split(work).join('<TMP>').split(slash(work)).join('<TMP>')
		.split(root).join('<ROOT>').split(slash(root)).join('<ROOT>')
		.split('\r\n').join('\n');
}

type Case = { name: string; args: (proj: string) => string[]; exit5?: boolean };
const Cases: Case[] = [
	{ name: 'help', args: () => ['--help'] },
	{ name: 'check-json', args: (p) => ['check', '--root', p, '--json'] },
	{ name: 'list-json', args: (p) => ['list', '--root', p, '--json'] },
	{ name: 'show', args: (p) => ['show', 'i261101-01', '--root', p] },
	{ name: 'show-bad-id', args: (p) => ['show', 'i261101-0l', '--root', p], exit5: true },
	{ name: 'archive-id-0l', args: (p) => ['archive', 'i261101-0l', '--root', p] },
	{ name: 'todo-json', args: (p) => ['todo', 'i261101-01', '--root', p, '--json'] },
	{ name: 'search-json', args: (p) => ['search', '確かめ', '--root', p, '--json'] },
	// until を固定する。既定は実行日で、golden が実行日の入った出力になり、日が変わると落ちた (i261218-02)
	{ name: 'stats-json', args: (p) => ['stats', '--root', p, '--until', '2026-12-16', '--json'] },
	{ name: 'decide-list-json', args: (p) => ['decide', 'list', '--root', p, '--json'] },
	{ name: 'bad-new-no-group', args: (p) => ['new', '--title', 'x', '--root', p], exit5: true },
	{ name: 'bad-unknown-command', args: () => ['no-such-command'], exit5: true },
];

fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(goldenDir, { recursive: true });

for (const rt of runtimes()) {
	console.log('issue の出力の固定試験 (' + rt + ')');
	for (const c of Cases) {
		const proj = makeProject(c.name);
		const r = spawnSync(rt, [main, ...c.args(proj)], { encoding: 'utf8', cwd: root });
		const got = [
			'exit: ' + String(r.status),
			'--- stdout ---', scrub(r.stdout ?? ''),
			'--- stderr ---', scrub(r.stderr ?? ''),
		].join('\n');
		const file = path.join(goldenDir, c.name + '.txt');
		if (update) {
			if (rt === 'bun') fs.writeFileSync(file, got);
			check(c.name + ' (保存)', true);
			continue;
		}
		if (!fs.existsSync(file)) { check(rt + ' ' + c.name, false, '期待値が無い。--update で保存する'); continue; }
		const want = fs.readFileSync(file, 'utf8');
		check(rt + ' ' + c.name, want === got, want === got ? '' : '出力が期待値と違う: ' + file);
		if (c.exit5) check(rt + ' ' + c.name + ' の終了コード 5', r.status === 5, '実際は ' + String(r.status));
	}
}

/** 予期しない例外を起こす引数: --out に、在るフォルダを渡すと、HTML を置き換えられない */
function brokenArgs(proj: string): string[] {
	fs.mkdirSync(path.join(proj, 'out'), { recursive: true });
	return ['render', '--out', path.join(proj, 'out'), '--root', proj];
}
/** 処理系が落ちたときの最後の行 (node は「Node.js v…」、bun は「Bun v…」)。どちらで動いたかも分かる */
const crashedBy = (rt: string, err: string): boolean => (rt === 'bun' ? /^Bun v\d/m : /^Node\.js v\d/m).test(err);

if (!update) {
	for (const rt of runtimes()) {
		const proj = makeProject('crash');
		const r = spawnSync(rt, [main, ...brokenArgs(proj)], { encoding: 'utf8', cwd: root });
		// 文はパスと処理系で違うので、丸ごとは固定しない
		check(rt + ' 予期しない例外は、終了コード 1 で、標準エラーに理由と呼び出しの跡を出し、標準出力には何も出さない',
			r.status === 1 && r.stdout === '' && /EPERM|EISDIR|ENOTEMPTY/.test(r.stderr) && r.stderr.includes('render.ts') && crashedBy(rt, r.stderr), 'exit ' + r.status + ' ' + r.stdout + r.stderr);
	}
	if (process.platform === 'win32') {
		const cmd = path.join(root, 'bin', 'issue.cmd');
		const system = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32');
		/** PATH に rt だけがある窓から、入口を起こす。無ければ null */
		const entry = (rt: string, args: string[]): SpawnSyncReturns<string> | null => {
			const found = spawnSync('where.exe', [rt], { encoding: 'utf8' }).stdout.split(/\r?\n/).find((l) => l.toLowerCase().endsWith(rt + '.exe'));
			if (found === undefined) return null;
			const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
			const line = '"' + [cmd, ...args].map((a) => '"' + a + '"').join(' ') + '"';
			return spawnSync(path.join(system, 'cmd.exe'), ['/d', '/s', '/c', line], { encoding: 'utf8', cwd: root, env: { ...env, PATH: path.dirname(found) + ';' + system }, windowsVerbatimArguments: true });
		};
		for (const rt of runtimes()) {
			const proj = makeProject('entry');
			const ok = entry(rt, ['show', 'i261101-01', '--root', proj]);
			const want = fs.readFileSync(path.join(goldenDir, 'show.txt'), 'utf8');
			check('bin/issue.cmd から ' + rt + ' で起こしても、出力が main.ts を直に起こしたときと同じで、終了コード 0', ok !== null && ok.status === 0 && want === ['exit: 0', '--- stdout ---', scrub(ok.stdout), '--- stderr ---', scrub(ok.stderr)].join('\n'), 'exit ' + ok?.status + ' ' + ok?.stdout + ok?.stderr);
			const bad = entry(rt, ['no-such-command']);
			check('bin/issue.cmd から ' + rt + ' で起こしても、引数の誤りの終了コード 5 が返る', bad?.status === 5, 'exit ' + bad?.status);
			const crash = entry(rt, brokenArgs(proj));
			check('bin/issue.cmd から ' + rt + ' で起こしても、予期しない例外は終了コード 1 で、標準エラーに出る (動いたのが ' + rt + ' であることも見る)', crash !== null && crash.status === 1 && crash.stdout === '' && crashedBy(rt, crash.stderr), 'exit ' + crash?.status + ' ' + crash?.stderr);
		}
	}
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n結果: ${pass} 件 OK / ${fail} 件 NG`);
if (update) console.log('期待値を保存した (--update)。分ける前の HEAD の src/issue/main.ts (ISSUE_MAIN) で保存すること。');
process.exit(fail === 0 ? 0 : 1);
