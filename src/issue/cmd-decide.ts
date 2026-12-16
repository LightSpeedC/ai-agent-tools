/** 決定の記録と移行: decide・decide migrate */
import fs from 'node:fs';
import path from 'node:path';
import { checkProject, DecisionIdPattern, ParentPattern } from './check.ts';
import { Failure, UsageError } from './ops.ts';
import { listDecisions, newDecision, setDecision, showDecision } from './decide.ts';
import { DecideWrittenListRel, applyDecideMigration, markStatuses, planDecideMigration, recheckDecisions, removeDecideWritten, verifyDecideWritten } from './decide-migrate.ts';
import { ExitOk, ExitFailed } from './exit.ts';
import { parseOptions, existingRoot } from './args.ts';
import { label } from './output.ts';
import { autoRender } from './render-out.ts';

// ---- decide (決定の記録。計画 p261108-01) ----

export function runDecide(rest: string[]): number {
	const sub = rest[0];
	const args = rest.slice(1);
	if (sub === 'new') {
		const o = parseOptions(args, {
			valued: ['--root', '--parent', '--title', '--chosen', '--status', '--slug', '--refs', '--replaces', '--legacy', '--body'], flags: ['--json'], positionals: 0, repeated: ['--option'],
		});
		const parent = o.values.get('--parent');
		const title = o.values.get('--title');
		const chosen = o.values.get('--chosen');
		if (parent === undefined) throw new UsageError('--parent (親の番号) が要る');
		if (title === undefined) throw new UsageError('--title (問い) が要る');
		if (chosen === undefined) throw new UsageError('--chosen (選んだ案の字) が要る');
		const root = existingRoot(o);
		const r = newDecision(root, {
			parent, title, chosen, options: o.repeated.get('--option') ?? [], slug: o.values.get('--slug'), status: o.values.get('--status'),
			refs: o.values.get('--refs'), replaces: o.values.get('--replaces'), legacy: o.values.get('--legacy'), body: o.values.get('--body'),
		});
		if (o.flags.has('--json')) console.log(JSON.stringify({ id: r.id, file: r.rel }));
		else console.log(`[OK] ${r.rel} を作った (${r.id})`);
		return ExitOk;
	}
	if (sub === 'set') {
		// 249-A: 決定の状態 (と選んだ字) を、あとから変える
		const o = parseOptions(args, { valued: ['--root', '--status', '--chosen'], flags: ['--json'], positionals: 1 });
		const id = o.positionals[0];
		if (id === undefined) throw new UsageError('issue decide set <id> --status <状態> [--chosen <字>]');
		if (o.values.get('--status') === undefined && o.values.get('--chosen') === undefined) throw new UsageError('--status か --chosen が要る');
		const root = existingRoot(o);
		const r = setDecision(root, id, { status: o.values.get('--status'), chosen: o.values.get('--chosen') });
		if (o.flags.has('--json')) console.log(JSON.stringify(r));
		else console.log(`[OK] ${id} を ${r.status}${r.chosen !== '' ? ` (${r.chosen})` : ''} にした`);
		return ExitOk;
	}
	if (sub === 'list') {
		const o = parseOptions(args, { valued: ['--root', '--parent'], flags: ['--json'], positionals: 0 });
		const parent = o.values.get('--parent') ?? null;
		if (parent !== null && !ParentPattern.test(parent)) throw new UsageError(`--parent の形が違う: ${parent}`);
		const root = existingRoot(o);
		const items = listDecisions(root, parent, (m) => console.error(m));
		if (o.flags.has('--json')) console.log(JSON.stringify(items));
		else {
			for (const d of items) console.log(`${d.id}  ${d.chosen}  ${d.decided}  ${d.title}`);
			console.log(`${items.length} 件`);
		}
		return ExitOk;
	}
	if (sub === 'show') {
		const o = parseOptions(args, { valued: ['--root'], flags: ['--json'], positionals: 1 });
		const id = o.positionals[0];
		if (id === undefined) throw new UsageError('id が要る (issue decide show <id>)');
		if (!DecisionIdPattern.test(id)) throw new UsageError(`決定の id の形が違う: ${id} (例: i261103-01-d1)`);
		const root = existingRoot(o);
		const v = showDecision(root, id);
		if (o.flags.has('--json')) console.log(JSON.stringify({ id: v.id, file: v.file, meta: v.meta, options: v.options, body: v.body }));
		else {
			console.log(`${v.id}  ${v.file}`);
			console.log(v.text.replace(/\n+$/, ''));
		}
		return ExitOk;
	}
	if (sub === 'migrate') return runDecideMigrate(args);
	throw new UsageError(sub === undefined ? 'decide の操作が要る (new ・ list ・ show ・ migrate)' : '知らない decide の操作: ' + sub);
}

// ---- decide migrate (過去の決定の移行。計画 p261108-03) ----

export function runDecideMigrate(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--pending', '--provisional'], flags: ['--json', '--dry-run', '--apply', '--undo', '--recheck'], positionals: 0 });
	// 249-A: 名指しした旧番号を、答え待ち ・ 仮に決めた で移す
	const numList = (name: string): number[] => {
		const v = o.values.get(name);
		if (v === undefined) return [];
		const items = v.split(',').map((s) => s.trim());
		if (items.some((s) => !/^\d{1,4}$/.test(s))) throw new UsageError(`${name} は旧番号をカンマで区切る (例: 674,675): ${v}`);
		return items.map(Number);
	};
	const pendingNums = numList('--pending');
	const provisionalNums = numList('--provisional');
	if ([o.flags.has('--apply'), o.flags.has('--dry-run'), o.flags.has('--undo')].filter((x) => x).length > 1) throw new UsageError('--apply ・ --dry-run ・ --undo は一緒に使えない');
	if (o.flags.has('--recheck') && (o.flags.has('--apply') || o.flags.has('--undo'))) throw new UsageError('--recheck は --dry-run とだけ使える (何も書かない)');
	const root = existingRoot(o);
	const json = o.flags.has('--json');
	const listFile = path.join(root, ...DecideWrittenListRel.split('/'));

	// --undo: --apply が書いたファイル (一覧にあるもの) だけを消す (190-A)
	if (o.flags.has('--undo')) {
		if (!fs.existsSync(listFile)) throw new Failure(`${DecideWrittenListRel} が無い (--apply で書いた記録が無いので、戻せるものが無い)`);
		const rels = fs.readFileSync(listFile, 'utf8').split('\n').map((s) => s.trim()).filter((s) => s !== '');
		const removed = removeDecideWritten(root, rels);
		fs.rmSync(listFile);
		autoRender(root, true);
		if (json) console.log(JSON.stringify({ listed: rels.length, removed }));
		else console.log(`[undo] --apply で書いた ${rels.length} 件のうち ${removed} 件を消した (一覧に無いファイルには触らない)`);
		return ExitOk;
	}

	const plan = planDecideMigration(root);
	markStatuses(plan, pendingNums, provisionalNums);
	const fromTable = plan.move.filter((m) => m.from === 'table').length;
	const printLists = (): void => {
		console.log(`  表から: ${fromTable} 件 ・ 本文から拾った: ${plan.fromText.length} 件 ・ 既にある (飛ばした): ${plan.skipped.length} 件`);
		if (pendingNums.length > 0) console.log(`  答え待ち: ${pendingNums.join(' ・ ')}`);
		if (provisionalNums.length > 0) console.log(`  仮に決めた: ${provisionalNums.join(' ・ ')}`);
		console.log(`  A とみなした (本文に記録なし。192-A): ${plan.assumedA.length > 0 ? plan.assumedA.join(' ・ ') : 'なし'}`);
		console.log(`  本文から拾った番号 (問いと案は記録なし。193-A): ${plan.fromText.length > 0 ? plan.fromText.join(' ・ ') : 'なし'}`);
		if (plan.split.length > 0) console.log(`  字が割れた: ${plan.split.map((x) => `${x.number} (${x.letters})`).join(' ・ ')}`);
		console.log(`  読めなかった: ${plan.unreadable.length} 件`);
		for (const u of plan.unreadable) console.log(`    - ${u.where}: ${u.message}`);
	};
	if (o.flags.has('--apply')) {
		let written: { id: string; rel: string; legacy: string }[] = [];
		const before = fs.existsSync(listFile) ? fs.readFileSync(listFile, 'utf8') : '';
		let problems: { id: string; message: string }[] = [];
		let errors: ReturnType<typeof checkProject>['findings'] = [];
		try {
			written = applyDecideMigration(root, plan).written;
		} catch (e) {
			problems.push({ id: '-', message: e instanceof Error ? e.message : String(e) });
		}
		if (written.length > 0) {
			fs.mkdirSync(path.dirname(listFile), { recursive: true });
			fs.writeFileSync(listFile, before + written.map((w) => w.rel + '\n').join(''));
		}
		// 書いたあとに読み直して比べ、issue check を流す。だめなら書いたものを全部消して戻す (190-A)
		if (problems.length === 0) problems = verifyDecideWritten(root, plan, written);
		errors = checkProject(root).findings.filter((f) => f.level === 'error');
		if (problems.length > 0 || errors.length > 0) {
			const removed = removeDecideWritten(root, written.map((w) => w.rel));
			if (before === '') fs.rmSync(listFile, { force: true });
			else fs.writeFileSync(listFile, before);
			if (json) console.log(JSON.stringify({ written: [], rolledBack: removed, mismatches: problems, checkErrors: errors }));
			else {
				console.log(`[apply] 書いたあとの確かめで食い違いが出たので、書いた ${removed} 件を消して元に戻した`);
				for (const p of problems) console.log(`    - ${p.id}: ${p.message}`);
				for (const e of errors) console.log('    - ' + label(e));
			}
			return ExitFailed;
		}
		if (json) console.log(JSON.stringify({ written, skipped: plan.skipped, assumedA: plan.assumedA, fromText: plan.fromText, split: plan.split, unreadable: plan.unreadable }));
		else {
			console.log(`[apply] 決定を ${written.length} 件書いた (一覧: ${DecideWrittenListRel}。戻すときは --undo)`);
			printLists();
		}
		autoRender(root, true);
		return ExitOk;
	}
	// --recheck (218-A): 移し済みの決定で、chosen と違う字が資料に出てくるものを出す
	const recheck = o.flags.has('--recheck') ? recheckDecisions(root) : undefined;
	if (json) {
		console.log(JSON.stringify({
			move: plan.move.map((m) => ({ parent: m.parent, legacy: m.legacy, title: m.title, chosen: m.chosen, options: m.options.length, from: m.from, source: m.source })),
			skipped: plan.skipped, assumedA: plan.assumedA, fromText: plan.fromText, split: plan.split, unreadable: plan.unreadable,
			...(recheck !== undefined ? { recheck } : {}),
		}));
	} else {
		console.log(`[dry-run] 移す: ${plan.move.length} 件 (何も書いていない)`);
		printLists();
		if (recheck !== undefined) {
			console.log(`  見直しが要る (移し済みで、選んだ字と違う字が資料に出てくる。218-A): ${recheck.length} 件`);
			for (const h of recheck) console.log(`    - ${h.id} (旧 ${h.legacy}): 選んだ字 ${h.chosen} ・ 資料に出てくる字 ${h.letters}`);
			if (recheck.length > 0) console.log('  両方を選んでいたなら、issue decide new --parent <親> --chosen A,B --replaces <id> … で置き換える');
		}
	}
	return ExitOk;
}
