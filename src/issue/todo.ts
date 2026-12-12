/*
	「やること」の行の読み方と、語の形への書き直し (課題 i261205-01。決定 298-1-A ・ 298-2-A ・ 299-1-B)。

	やることの行は、読む側では次の 5 形を受ける。書く側は、常に語の形 (未 ・ 着手 ・ 済) にする。
	  - [未] ・ - [着手] ・ - [済]   語の形 (正式な形)
	  - [ ]                          未 (markdown の形。括弧の中は空白 1 つだけ)
	  - [x] ・ - [X]                 済 (markdown の形)
	数えるのは、行頭 (字下げは可) が「- 」で始まる行だけ。コードフェンス (``` と ~~~。開いた字と同じ字で閉じる。閉じないフェンスは、フェンスとして扱わない) の中と、
	リンクの形 (- [x](url) ・ - [ ](url)) と、ウィキリンクの箇条 (- [[ノート名]]) は数えない。frontmatter の中は、呼ぶ側が bodyStart で除く。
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
const FenceRe = /^\s*(`{3,}|~{3,})(.*)$/;

/** 括弧の中の字から状態を引く。5 形以外は null */
export function stateOfMark(mark: string): TodoState | null {
	return Object.prototype.hasOwnProperty.call(MarkState, mark) ? MarkState[mark] : null;
}

/** frontmatter (先頭の --- から閉じの --- まで) のあとの最初の行の位置。frontmatter が無ければ 0 */
export function bodyStart(lines: readonly string[]): number {
	if (lines[0] !== '---') return 0;
	const end = lines.indexOf('---', 1);
	return end < 0 ? 0 : end + 1;
}

/** コードフェンスの中 (開き ・ 閉じの行も) の位置。閉じないフェンス (最後の開き) は含めない (前と同じに数える) */
export function fenceLines(lines: readonly string[], from: number): Set<number> {
	const skip = new Set<number>();
	let open: { ch: string; len: number; at: number } | null = null;
	for (let i = from; i < lines.length; i++) {
		const m = FenceRe.exec(lines[i]);
		if (m === null) continue;
		if (open === null) {
			open = { ch: m[1][0], len: m[1].length, at: i };
			continue;
		}
		if (m[1][0] === open.ch && m[1].length >= open.len && m[2].trim() === '') {
			for (let k = open.at; k <= i; k++) skip.add(k);
			open = null;
		}
	}
	return skip;
}

/**
 * lines を上から読み、やることの行と、状態の誤りの行を返す。コードフェンスの中は飛ばす。
 * from から読む (index は lines の中の位置のまま。frontmatter を除くときは bodyStart を渡す)
 */
export function scanTodos(lines: readonly string[], from = 0): { items: TodoLineInfo[]; bad: BadTodoLine[] } {
	const items: TodoLineInfo[] = [];
	const bad: BadTodoLine[] = [];
	const skip = fenceLines(lines, from);
	for (let index = from; index < lines.length; index++) {
		if (skip.has(index)) continue;
		const m = TodoLineRe.exec(lines[index]);
		if (m === null) continue;
		if (m[2].startsWith('[')) continue;   // - [[ノート名]] (ウィキリンクの箇条)
		const state = stateOfMark(m[2]);
		if (state === null) bad.push({ index, word: m[2] });
		else items.push({ index, state, mark: m[2], text: m[4] });
	}
	return { items, bad };
}

/** 1 行の括弧の中を、指定の字に置き換える (字下げ ・ 括弧の後ろの空白 ・ 文は、そのまま) */
export function withMark(line: string, mark: string): string {
	return line.replace(TodoLineRe, (_m, head: string, _old: string, space: string, text: string) => `${head}${mark}]${space}${text}`);
}

/** やることの全行 (md の形も語の形も) を、語の形にして返す。やること以外の行 ・ フェンスの中は、そのまま */
export function toWordForm(lines: readonly string[]): string[] {
	const out = [...lines];
	for (const item of scanTodos(lines, bodyStart(lines)).items) {
		if (item.mark !== item.state) out[item.index] = withMark(lines[item.index], item.state);
	}
	return out;
}
