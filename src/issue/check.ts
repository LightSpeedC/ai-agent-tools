/*
	issue check: 課題ファイルと project-id.txt を検査する（読み取り専用）。
	仕様は notes/50_spec/課題ファイルの形と検査.html、決めた経緯は計画 p261103-01。
*/
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { KeyOrder, isRealClosed, isRealDateTime, parsePairs, splitIssue } from './meta.ts';
import { OldIdFileName, UuidFileName, mainFolderName } from './numbers.ts';
import { fenceLines, isSkipFormOk, scanTodos, startsWithSkip } from './todo.ts';

export type Level = 'error' | 'warning';
export type Finding = { level: Level; code: string; file: string; message: string };
/** 状態のフォルダ。todo = 未、doing = 着手、pending = 保留 (課題 i261225-03)、done = 済、archived = グループごと片付いて退避した済 */
export const Folders = ['todo', 'doing', 'pending', 'done', 'archived'] as const;
export type Folder = (typeof Folders)[number];

export type CheckResult = {
	findings: Finding[];
	/** 状態のフォルダ (Folders) の課題の合計 */
	issues: number;
	todo: number;
	doing: number;
	pending: number;
	done: number;
	archived: number;
	/** decisions/ の決定の件数 (計画 p261108-01) */
	decisions: number;
};

/** プロジェクトの root からの、決定の置き場 (計画 p261108-01) */
export const DecisionsRel = 'notes/40_issues/decisions';
/** 決定の id: 親の番号 (課題 i ・ 計画 p ・ 調査 r) + -d + 10 進数の連番 (1 から。桁はそろえない) */
export const DecisionIdPattern = /^([ipr]\d{6}-[0-9a-kLm-z]{2})-d([1-9]\d*)$/;
export const DecisionNamePattern = /^([ipr]\d{6}-[0-9a-kLm-z]{2}-d[1-9]\d*)-(.+)\.md$/;
/** 決定の親になれる番号 */
export const ParentPattern = /^[ipr]\d{6}-[0-9a-kLm-z]{2}$/;
/** 決定のメタ情報のキーの順 */
export const DecisionKeyOrder = ['schema', 'id', 'title', 'parent', 'decided', 'chosen', 'status', 'refs', 'replaces', 'legacy_ids'] as const;
/** 決定の状態 (249-A)。書いていなければ 決めた。仮に決めた ・ 答え待ち の chosen は、推す案 (仮に選んだ案) */
export const DecisionStatuses = ['決めた', '仮に決めた', '答え待ち'] as const;
const DecisionRequired = ['schema', 'id', 'title', 'parent', 'decided', 'chosen'] as const;
/**
 * 決定の refs ・ replaces の 1 つ。別プロジェクトは :名前:番号 (153-A) か 名前:番号。
 * 番号は、課題 ・ 計画 ・ 調査か、決定 (-dN 付き)
 */
export const DecisionRefPattern = /^(?::[A-Za-z0-9_.-]+:|[A-Za-z0-9_.-]+:)?([a-z]\d{6}-[0-9a-kLm-z]{2}(?:-d[1-9]\d*)?)$/;
/** 旧番号: :プロジェクト名:旧番号 */
export const LegacyIdPattern = /^:[A-Za-z0-9_.-]+:[^\s,:]+$/;
/** 案の行: - X: 文 (X は英大文字 1 字) */
export const OptionLine = /^- ([A-Z]): (.*)$/;

/** プロジェクトの root からの、課題の置き場 */
export const ItemsRel = 'notes/40_issues/items';

/** <id>-<件名>.md。連番は 36 進数 2 桁で、英字は小文字、l は大文字の L */
export const NamePattern = /^(i\d{6}-[0-9a-kLm-z]{2})-(.+)\.md$/;
export const IdPattern = /^i\d{6}-[0-9a-kLm-z]{2}$/;
/** 件名に使える文字: 英数字 ・ ハイフン ・ 下線 ・ ピリオド ・ ひらがな ・ カタカナ ・ 漢字 */
export const SlugPattern = /^[0-9A-Za-z_.\-ぁ-ゖァ-ヺー々㐀-䶿一-鿿]+$/;
export const SlugMax = 30;
export const ProjectIdPattern = /^[0-9a-f]{32}$/;
/** 番号 (課題 ・ 計画 ・ 調査)。ほかのプロジェクトの番号は「プロジェクト名:番号」 */
export const RefPattern = /^(?:[A-Za-z0-9_.-]+:)?([a-z]\d{6}-[0-9a-kLm-z]{2})$/;
/**
 * refs に並べられる chat の発言の番号。参照先を探す先が無いので、形だけ見る (i261111-07、262-A)。
 * 旧: #1923。新: m + 日付 6 桁 + - + 連番 (m261117-0c)。連番の字は数字と l を除く小文字で、桁は 2 桁から 2 桁ずつ伸びる (m261117-z001)。
 * 新は RefPattern (課題 ・ 計画 ・ 調査の番号) の形にも合うので、先にこちらで除いて、探す先の無い参照にしない。
 * 前提: 番号の頭の字 m を、課題 ・ 計画 ・ 調査の種類が使わないこと。m の種類を作ると、その参照が探されなくなる。
 * 連番の桁は、2 桁ずつ伸びる (z 付き) ことだけを見て、z の付き方までは見ない (形だけ見る)。決定の refs は、chat の番号を受けない (DecisionRefPattern)
 */
export const ChatRefPattern = /^(?:#[1-9]\d*|m\d{6}-(?:[0-9a-km-z]{2})+)$/;
/** refs の 1 つが、課題 ・ 計画 ・ 調査の番号か、chat の発言の番号の形か */
export const isRefForm = (s: string): boolean => RefPattern.test(s) || ChatRefPattern.test(s);
/** やることの行。直後に ( が続くものは、リンクの列挙 (- [文](先)) なので含めない */
const Required = ['schema', 'id', 'title', 'group', 'created'] as const;
/** refs の参照先を探す、notes/ の下のフォルダ（ファイル名の先頭が番号） */
const RefFolders = ['notes/01_research', 'notes/02_ideas', 'notes/10_plan'];

/** 課題の書き方の検査 (課題 i261212-01。決定 d1〜d7) の設定 */
export type CheckOptions = {
	/** やること 1 行の字数の上限 (コードポイント)。既定 TodoMaxDefault */
	todoMax?: number;
	/** この番号以上の課題だけ、書き方の検査 4 種をかける (課題番号の頭。例 i261208)。既定は無し (全件) */
	since?: string;
};
export const TodoMaxDefault = 200;
/** --since の形: 課題の番号の頭 (日付だけ) か、連番まで */
export const SincePattern = /^i\d{6}(?:-[0-9a-kLm-z]{2})?$/;
/** 連番の 36 進数の字の順 (l は欠番で大文字の L) */
const SeqDigits = '0123456789abcdefghijkLmnopqrstuvwxyz';
/** 番号の並べ替えの鍵。日付の部分はそのまま、連番は 36 進数の順にした字へ直す。since は連番が無いこともある */
function idSortKey(id: string): string {
	return id.slice(0, 7) + (id.length > 7 ? '-' + [...id.slice(8)].map((c) => String.fromCharCode(48 + SeqDigits.indexOf(c))).join('') : '');
}
/** レビューの見出しの分け方 (決定 d6)。事前の語を先に見て、そうでなければ事後の語。どちらでもない見出しは無視する */
export const ReviewPreWords = ['事前', '設計', '計画'] as const;
export const ReviewPostWords = ['コード', '事後', '再', 'ソース', '実装後'] as const;
/** 事後のレビューの見出しか (事前の語を含むものは除く)。issue check の form-order と、issue todo --add の見出しの置き場が使う */
export function isPostReviewHead(text: string): boolean {
	const isPre = ReviewPreWords.some((w) => text.includes(w));
	return text.includes('レビュー') && !isPre && ReviewPostWords.some((w) => text.includes(w));
}
/** 「## やること」の見出し。後ろが行末 ・ 空白 ・ ( のものだけ (## やることの整理 等は別の見出し) */
export const TodoHeadRe =/^## やること(?:$|[\s(])/;
/** 状態の語の二重書き: 文の先頭に、さらに [未] [着手] [済] がある */
const DoubleStateRe = /^\[(?:未|着手|済)\]/;
/** issue todo --add の成功メッセージの形 (状態の語のあと。i261219-03) */
const EchoRe = /^(?:\[(?:未|着手|済)\]\s*)?\[OK\] \S+ にやることを足した/;
/** 経過の記録の目印: yyyy-mm-dd か hh:mm (i261219-02) */
const LogTimeRe = /(?<![\w.:/-])(?:\d{4}-\d{2}-\d{2}|(?:[01]?\d|2[0-3]):[0-5]\d)(?![\w:/-]|\.\d)/;

type Add = (level: Level, code: string, file: string, message: string) => void;
type Entry = { rel: string; abs: string; folder: Folder };
type FileInfo = { rel: string; nameId: string | null; refs: string[] };

/** 作業フォルダから親へたどり、notes/40_issues/items/ を持つ最初のフォルダを返す。無ければ null */
export function findProjectRoot(startDir: string): string | null {
	let dir = path.resolve(startDir);
	for (;;) {
		if (hasItems(dir)) return dir;
		const parent = path.dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

export function hasItems(root: string): boolean {
	try {
		return fs.statSync(path.join(root, ...ItemsRel.split('/'))).isDirectory();
	} catch {
		return false;
	}
}

function isRealDate(text: string): boolean {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
	if (m === null) return false;
	const y = Number(m[1]);
	const mo = Number(m[2]);
	const d = Number(m[3]);
	const date = new Date(Date.UTC(y, mo - 1, d));
	return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** BOM と CR を誤りとして報告し、以降の検査のために直した文字列を返す */
function normalize(text: string, rel: string, add: Add): string {
	let out = text;
	if (out.startsWith('﻿')) {
		add('error', 'encoding', rel, 'BOM がある (UTF-8 の BOM 無しにする)');
		out = out.slice(1);
	}
	if (out.includes('\r')) {
		add('error', 'encoding', rel, 'CR (CRLF) がある (LF にする)');
		out = out.replace(/\r\n?/g, '\n');
	}
	return out;
}

/** フォルダ直下の .md の名前 (並べ替え済み)。フォルダが無ければ空 */
export function listMdNames(dir: string): string[] {
	try {
		return fs.readdirSync(dir, { withFileTypes: true })
			.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md'))
			.map((e) => e.name)
			.sort();
	} catch {
		return [];
	}
}

/** 状態のフォルダ以外にある .md (items/ 直下と、Folders 以外のフォルダの直下)。置き場の誤り */
function findMisplaced(itemsDir: string): string[] {
	const rels: string[] = [];
	for (const name of listMdNames(itemsDir)) rels.push(ItemsRel + '/' + name);
	let subdirs: string[];
	try {
		subdirs = fs.readdirSync(itemsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
	} catch {
		return rels;
	}
	for (const sub of subdirs) {
		if ((Folders as readonly string[]).includes(sub)) continue;
		for (const name of listMdNames(path.join(itemsDir, sub))) rels.push(ItemsRel + '/' + sub + '/' + name);
	}
	return rels;
}

/** project-uuid.txt (schema 2) を検査する (p261109-01 の 207-A ・ 208-A)。無ければ古い project-id.txt を検査し、移すよう促す */
function checkProjectId(root: string, itemsDir: string, add: Add): void {
	const newRel = ItemsRel + '/' + UuidFileName;
	let newText: string | null = null;
	try {
		newText = fs.readFileSync(path.join(itemsDir, UuidFileName), 'utf8');
	} catch {
		// 無ければ古いほうを見る
	}
	if (newText !== null) {
		const text = normalize(newText, newRel, add).replace(/\n+$/, '');
		const parsed = parsePairs(text.split('\n'), 1);
		for (const p of parsed.problems) add('error', 'project-uuid', newRel, p);
		const get = (k: string): string | undefined => parsed.pairs.find((p) => p.key === k)?.value;
		const schema = get('schema');
		if (schema !== '2') add('error', 'project-uuid', newRel, schema === undefined ? 'schema が無い' : `schema が 2 でない: ${schema}`);
		const uuid = get('project_uuid');
		if (uuid === undefined) {
			if (!parsed.brokenKeys.has('project_uuid')) add('error', 'project-uuid', newRel, 'project_uuid が無い');
		} else if (!ProjectIdPattern.test(uuid)) {
			add('error', 'project-uuid', newRel, 'project_uuid が小文字 32 桁の 16 進数でない');
		}
		const id = get('project_id');
		if (id === undefined) {
			if (!parsed.brokenKeys.has('project_id')) add('error', 'project-uuid', newRel, 'project_id (フォルダ名) が無い');
		} else {
			const folder = mainFolderName(root);
			if (id !== folder) add('warning', 'project-uuid', newRel, `project_id (${id}) がフォルダ名 (${folder}) と違う (改名したなら、旧名を legacy_names に残して直す)`);
		}
		for (const p of parsed.pairs) {
			if (!['schema', 'project_uuid', 'project_id', 'legacy_names'].includes(p.key)) add('warning', 'unknown-key', newRel, `知らないキー: ${p.key}`);
		}
		if (fs.existsSync(path.join(itemsDir, OldIdFileName))) add('warning', 'project-uuid', ItemsRel + '/' + OldIdFileName, `${UuidFileName} があるので、古い ${OldIdFileName} は消す`);
		return;
	}

	const rel = ItemsRel + '/' + OldIdFileName;
	let text: string;
	try {
		text = fs.readFileSync(path.join(itemsDir, OldIdFileName), 'utf8');
	} catch {
		add('error', 'project-uuid', newRel, `${UuidFileName} が無い (issue init で作る)`);
		return;
	}
	add('warning', 'project-uuid', rel, `古い形の ${OldIdFileName}。issue init で ${UuidFileName} に移す`);
	text = normalize(text, rel, add).replace(/\n+$/, '');
	const parsed = parsePairs(text.split('\n'), 1);
	for (const p of parsed.problems) add('error', 'project-id', rel, p);
	const get = (k: string): string | undefined => parsed.pairs.find((p) => p.key === k)?.value;
	const schema = get('schema');
	if (schema !== '1') add('error', 'project-id', rel, schema === undefined ? 'schema が無い' : `schema が 1 でない: ${schema}`);
	const id = get('project_id');
	if (id === undefined) {
		if (!parsed.brokenKeys.has('project_id')) add('error', 'project-id', rel, 'project_id が無い');
	} else if (!ProjectIdPattern.test(id)) {
		add('error', 'project-id', rel, 'project_id が小文字 32 桁の 16 進数でない');
	}
	for (const p of parsed.pairs) {
		if (p.key !== 'schema' && p.key !== 'project_id') add('warning', 'unknown-key', rel, `知らないキー: ${p.key}`);
	}
}

/** groups.txt が無ければ null */
function readGroups(itemsDir: string, add: Add): Set<string> | null {
	const rel = ItemsRel + '/groups.txt';
	let text: string;
	try {
		text = fs.readFileSync(path.join(itemsDir, 'groups.txt'), 'utf8');
	} catch {
		return null;
	}
	text = normalize(text, rel, add);
	const groups = new Set<string>();
	for (const raw of text.split('\n')) {
		const name = raw.trim();
		if (name === '') continue;
		if (groups.has(name)) add('error', 'group', rel, `同じ名前が 2 度ある: ${name}`);
		groups.add(name);
	}
	return groups;
}

function checkIssueFile(entry: Entry, groups: Set<string> | null, add: Add, opts: CheckOptions): FileInfo {
	const rel = entry.rel;
	const info: FileInfo = { rel, nameId: null, refs: [] };

	const nameMatch = NamePattern.exec(path.basename(rel));
	if (nameMatch === null) {
		add('error', 'name', rel, 'ファイル名が <id>-<件名>.md の形でない');
		return info;
	}
	info.nameId = nameMatch[1];
	const slug = nameMatch[2];
	if (!SlugPattern.test(slug)) add('error', 'name', rel, '件名に使えない文字がある (英数字 ・ - ・ _ ・ . ・ 日本語だけ。空白は不可)');
	else if ([...slug].length > SlugMax) add('warning', 'slug-long', rel, `件名が ${SlugMax} 文字を超えている`);

	let text: string;
	try {
		text = fs.readFileSync(entry.abs, 'utf8');
	} catch {
		add('error', 'meta', rel, 'ファイルを読めない');
		return info;
	}
	text = normalize(text, rel, add);

	const parts = splitIssue(text);
	if (parts.broken) {
		for (const p of parts.problems) add('error', 'meta', rel, p);
		return info;
	}
	for (const p of parts.parsed.problems) add('error', 'meta', rel, p);

	const pairs = parts.parsed.pairs;
	const get = (k: string): string | undefined => pairs.find((p) => p.key === k)?.value;

	for (const key of Required) {
		if (get(key) === undefined && !parts.parsed.brokenKeys.has(key)) add('error', 'key', rel, `必須の ${key} が無い`);
	}

	const schema = get('schema');
	if (schema !== undefined && schema !== '1') add('error', 'value', rel, `schema が 1 でない: ${schema}`);

	const id = get('id');
	if (id !== undefined) {
		if (!IdPattern.test(id)) add('error', 'value', rel, `id の形が違う: ${id}`);
		else if (id !== info.nameId) add('error', 'value', rel, `id がファイル名の先頭と違う: ${id}`);
	}

	// 状態はフォルダで持つ (126-A)。state キーが残っていれば誤り
	if (get('state') !== undefined || parts.parsed.brokenKeys.has('state')) {
		add('error', 'state-key', rel, 'state キーは持たない (状態は todo/ ・ doing/ ・ pending/ ・ done/ ・ archived/ のフォルダで持つ)');
	}
	/** 済 (done/ と、退避した archived/)。やることが残っていないことを要る (報告元の確認は問わない。決定 322-B) */
	const isDone = entry.folder === 'done' || entry.folder === 'archived';

	const created = get('created');
	if (created !== undefined && !isRealDate(created)) add('error', 'value', rel, `created が実在する yyyy-mm-dd でない: ${created}`);

	// 入った日時 (決定 272-B)。エラー
	const released = get('released');
	if (released !== undefined && !isRealDateTime(released)) add('error', 'value', rel, `released が実在する yyyy-mm-dd hh:mm でない: ${released}`);
	// 着手にした日時 ・ 済にした日時 (課題 i261120-01。決定 284-A)。形の誤りはエラー。
	// done/ ・ archived/ 以外にある課題が closed を持つ・created より前の日付は、警告
	const started = get('started');
	const closedAt = get('closed');
	if (started !== undefined && !isRealDateTime(started)) add('error', 'value', rel, `started が実在する yyyy-mm-dd hh:mm でない: ${started}`);
	if (closedAt !== undefined && !isRealClosed(closedAt)) add('error', 'value', rel, `closed が実在する yyyy-mm-dd hh:mm (または yyyy-mm-dd) でない: ${closedAt}`);
	if (closedAt !== undefined && !isDone) add('warning', 'closed-folder', rel, `closed があるのに ${entry.folder}/ にある (済から戻したなら、closed は消える。issue set --closed "" で消せる)`);
	for (const [key, value] of [['started', started], ['closed', closedAt]] as const) {
		if (value !== undefined && (key === 'closed' ? isRealClosed(value) : isRealDateTime(value)) && created !== undefined && isRealDate(created) && value.slice(0, 10) < created) {
			add('warning', 'before-created', rel, `${key} (${value}) が created (${created}) より前`);
		}
	}
	// version と kind の形は、警告だけ (決定 275-A)。リリースの組み立てが書く値を止めず、誤字には気づけるようにする
	const version = get('version');
	if (version !== undefined && !/^\d+(\.\d+)*$/.test(version)) add('warning', 'value', rel, `version が数字とドットだけの形でない: ${version}`);
	const kind = get('kind');
	if (kind !== undefined && !/^[a-z][a-z0-9_-]*$/.test(kind)) add('warning', 'value', rel, `kind が小文字の英数字と - ・ _ の形でない: ${kind}`);

	const refsText = get('refs');
	if (refsText !== undefined) {
		const parts2 = refsText.split(',').map((s) => s.trim());
		const bad = parts2.filter((s) => !isRefForm(s));
		if (bad.length > 0) add('error', 'value', rel, `refs の形が違う: ${refsText}`);
		else info.refs = parts2.filter((s) => !s.includes(':') && !ChatRefPattern.test(s));
	}

	// 報告元の確認
	const from = get('from');
	const confirmed = get('confirmed');
	let confirmedOk = true;
	if (confirmed !== undefined && confirmed !== 'true' && confirmed !== 'false') {
		add('error', 'value', rel, `confirmed が true / false でない: ${confirmed}`);
		confirmedOk = false;
	}
	if (confirmedOk) {
		if (from !== undefined && confirmed === undefined) add('error', 'confirmed', rel, 'from があるのに confirmed が無い');
		else if (from === undefined && confirmed !== undefined) add('warning', 'confirmed', rel, 'from が無いのに confirmed がある');
	}

	// やること
	const scanned = scanTodos(parts.body.split('\n'));
	for (const b of scanned.bad) add('error', 'todo', rel, `${parts.bodyFirstLine + b.index} 行目: やることの状態が 未 / 着手 / 済 のどれでもない: [${b.word}]`);
	const open = scanned.items.filter((t) => t.state !== '済').length;
	if (isDone && open > 0) add('error', 'todo', rel, `${entry.folder}/ にあるのに、未・着手のやることが ${open} 件残っている`);

	// 課題の書き方 (警告のみ。1 ファイル 1 件で行番号を並べる。決定 d7)
	if (opts.since === undefined || idSortKey(info.nameId) >= idSortKey(opts.since)) {
		const bodyLines = parts.body.split('\n');
		const at = (index: number): number => parts.bodyFirstLine + index;
		const fenced = fenceLines(bodyLines, 0);
		const todoMax = opts.todoMax ?? TodoMaxDefault;
		const overMax = scanned.items.filter((t) => [...t.text].length > todoMax);
		// 経過の記録 (i261219-02): 未 ・ 着手のまま残る、日時入りの長い行。todo-long とは重ねない
		const logItems = overMax.filter((t) => t.state !== '済' && LogTimeRe.test(t.text));
		const logs = logItems.map((t) => at(t.index));
		if (logs.length > 0) add('warning', 'todo-log', rel, `やることの行に、日時の入った経過の記録が ${todoMax} 字超で、未 ・ 着手のまま残っている (${logs.join(', ')} 行目)。本題が済んでも課題を済にできない。経過は本文か別の資料に書き、やることは短い 1 行にする`);
		const longs = overMax.filter((t) => !logItems.includes(t)).map((t) => at(t.index));
		if (longs.length > 0) add('warning', 'todo-long', rel, `やることの行が ${todoMax} 字を超えている (${longs.join(', ')} 行目)。調査の経過 ・ 原因 ・ レビューの結果は、本文か別の資料に書く`);
		// ツールの成功メッセージが、やることの文になっている行 (i261219-03)
		const echoes = scanned.items.filter((t) => EchoRe.test(t.text)).map((t) => at(t.index));
		if (echoes.length > 0) add('warning', 'todo-echo', rel, `やることの行の文頭が、issue todo --add の成功メッセージになっている (${echoes.join(', ')} 行目)。出力を次の --add の文にしていないか。その行は消す (issue show で課題を直す)`);
		const doubles = scanned.items.filter((t) => DoubleStateRe.test(t.text)).map((t) => at(t.index));
		if (doubles.length > 0) add('warning', 'todo-double', rel, `やることの行で、状態の語が二重になっている (${doubles.join(', ')} 行目)。[未] [着手] [済] のどれか 1 つにする`);
		// 見送り (i261219-01。決定 318-A ・ 319-A): 行頭の [見送り] は、済の行で、括弧が 誰・日付・理由 の形でなければ警告にする
		const skips = scanned.items.filter((t) => startsWithSkip(t.text) && (t.state !== '済' || !isSkipFormOk(t.text))).map((t) => at(t.index));
		if (skips.length > 0) add('warning', 'todo-skip', rel, `見送りの行が、正しい形でない (${skips.join(', ')} 行目)。- [済] [見送り] (<誰>・yyyy-mm-dd・理由: <理由>) 文 の形にする (issue todo <id> --skip <n> --by <誰> --reason <理由> で書ける)`);
		const heads: { index: number; text: string }[] = [];
		bodyLines.forEach((line, index) => {
			if (!fenced.has(index) && line.startsWith('## ')) heads.push({ index, text: line });
		});
		const todoHead = heads.find((h) => TodoHeadRe.test(h.text));
		if (todoHead === undefined) {
			if (!isDone) add('warning', 'form-todo-missing', rel, '## やること の見出しが無い (やることは ## やること の下に - [未] 文 で書く)');
		} else {
			const post = heads.find((h) => isPostReviewHead(h.text));
			if (post !== undefined && post.index < todoHead.index) {
				add('warning', 'form-order', rel, `## やること (${at(todoHead.index)} 行目) が、事後のレビューの見出し (${at(post.index)} 行目) より後ろにある (やることはレビューの前に置き、レビューは後ろへ追記する)`);
			}
		}
	}

	// グループ
	const group = get('group');
	if (groups !== null && group !== undefined && !groups.has(group)) add('warning', 'group', rel, `groups.txt に無いグループ: ${group}`);

	// キーの順と、知らないキー
	const known = pairs.map((p) => p.key).filter((k) => (KeyOrder as readonly string[]).includes(k));
	const expected = [...known].sort((a, b) => (KeyOrder as readonly string[]).indexOf(a) - (KeyOrder as readonly string[]).indexOf(b));
	if (known.join(',') !== expected.join(',')) add('warning', 'key-order', rel, `キーの順が決まりと違う (決まり: ${KeyOrder.join(' ・ ')})`);
	for (const p of pairs) {
		// state は、上で state-key として誤りにしてある
		if (p.key !== 'state' && !(KeyOrder as readonly string[]).includes(p.key)) add('warning', 'unknown-key', rel, `知らないキー: ${p.key}`);
	}

	return info;
}

function refExists(root: string, ref: string, ids: Set<string>): boolean {
	if (ids.has(ref)) return true;
	for (const folder of RefFolders) {
		let names: string[];
		try {
			names = fs.readdirSync(path.join(root, ...folder.split('/')));
		} catch {
			continue;
		}
		if (names.some((n) => n.startsWith(ref + '-') || n.startsWith(ref + '.'))) return true;
	}
	return false;
}

/** decisions/ の決定を検査し、件数を返す。issueIds は、課題の id (親 ・ refs の参照先を探す) */
function checkDecisions(root: string, issueIds: Set<string>, add: Add): number {
	const dir = path.join(root, ...DecisionsRel.split('/'));
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return 0;
	}
	// 下のフォルダに置いた .md は、置き場の誤り
	for (const sub of entries.filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
		for (const name of listMdNames(path.join(dir, sub))) {
			add('error', 'place', `${DecisionsRel}/${sub}/${name}`, '決定は decisions/ の直下に置く');
		}
	}
	const names = listMdNames(dir);
	type Info = { rel: string; id: string | null; parent: string | null; refs: string[]; replaces: string[] };
	const infos: Info[] = [];
	for (const name of names) {
		const rel = `${DecisionsRel}/${name}`;
		const info: Info = { rel, id: null, parent: null, refs: [], replaces: [] };
		infos.push(info);
		const nameMatch = DecisionNamePattern.exec(name);
		if (nameMatch === null) {
			add('error', 'name', rel, 'ファイル名が <親の番号>-d<連番>-<件名>.md の形でない');
			continue;
		}
		info.id = nameMatch[1];
		const slug = nameMatch[2];
		if (!SlugPattern.test(slug)) add('error', 'name', rel, '件名に使えない文字がある (英数字 ・ - ・ _ ・ . ・ 日本語だけ。空白は不可)');
		else if ([...slug].length > SlugMax) add('warning', 'slug-long', rel, `件名が ${SlugMax} 文字を超えている`);

		let text: string;
		try {
			text = fs.readFileSync(path.join(dir, name), 'utf8');
		} catch {
			add('error', 'meta', rel, 'ファイルを読めない');
			continue;
		}
		text = normalize(text, rel, add);
		const parts = splitIssue(text);
		if (parts.broken) {
			for (const p of parts.problems) add('error', 'meta', rel, p);
			continue;
		}
		for (const p of parts.parsed.problems) add('error', 'meta', rel, p);
		const pairs = parts.parsed.pairs;
		const get = (k: string): string | undefined => pairs.find((p) => p.key === k)?.value;
		for (const key of DecisionRequired) {
			if (get(key) === undefined && !parts.parsed.brokenKeys.has(key)) add('error', 'key', rel, `必須の ${key} が無い`);
		}
		const schema = get('schema');
		if (schema !== undefined && schema !== '1') add('error', 'value', rel, `schema が 1 でない: ${schema}`);
		const id = get('id');
		if (id !== undefined) {
			if (!DecisionIdPattern.test(id)) add('error', 'value', rel, `id の形が違う: ${id}`);
			else if (id !== info.id) add('error', 'value', rel, `id がファイル名の先頭と違う: ${id}`);
		}
		const parent = get('parent');
		if (parent !== undefined) {
			const ownParent = DecisionIdPattern.exec(info.id ?? '')?.[1];
			if (!ParentPattern.test(parent)) add('error', 'value', rel, `parent の形が違う: ${parent}`);
			else if (parent !== ownParent) add('error', 'value', rel, `parent が id の -d より前と違う: ${parent}`);
			else info.parent = parent;
		}
		const decided = get('decided');
		if (decided !== undefined && !isRealDate(decided)) add('error', 'value', rel, `decided が実在する yyyy-mm-dd でない: ${decided}`);
		const chosen = get('chosen');
		if (chosen !== undefined) {
			// 複数の案を選べる (217-A。A,C)
			const picked = chosen.split(',');
			const keys = new Set(parts.body.split('\n').map((line) => OptionLine.exec(line)?.[1]).filter((k) => k !== undefined));
			if (picked.some((c) => !/^[A-Z]$/.test(c)) || new Set(picked).size !== picked.length) add('error', 'value', rel, `chosen が英大文字 1 字 (複数はカンマで区切る) でない: ${chosen}`);
			else for (const c of picked.filter((c) => !keys.has(c))) {
				add('error', 'chosen', rel, `chosen の案 (- ${c}: …) が本文に無い`);
			}
		}
		const status = get('status');
		if (status !== undefined && !(DecisionStatuses as readonly string[]).includes(status)) add('error', 'value', rel, `status が ${DecisionStatuses.join(' ・ ')} のどれでもない: ${status}`);
		const list = (key: string, pattern: RegExp): string[] => {
			const value = get(key);
			if (value === undefined) return [];
			const items = value.split(',').map((s) => s.trim());
			if (items.some((s) => !pattern.test(s))) {
				add('error', 'value', rel, `${key} の形が違う: ${value}`);
				return [];
			}
			return items.filter((s) => !s.includes(':'));
		};
		info.refs = list('refs', DecisionRefPattern);
		info.replaces = list('replaces', DecisionRefPattern);
		list('legacy_ids', LegacyIdPattern);

		const order = DecisionKeyOrder as readonly string[];
		const known = pairs.map((p) => p.key).filter((k) => order.includes(k));
		const expected = [...known].sort((a, b) => order.indexOf(a) - order.indexOf(b));
		if (known.join(',') !== expected.join(',')) add('warning', 'key-order', rel, `キーの順が決まりと違う (決まり: ${DecisionKeyOrder.join(' ・ ')})`);
		for (const p of pairs) {
			if (!order.includes(p.key)) add('warning', 'unknown-key', rel, `知らないキー: ${p.key}`);
		}
	}

	// 同じ id のファイルが複数ある (別の PC で、同じ親へ同時に足したとき)
	const byId = new Map<string, string[]>();
	for (const info of infos) {
		if (info.id === null) continue;
		byId.set(info.id, [...(byId.get(info.id) ?? []), info.rel]);
	}
	for (const [id, files] of byId) {
		if (files.length > 1) add('error', 'duplicate', files[0], `同じ id ${id} のファイルが ${files.length} 個ある: ${files.map((f) => path.basename(f)).join(' ・ ')}`);
	}

	// 親 ・ refs ・ replaces の参照先 (同じプロジェクトの中だけ)
	const decisionIds = new Set(byId.keys());
	const found = (ref: string): boolean => (DecisionIdPattern.test(ref) ? decisionIds.has(ref) : refExists(root, ref, issueIds));
	for (const info of infos) {
		if (info.parent !== null && !found(info.parent)) add('warning', 'refs', info.rel, `親が見つからない: ${info.parent}`);
		for (const ref of info.refs) if (!found(ref)) add('warning', 'refs', info.rel, `refs の参照先が見つからない: ${ref}`);
		for (const ref of info.replaces) if (!found(ref)) add('warning', 'refs', info.rel, `replaces の参照先が見つからない: ${ref}`);
	}
	return names.length;
}

/** Git の管理外であってほしいもの (root からの相対パス)。末尾が / のものは、中に作られるもののパスで調べる */
const GitIgnoreTargets = ['notes/40_issues/_issues.html'];

/**
 * `git check-ignore` で、管理外になっていないものを返す (表示は、末尾の / を除いた名前)。
 * git の管理の外 ・ git が無い ・ 調べられないときは、何も返さない (見られないので警告しない)
 */
function notIgnoredByGit(root: string, targets: string[]): string[] {
	const result: string[] = [];
	for (const target of targets) {
		// フォルダは、中に作られるもののパスで調べる (フォルダ自体の除外と、中身の除外は同じ _* で決まる)
		const probe = target.endsWith('/') ? target + 'i000000-00' : target;
		const r = spawnSync('git', ['check-ignore', '-q', '--', probe], { cwd: root, timeout: 15000 });
		if (r.error !== undefined || r.status === null) return [];
		if (r.status === 1) result.push(target.endsWith('/') ? path.posix.basename(target.slice(0, -1)) + '/' : path.posix.basename(target));
		else if (r.status !== 0) return [];
	}
	return result;
}

/** プロジェクトの root を指して検査する。何も書き換えない */
export function checkProject(root: string, opts: CheckOptions = {}): CheckResult {
	const findings: Finding[] = [];
	const add: Add = (level, code, file, message) => { findings.push({ level, code, file, message }); };

	const itemsDir = path.join(root, ...ItemsRel.split('/'));
	checkProjectId(root, itemsDir, add);
	const groups = readGroups(itemsDir, add);

	// 置き場の誤り: items/ 直下と、状態のフォルダ以外の .md
	for (const rel of findMisplaced(itemsDir)) {
		add('error', 'place', rel, '課題は todo/ ・ doing/ ・ pending/ ・ done/ ・ archived/ のどれかのフォルダに置く');
	}

	const entries: Entry[] = [];
	for (const folder of Folders) {
		for (const name of listMdNames(path.join(itemsDir, folder))) {
			entries.push({ rel: `${ItemsRel}/${folder}/${name}`, abs: path.join(itemsDir, folder, name), folder });
		}
	}
	const infos = entries.map((e) => checkIssueFile(e, groups, add, opts));

	// 同じ id のファイルが複数ある (別の PC ・ クラウドで件名違いに立つと、git は競合を出さない)
	const byId = new Map<string, string[]>();
	for (const info of infos) {
		if (info.nameId === null) continue;
		byId.set(info.nameId, [...(byId.get(info.nameId) ?? []), info.rel]);
	}
	const ids = new Set(byId.keys());
	for (const [id, files] of byId) {
		if (files.length > 1) add('error', 'duplicate', files[0], `同じ id ${id} のファイルが ${files.length} 個ある: ${files.map((f) => path.basename(f)).join(' ・ ')}`);
	}

	// refs の参照先
	for (const info of infos) {
		for (const ref of info.refs) {
			if (!refExists(root, ref, ids)) add('warning', 'refs', info.rel, `refs の参照先が見つからない: ${ref}`);
		}
	}

	const decisions = checkDecisions(root, ids, add);

	// 生成物 (_issues.html) は、先頭 _ の決まりで Git から外れている前提 (番号の予約は、ホームの下に置く。p261109-01)
	const notIgnored = notIgnoredByGit(root, GitIgnoreTargets);
	if (notIgnored.length > 0) {
		add('warning', 'gitignore', '.gitignore', `${notIgnored.join(' ・ ')} が Git の管理外になっていない (.gitignore に _* を足す)`);
	}

	findings.sort((a, b) => {
		if (a.file !== b.file) return a.file < b.file ? -1 : 1;
		if (a.level !== b.level) return a.level === 'error' ? -1 : 1;
		return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
	});

	const count = (folder: Folder): number => entries.filter((e) => e.folder === folder).length;
	return {
		findings,
		issues: entries.length,
		todo: count('todo'),
		doing: count('doing'),
		pending: count('pending'),
		done: count('done'),
		archived: count('archived'),
		decisions,
	};
}
