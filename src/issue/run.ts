/** issue の中身の入口。引数を受けて流し、終了コードを返す。process.exit は呼ばない (main.ts の役目。試験が同じプロセスで呼ぶため。i261226-01 の 362-A) */
import { Failure, UsageError } from './ops.ts';
import { ExitOk, ExitFailed, ExitBadArgs } from './exit.ts';
import { Flow, Usage, FileFormat } from './usage.ts';
import { runCheck, runInit, runNew, runShow, runChoice } from './cmd-basic.ts';
import { runSearch, runSet, runTodo, runList } from './cmd-state.ts';
import { runView, runRender } from './cmd-view.ts';
import { runConfirm, runStats, runBackfillClosed, runGroupMove, runRegroup } from './cmd-group.ts';
import { runMigrate } from './cmd-migrate.ts';
import { runDecide } from './cmd-decide.ts';

const commands: Record<string, (rest: string[]) => number> = {
	check: runCheck,
	init: runInit,
	new: runNew,
	show: runShow,
	list: runList,
	search: runSearch,
	set: runSet,
	todo: runTodo,
	confirm: runConfirm,
	render: runRender,
	view: runView,
	stats: runStats,
	'backfill-closed': runBackfillClosed,
	archive: (rest) => runGroupMove(rest, 'archive'),
	unarchive: (rest) => runGroupMove(rest, 'unarchive'),
	regroup: runRegroup,
	migrate: runMigrate,
	decide: runDecide,
	choice: runChoice,
};

function dispatch(args: string[]): number {
	if (args.length === 0) throw new UsageError('サブコマンドを指定してください');
	if (args[0] === '--help' || args[0] === '-h') {
		console.log(Flow + '\n\n' + Usage + '\n\n' + FileFormat);
		return ExitOk;
	}
	const command = commands[args[0]];
	if (command === undefined) throw new UsageError('知らないサブコマンド: ' + args[0]);
	return command(args.slice(1));
}

/** args は、issue の後の引数。使う側の誤りは文を出して終了コードにし、予期しない例外はそのまま投げる */
export function runIssue(args: string[]): number {
	try {
		return dispatch(args);
	} catch (e) {
		if (e instanceof UsageError) {
			console.error('[NG] ' + e.message);
			console.error(Usage);
			console.error('\n(課題ファイルの形は issue --help)');
			return ExitBadArgs;
		}
		if (e instanceof Failure) {
			console.error('[NG] ' + e.message);
			return ExitFailed;
		}
		throw e;
	}
}
