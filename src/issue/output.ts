/** check ・ migrate ・ decide migrate で使う、検査の指摘の 1 行の表示 */
import { type Finding } from './check.ts';

export function label(f: Finding): string {
	return (f.level === 'error' ? '[NG] ' : '[警告] ') + f.file + ' [' + f.code + '] ' + f.message;
}
