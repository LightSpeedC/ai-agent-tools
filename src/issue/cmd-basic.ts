/** 基本の操作: check・init・new・show・choice */
import { SincePattern, checkProject, findProjectRoot } from './check.ts';
import { Failure, UsageError, initProject, newIssue, requireNumbersPlace, showIssue, todayJst } from './ops.ts';
import { ChoiceMax, nextChoice, reserveChoices } from './numbers.ts';
import { NumbersError, type Range } from './number-ranges.ts';
import { ExitOk, ExitFailed } from './exit.ts';
import { parseOptions, resolveExistingDir, existingRoot, bodyOf, type Options } from './args.ts';
import { label } from './output.ts';
import { autoRender } from './render-out.ts';

// ---- check ----

export function runCheck(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--todo-max', '--since'], flags: ['--json'], positionals: 0 });
	const todoMaxArg = o.values.get('--todo-max');
	if (todoMaxArg !== undefined && !/^[1-9]\d*$/.test(todoMaxArg)) throw new UsageError(`--todo-max は 1 以上の整数 (字数): ${todoMaxArg}`);
	const since = o.values.get('--since');
	if (since !== undefined && !SincePattern.test(since)) throw new UsageError(`--since は課題番号の頭 (例 i261208 ・ i261208-0a): ${since}`);
	const root = existingRoot(o);
	const result = checkProject(root, { todoMax: todoMaxArg === undefined ? undefined : Number(todoMaxArg), since });
	const errors = result.findings.filter((f) => f.level === 'error').length;
	const warnings = result.findings.length - errors;

	if (o.flags.has('--json')) {
		console.log(JSON.stringify({
			ok: errors === 0,
			errors,
			warnings,
			issues: result.issues,
			todo: result.todo,
			doing: result.doing,
			pending: result.pending,
			done: result.done,
			archived: result.archived,
			decisions: result.decisions,
			findings: result.findings,
		}));
	} else {
		for (const f of result.findings) console.log(label(f));
		const count = `課題 ${result.issues} 件 (未 ${result.todo} 件 ・ 着手 ${result.doing} 件${result.pending > 0 ? ` ・ 保留 ${result.pending} 件` : ''} ・ 済 ${result.done} 件 ・ archived ${result.archived} 件)`
			+ (result.decisions > 0 ? ` ・ 決定 ${result.decisions} 件` : '');
		if (errors > 0) console.log(`[NG] ${count}。エラー ${errors} 件 ・ 警告 ${warnings} 件`);
		else if (warnings > 0) console.log(`[OK] ${count}。エラー 0 件 ・ 警告 ${warnings} 件`);
		else console.log(`[OK] ${count}。問題なし`);
	}
	return errors > 0 ? ExitFailed : ExitOk;
}
// ---- init ----

export function runInit(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root'], flags: ['--new-id'], positionals: 0 });
	const rootArg = o.values.get('--root');
	const root = rootArg !== undefined ? resolveExistingDir(rootArg) : (findProjectRoot(process.cwd()) ?? process.cwd());
	const r = initProject(root, o.flags.has('--new-id'));
	if (r.result === 'created') console.log(`[OK] ${r.rel} を作った`);
	else if (r.result === 'moved') console.log(`[OK] 古い project-id.txt を ${r.rel} に移した (project_uuid は同じ値。project_id にフォルダ名を書いた)`);
	else if (r.result === 'replaced') console.log(`[OK] ${r.rel} の project_uuid を振り直した`);
	else console.log(`[OK] ${r.rel} は既にある (変えない。振り直すなら --new-id)`);
	return ExitOk;
}
// ---- new ----

export function runNew(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--title', '--group', '--slug', '--from', '--refs', '--body', '--body-file', '--state', '--id'], flags: ['--json'], positionals: 0 });
	const title = o.values.get('--title');
	const group = o.values.get('--group');
	if (title === undefined) throw new UsageError('--title (題) が要る');
	if (group === undefined) throw new UsageError('--group (グループ) が要る');
	const rootArg = o.values.get('--root');
	let root: string;
	if (rootArg !== undefined) {
		root = resolveExistingDir(rootArg);
	} else {
		const found = findProjectRoot(process.cwd());
		if (found === null) throw new UsageError('作業フォルダから親をたどっても、notes/40_issues/items/ を持つプロジェクトが見つからない (先に issue init を実行するか、--root で指す)');
		root = found;
	}
	const r = newIssue(root, { title, group, slug: o.values.get('--slug'), from: o.values.get('--from'), refs: o.values.get('--refs'), body: bodyOf(o), state: o.values.get('--state'), id: o.values.get('--id') });
	if (o.flags.has('--json')) console.log(JSON.stringify({ id: r.id, file: r.rel }));
	else {
		console.log(`[OK] ${r.rel} を作った (${r.id})`);
		if (r.createdProjectId) console.log('     project-uuid.txt も作った');
	}
	autoRender(root);
	return ExitOk;
}

// ---- show ----

export function runShow(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root'], flags: ['--json'], positionals: 1 });
	const id = o.positionals[0];
	if (id === undefined) throw new UsageError('id が要る (issue show <id>)');
	if (!/^i\d{6}-[0-9a-kLm-z]{2}$/.test(id)) throw new UsageError(`id の形が違う: ${id} (例: i261103-01)`);
	const root = existingRoot(o);
	const v = showIssue(root, id);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ id: v.id, state: v.state, folder: v.folder, file: v.file, meta: v.meta, body: v.body, todos: v.todos }));
	} else {
		console.log(`${v.id}  ${v.state} (${v.folder}/)  ${v.file}`);
		console.log(v.text.replace(/\n+$/, ''));
	}
	return ExitOk;
}

// ---- choice (選択肢の番号。計画 p261109-01 の 201-A) ----

export function runChoice(rest: string[]): number {
	const sub = rest[0];
	if (sub !== 'next') throw new UsageError(sub === undefined ? 'choice の操作が要る (next)' : '知らない choice の操作: ' + sub);
	const o = parseOptions(rest.slice(1), { valued: ['--root', '--from', '--count'], flags: ['--json', '--no-range'], positionals: 0 });
	const range = rangeOf(o);
	const root = existingRoot(o);
	requireNumbersPlace();
	const json = o.flags.has('--json');
	const NotTaken = '選択肢の番号を取れなかった (project-uuid.txt が無いなら issue init で作る)';
	try {
		if (range !== null) {
			const r = reserveChoices(root, range);
			if (r === null) throw new Failure(NotTaken);
			if (r.notAfter !== null) console.error(`[警告] 始まり ${range.from} は、今の最大 ${r.notAfter} 以下 (重なりは無いので、予約した)`);
			console.log(json ? JSON.stringify({ ...range, count: range.to - range.from + 1 }) : `${range.from}-${range.to}`);
			return ExitOk;
		}
		const n = nextChoice(root, todayJst(), o.flags.has('--no-range'));
		if (n === null) throw new Failure(NotTaken);
		console.log(json ? JSON.stringify({ number: n }) : String(n));
		return ExitOk;
	} catch (e) {
		if (e instanceof NumbersError) throw new Failure(e.message);
		throw e;
	}
}

/** まとめて予約する個数の限り */
const CountMax = 100;

/** --from と --count の範囲。どちらも無ければ null */
function rangeOf(o: Options): Range | null {
	const from = o.values.get('--from');
	const count = o.values.get('--count');
	if (from === undefined && count === undefined) return null;
	if (from === undefined || count === undefined) throw new UsageError('--from (始まり) と --count (個数) は、両方を渡す');
	if (o.flags.has('--no-range')) throw new UsageError('--no-range は、--from ・ --count と一緒に渡せない');
	for (const [name, value] of [['--from', from], ['--count', count]]) {
		if (!/^[1-9]\d*$/.test(value)) throw new UsageError(`${name} は 1 以上の整数: ${value}`);
	}
	if (Number(count) > CountMax) throw new UsageError(`--count は ${CountMax} まで: ${count}`);
	const to = Number(from) + Number(count) - 1;
	if (to > ChoiceMax) throw new UsageError(`範囲の終わりは ${ChoiceMax} まで: ${to}`);
	return { from: Number(from), to };
}
