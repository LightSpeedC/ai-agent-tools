/*
	「やること」の行の読み方と、語の形への書き直し (課題 i261205-01。決定 298-1-A ・ 298-2-A ・ 299-1-B)。

	やることの行は、読む側では次の 5 形を受ける。書く側は、常に語の形 (未 ・ 着手 ・ 済) にする。
	  - [未] ・ - [着手] ・ - [済]   語の形 (正式な形)
	  - [ ]                          未 (markdown の形。括弧の中は空白 1 つだけ)
	  - [x] ・ - [X]                 済 (markdown の形)
	数えるのは、行頭 (字下げは可) が「- 」で始まる行だけ。コードフェンス (```) の中と、リンクの形 (- [x](url)) は数えない。
	上の 5 形以外 (- [] ・ - [  ] ・ - [~] ・ - [保留] 等) は、数えず、状態の誤りとして返す (issue check がエラーにする)。
	着手の markdown の書き方は無い (決定 298-2-A)。
*/

export type TodoState = '未' | '着手' | '済';

export type TodoLineInfo = {
	/** lines の中の位置 (0 から) */
	index: number;
	state: TodoState;
	/** 括弧の中の字 (未 ・ 着手 ・ 済 ・ 空白 ・ x ・ X) */
	mark: string;
	text: string;
};

export type BadTodoLine = { index: number; word: string };

const MarkState: Record<string, TodoState> = { 未: '未', 着手: '着手', 済: '済', ' ': '未', x: '済', X: '済' };

const TodoLineRe = /^(\s*- \[)([^\]]*)\](?!\()(\s*)(.*)$/;
const FenceRe = /^\s*```/;

/** 括弧の中の字から状態を引く。5 形以外は null */
export function stateOfMark(mark: string): TodoState | null {
	return Object.prototype.hasOwnProperty.call(MarkState, mark) ? MarkState[mark] : null;
}

/** lines を上から読み、やることの行と、状態の誤りの行を返す。コードフェンスの中は飛ばす */
export function scanTodos(lines: readonly string[]): { items: TodoLineInfo[]; bad: BadTodoLine[] } {
	const items: TodoLineInfo[] = [];
	const bad: BadTodoLine[] = [];
	let inFence = false;
	lines.forEach((line, index) => {
		if (FenceRe.test(line)) {
			inFence = !inFence;
			return;
		}
		if (inFence) return;
		const m = TodoLineRe.exec(line);
		if (m === null) return;
		const state = stateOfMark(m[2]);
		if (state === null) bad.push({ index, word: m[2] });
		else items.push({ index, state, mark: m[2], text: m[4] });
	});
	return { items, bad };
}

/** 1 行の括弧の中を、指定の字に置き換える (字下げ ・ 括弧の後ろの空白 ・ 文は、そのまま) */
export function withMark(line: string, mark: string): string {
	return line.replace(TodoLineRe, (_m, head: string, _old: string, space: string, text: string) => `${head}${mark}]${space}${text}`);
}

/** やることの全行 (md の形も語の形も) を、語の形にして返す。やること以外の行 ・ フェンスの中は、そのまま */
export function toWordForm(lines: readonly string[]): string[] {
	const out = [...lines];
	for (const item of scanTodos(lines).items) {
		if (item.mark !== item.state) out[item.index] = withMark(lines[item.index], item.state);
	}
	return out;
}
