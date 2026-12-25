import { StampKeys } from './meta.ts';
/** 状態の操作: list・search・set・todo */
import { Folders } from './check.ts';
import { UsageError, editTodo, listIssues, listTodos, searchIssues, setFields, setState, type FieldValues } from './ops.ts';
import { FieldKeys } from './meta.ts';
import { searchDecisions } from './decide.ts';
import { ExitOk } from './exit.ts';
import { parseOptions, existingRoot, requireId } from './args.ts';
import { foldersFrom, stateLabel } from './view-scope.ts';
import { autoRender } from './render-out.ts';

// ---- list ・ search ----

export function runSearch(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--state', '--group'], flags: ['--json', '--all', '--regex'], positionals: 1 });
	const term = o.positionals[0];
	const regex = o.flags.has('--regex');
	if (term === undefined || term === '') throw new UsageError('探す語が要る (issue search <語>)');
	const folders = foldersFrom(o);
	const root = existingRoot(o);
	const group = o.values.get('--group') ?? null;
	const hits = searchIssues(root, term, folders, group, (m) => console.error(m), regex);
	// 決定も探す (196-A)。--state は課題だけに効く。--group はグループが課題の持ち物なので、付けたら決定は探さない
	const decisionHits = group !== null ? [] : searchDecisions(root, term, regex);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify([...hits, ...decisionHits]));
	} else {
		for (const h of hits) {
			console.log(`${h.id}  ${stateLabel(h.folder)}${h.closed ? ` (${h.closed})` : ''}  ${h.group}  ${h.title}`);
			for (const m of h.matches.slice(0, 3)) console.log(`    L${m.line}: ${m.text}`);
		}
		for (const d of decisionHits) {
			console.log(`${d.id}  決定 (親 ${d.parent})  ${d.title}`);
			for (const m of d.matches.slice(0, 3)) console.log(`    L${m.line}: ${m.text}`);
		}
		console.log(`${hits.length + decisionHits.length} 件`);
	}
	return ExitOk;
}

// ---- set ・ todo ・ archive ・ unarchive ----

export function runSet(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--state', '--version', '--released', '--kind', '--note', '--started', '--closed'], flags: ['--json', '--unconfirmed'], positionals: 1 });
	const id = requireId(o, 'issue set <id> [--state 未|着手|保留|済 [--unconfirmed]] [--version <版>] [--released <yyyy-mm-dd hh:mm>] [--kind <種別>] [--note <説明>] [--started <yyyy-mm-dd hh:mm>] [--closed <yyyy-mm-dd hh:mm>]');
	const state = o.values.get('--state');
	const fields: FieldValues = {};
	for (const k of [...FieldKeys, ...StampKeys]) {
		const v = o.values.get('--' + k);
		if (v !== undefined) fields[k] = v;
	}
	const hasFields = Object.keys(fields).length > 0;
	if (o.flags.has('--unconfirmed') && state === undefined) throw new UsageError('--unconfirmed は --state 済 と一緒に使う (付けなくても、報告元の確認が未のまま済にできる)');
	if (state === undefined && !hasFields) throw new UsageError('--state (未 ・ 着手 ・ 保留 ・ 済) か、--version ・ --released ・ --kind ・ --note ・ --started ・ --closed が要る');
	const root = existingRoot(o);
	// --state と一緒のときは、先に鍵の検査だけをする (値の誤り・読めないファイル)。そのあと状態を動かし、動いたら鍵を書く。
	// どれかが失敗すれば、何も変えない (鍵だけ書かれて、状態は動かないことが無い)。値が空なら、その鍵を消す
	if (hasFields && state !== undefined) setFields(root, id, fields, true);
	const stateResult = state === undefined ? null : setState(root, id, state, o.flags.has('--unconfirmed'));
	const written = hasFields ? setFields(root, id, fields) : null;
	// 形の誤り (重複 ・ x-foo など) が残るファイルにも、その行だけを書く設計。書いたうえで、確かめるよう知らせる (決定 274-A)。
	// 標準エラーに出すので、--json の標準出力は変わらない
	if (written !== null && written.problems > 0) {
		console.error(`[警告] ${written.file}: メタ情報に形の誤りが ${written.problems} 件残っている。issue check で確かめる`);
	}
	if (state === undefined) {
		const w = written as NonNullable<typeof written>;
		if (o.flags.has('--json')) console.log(JSON.stringify({ id: w.id, changed: w.changed, file: w.file }));
		else if (w.changed.length === 0) console.log(`[OK] ${id} は ${Object.keys(fields).join(' ・ ')} が既にその値 (変更なし)`);
		else console.log(`[OK] ${id} の ${w.changed.join(' ・ ')} を書いた (${w.file})`);
		autoRender(root);
		return ExitOk;
	}
	const r = stateResult as NonNullable<typeof stateResult>;
	if (r.warning !== undefined) console.error(`[警告] ${id}: ${r.warning}`);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ id: r.id, state: r.state, folder: r.folder, from: r.from, file: r.file, stamps: r.stamps, ...(r.unconfirmed ? { unconfirmed: true } : {}), ...(written === null ? {} : { changed: written.changed }) }));
	} else if (!r.moved) {
		console.log(`[OK] ${id} は既に ${r.state} (${r.folder}/)。動かさない`);
	} else {
		console.log(`[OK] ${id} を ${r.from.state} から ${r.state} へ動かした (${r.from.folder}/ → ${r.folder}/)`);
		if (r.unconfirmed) console.log(`[注意] 報告元の確認 (confirmed) は未 (true でない) のまま。確かめたら issue confirm ${id} (まとめて探すのは issue list --unconfirmed)`);
	}
	// archived から保留へ動かしたら、保管の HTML も作り直す (古い課題を残さない)
	autoRender(root, r.moved && r.from.folder === 'archived');
	return ExitOk;
}

export function runTodo(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--add', '--done', '--doing', '--undone', '--skip', '--by', '--reason'], flags: ['--json'], positionals: 1 });
	const id = requireId(o, 'issue todo <id> [--add <文> | --done <n> | --doing <n> | --undone <n> | --skip <n> --by <誰> --reason <理由>]');
	const actions = ['--add', '--done', '--doing', '--undone', '--skip'].filter((k) => o.values.has(k));
	if (actions.length > 1) throw new UsageError(`操作は 1 つだけ: ${actions.join(' ・ ')}`);
	if (actions[0] !== '--skip' && (o.values.has('--by') || o.values.has('--reason'))) throw new UsageError('--by ・ --reason は --skip と一緒に使う');
	const root = existingRoot(o);
	const json = o.flags.has('--json');
	if (actions.length === 0) {
		const todos = listTodos(root, id);
		if (json) console.log(JSON.stringify({ id, todos }));
		else if (todos.length === 0) console.log('やることは 0 件');
		else for (const t of todos) console.log(`${t.n} [${t.state}] ${t.text}`);
		return ExitOk;
	}
	const action = actions[0];
	const value = o.values.get(action) ?? '';
	if (action === '--add') {
		const r = editTodo(root, id, { kind: 'add', text: value });
		if (json) console.log(JSON.stringify({ id, todos: r.todos, changed: r.changed }));
		else console.log(`[OK] ${id} にやることを足した (${r.changed.n})`);   // 足した文は写さない (出力が次の --add の文になる事故を防ぐ。課題 i261219-03)
		autoRender(root);
		return ExitOk;
	}
	const n = /^\d+$/.test(value) ? Number(value) : NaN;
	if (Number.isNaN(n)) throw new UsageError(`${action} には、やることの番号 (整数) を渡す: ${value}`);
	if (action === '--skip') {
		const rs = editTodo(root, id, { kind: 'skip', n, by: o.values.get('--by') ?? '', reason: o.values.get('--reason') ?? '' });
		if (json) console.log(JSON.stringify({ id, todos: rs.todos, changed: rs.changed }));
		else console.log(`[OK] ${id} のやること ${rs.changed.n} を見送りにした: ${rs.changed.text}`);
		autoRender(root);
		return ExitOk;
	}
	const state = action === '--done' ? '済' : action === '--doing' ? '着手' : '未';
	const r = editTodo(root, id, { kind: 'set', n, state });
	if (json) console.log(JSON.stringify({ id, todos: r.todos, changed: r.changed }));
	else console.log(`[OK] ${id} のやること ${r.changed.n} を ${r.changed.state} にした: ${r.changed.text}`);
	autoRender(root);
	return ExitOk;
}

// ---- list ----

export function runList(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--state', '--group', '--missing'], flags: ['--json', '--all', '--unconfirmed'], positionals: 0 });
	// --unconfirmed (i261203-03): 報告元の確認が false の課題。済・archived も含めるので、--state ・ --all が無ければ全部のフォルダを読む
	const folders = o.flags.has('--unconfirmed') && !o.values.has('--state') && !o.flags.has('--all') ? [...Folders] : foldersFrom(o);
	const root = existingRoot(o);
	// --missing <鍵,…>: そのうちどれかを持たない課題だけ (決定 271-A)。鍵は version ・ released ・ kind ・ note
	let missing: string[] = [];
	if (o.values.has('--missing')) {
		missing = (o.values.get('--missing') ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
		if (missing.length === 0) throw new UsageError(`--missing に鍵が要る (${FieldKeys.join(' ・ ')} をカンマで区切る)`);
		const bad = missing.filter((k) => !(FieldKeys as readonly string[]).includes(k));
		if (bad.length > 0) throw new UsageError(`--missing に使えない鍵: ${bad.join(' ・ ')} (${FieldKeys.join(' ・ ')} をカンマで区切る)`);
	}
	const items = listIssues(root, folders, o.values.get('--group') ?? null, (m) => console.error(m), missing, o.flags.has('--unconfirmed'));
	if (o.flags.has('--json')) {
		console.log(JSON.stringify(items));
	} else {
		for (const i of items) console.log(`${i.id}  ${stateLabel(i.folder)}${i.closed ? ` (${i.closed})` : ''}  ${i.group}  ${i.title}`);
		console.log(`${items.length} 件`);
	}
	return ExitOk;
}
