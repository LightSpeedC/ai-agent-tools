/** 一覧 (list・search) と作り直し (view・render) で共用する、状態とフォルダの対応 */
import { Folders, type Folder } from './check.ts';
import { StateOf, UsageError } from './ops.ts';
import { type Options } from './args.ts';

export const StateToFolder: Record<string, Folder> = { 未: 'todo', 着手: 'doing', 保留: 'pending', 済: 'done', archived: 'archived' };

/** --state / --all から、読むフォルダを決める。既定は未・着手 */
export function foldersFrom(o: Options): Folder[] {
	const stateArg = o.values.get('--state');
	if (stateArg !== undefined && o.flags.has('--all')) throw new UsageError('--state と --all は同時に使えない');
	if (o.flags.has('--all')) return [...Folders];
	if (stateArg === undefined) return ['todo', 'doing'];
	return stateArg.split(',').map((s) => s.trim()).map((s) => {
		const folder = StateToFolder[s];
		if (folder === undefined) throw new UsageError(`--state に使えない語: ${s} (未 ・ 着手 ・ 保留 ・ 済 ・ archived をカンマで区切る)`);
		return folder;
	});
}

export function stateLabel(folder: Folder): string {
	return folder === 'archived' ? '済 (archived)' : StateOf[folder];
}
