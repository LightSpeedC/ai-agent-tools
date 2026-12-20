/** 報告元の確認・片付け・統計・完了日の補完: confirm・archive・unarchive・regroup・stats・backfill-closed */
import { UsageError, archiveClosedBefore, archiveGroup, archiveOne, regroup, setConfirmed, unarchiveGroup } from './ops.ts';
import { computeStats, isRealDay } from './stats.ts';
import { applyBackfill, planBackfill } from './backfill.ts';
import { ExitOk } from './exit.ts';
import { parseOptions, existingRoot, requireId } from './args.ts';
import { autoRender } from './render-out.ts';

export function runConfirm(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root'], flags: ['--json', '--undo'], positionals: 1 });
	const id = requireId(o, 'issue confirm <id> [--undo]');
	const root = existingRoot(o);
	const value = !o.flags.has('--undo');
	const r = setConfirmed(root, id, value);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ id: r.id, confirmed: r.confirmed, from: r.from, changed: r.changed, file: r.file }));
	} else if (!r.changed) {
		console.log(`[OK] ${id} は既に confirmed: ${r.confirmed}。変えない (報告元: ${r.from})`);
	} else if (value) {
		console.log(`[OK] ${id} の報告元の確認 (confirmed) を true にした (報告元: ${r.from})`);
	} else {
		console.log(`[OK] ${id} の報告元の確認 (confirmed) を false に戻した (報告元: ${r.from})`);
	}
	autoRender(root);
	return ExitOk;
}

/** archive --closed-before <yyyy-mm-dd> [--dry-run] (216-A。決定 287-D) */
export function runArchiveBefore(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--closed-before', '--done-before'], flags: ['--json', '--dry-run'], positionals: 0 });
	if (o.values.has('--closed-before') && o.values.has('--done-before')) throw new UsageError('--closed-before と --done-before (旧名) を一緒に渡せない (--closed-before だけにする)');
	const before = o.values.get('--closed-before') ?? o.values.get('--done-before') ?? '';
	if (!/^\d{4}-\d{2}-\d{2}$/.test(before)) throw new UsageError(`--closed-before の日付は yyyy-mm-dd で渡す: ${before}`);
	const root = existingRoot(o);
	const dryRun = o.flags.has('--dry-run');
	const r = archiveClosedBefore(root, before, dryRun);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ before, dryRun, moved: r.moved, count: r.moved.length, skipped: r.skipped }));
	} else {
		const verb = dryRun ? '動かす (--dry-run。まだ動かしていない)' : 'archived/ へ動かした';
		console.log(`[OK] ${before} より前 (済にした日。closed が無ければ立てた日) の済の課題 ${r.moved.length} 件を${verb}${r.moved.length > 0 ? ': ' + r.moved.join(' ・ ') : ''}`);
		for (const s of r.skipped) console.log(`[飛ばした] ${s.id}: ${s.reason}`);
	}
	if (!dryRun && r.moved.length > 0) autoRender(root, true);
	return ExitOk;
}

/** regroup <旧> <新> [--dry-run] (課題 i261220-01) */
export function runRegroup(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root'], flags: ['--json', '--dry-run'], positionals: 2 });
	const [from, to] = o.positionals;
	if (from === undefined || to === undefined) throw new UsageError('旧と新のグループが要る (issue regroup <旧> <新> [--dry-run])');
	const root = existingRoot(o);
	const r = regroup(root, from, to, o.flags.has('--dry-run'));
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ from: r.from, to: r.to, dryRun: r.dryRun, ids: r.ids, count: r.ids.length, groupsTxt: r.groupsTxt }));
	} else {
		const tail = r.ids.length > 0 ? ': ' + r.ids.join(' ・ ') : '';
		console.log(r.dryRun
			? `[OK] 付け替える (--dry-run。まだ書いていない) ${r.ids.length} 件${tail}`
			: `[OK] グループ ${r.from} の ${r.ids.length} 件を ${r.to} に付け替えた${tail}`);
	}
	if (!r.dryRun) autoRender(root, true);
	return ExitOk;
}

/** stats [--since <日>] [--until <日>] [--json] (課題 i261120-01。決定 283-A) */
export function runStats(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--since', '--until'], flags: ['--json'], positionals: 0 });
	const day = (name: string): string | null => {
		const v = o.values.get(name);
		if (v === undefined) return null;
		if (!isRealDay(v)) throw new UsageError(`${name} の日付は、実在する yyyy-mm-dd で渡す: ${v}`);
		return v;
	};
	const since = day('--since');
	const until = day('--until');
	if (since !== null && until !== null && since > until) throw new UsageError(`--since (${since}) が --until (${until}) より後`);
	const r = computeStats(existingRoot(o), since, until);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify(r));
		return ExitOk;
	}
	console.log('日付          立てた  着手  済  残り');
	for (const d of r.days) {
		console.log(`${d.date}  ${String(d.created).padStart(6)}  ${String(d.started).padStart(4)}  ${String(d.closed).padStart(2)}  ${String(d.remaining).padStart(4)}`);
	}
	if (r.undatedClosed > 0) console.log(`済 (done/ ・ archived/) だが closed が無い課題: ${r.undatedClosed} 件 (済にした日が分からないため、残りに数えない。その前の日の残りは少なめに出る)`);
	return ExitOk;
}

/** backfill-closed [--dry-run | --apply] [--skip-commit <hash,…>] [--json] (課題 i261120-01。決定 281-A) */
export function runBackfillClosed(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--skip-commit'], flags: ['--json', '--dry-run', '--apply'], positionals: 0 });
	if (o.flags.has('--dry-run') && o.flags.has('--apply')) throw new UsageError('--dry-run と --apply は一緒に渡せない');
	const apply = o.flags.has('--apply');
	const root = existingRoot(o);
	const skip = (o.values.get('--skip-commit') ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
	const r = planBackfill(root, skip);
	if (apply && r.plan.length > 0) applyBackfill(root, r.plan);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', plan: r.plan.map((p) => ({ id: p.id, closed: p.closed, commit: p.commit })), skipped: r.skipped, count: r.plan.length }));
	} else {
		console.log(`[OK] closed を${apply ? '書いた' : '書く (--dry-run。まだ書いていない。書くには --apply)'}: ${r.plan.length} 件`);
		for (const p of r.plan) console.log(`  ${p.id}  ${p.closed}  (commit ${p.commit})`);
		for (const s of r.skipped) console.log(`[飛ばした] ${s.id}: ${s.reason}`);
	}
	if (apply && r.plan.length > 0) autoRender(root, true);
	return ExitOk;
}

/** 課題の番号 (i + yymmdd-nn)。archive に渡されたのが番号かグループ名かを分ける */
export const IdArgPattern = /^i\d{6}-[0-9a-zA-Z]{2}$/;

export function runGroupMove(rest: string[], kind: 'archive' | 'unarchive'): number {
	if (kind === 'archive' && (rest.includes('--closed-before') || rest.includes('--done-before'))) return runArchiveBefore(rest);
	const o = parseOptions(rest, { valued: ['--root'], flags: ['--json'], positionals: 1 });
	const group = o.positionals[0];
	if (group === undefined || group === '') throw new UsageError(`グループが要る (issue ${kind} <group>)`);
	const root = existingRoot(o);
	// 番号を渡したときは、その課題 1 件だけを保管する (214-A)
	if (kind === 'archive' && IdArgPattern.test(group)) {
		const one = archiveOne(root, group);
		if (o.flags.has('--json')) console.log(JSON.stringify({ id: group, group: one.group, moved: one.moved, count: one.moved.length }));
		else if (one.moved.length === 0) console.log(`[OK] ${group} は既に archived/ にある。動かさない`);
		else console.log(`[OK] ${group} を archived/ へ動かした (グループ ${one.group})`);
		autoRender(root, true);
		return ExitOk;
	}
	const r = kind === 'archive' ? archiveGroup(root, group) : unarchiveGroup(root, group);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ group: r.group, moved: r.moved, count: r.moved.length }));
	} else if (r.moved.length === 0) {
		console.log(`[OK] グループ ${group} は既に全件が archived/ にある。動かさない`);
	} else if (kind === 'archive') {
		console.log(`[OK] グループ ${group} の ${r.moved.length} 件を archived/ へ動かした: ${r.moved.join(' ・ ')}`);
	} else {
		console.log(`[OK] グループ ${group} の ${r.moved.length} 件を done/ へ戻した: ${r.moved.join(' ・ ')}`);
	}
	autoRender(root, true);
	return ExitOk;
}
