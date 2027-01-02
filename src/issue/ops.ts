/*
	issue の操作 (フェーズ 2 の前半): init ・ new ・ show ・ list。
	仕様は notes/50_spec/課題ファイルの形と検査.html、決めた経緯は計画 p261103-01。

	状態は、置いてあるフォルダ (todo / doing / pending / done / archived) で持つ (126-A)。
	ここの関数は、何かを表示せず、結果を返すか、UsageError (引数の誤り) ・ Failure (そのほかの失敗) を投げる。
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Folders, ItemsRel, NamePattern, SlugMax, TodoHeadRe, isPostReviewHead, isRefForm, SlugPattern, listMdNames, type Folder } from './check.ts';
import { bodyStart, fenceLines, scanTodos, skipPrefix, startsWithSkip, toWordForm, withMark } from './todo.ts';
import { FieldKeys, KeyOrder, StampKeys, fieldLines, isRealClosed, isRealDateTime, splitIssue } from './meta.ts';
import { writeAtomic } from '../lib/write-atomic.ts';
import { OldIdFileName, UuidFileName, mainFolderName, copyUuid, maxReserved, numbersBaseOf, numbersPlaceProblem, prune, readProjectFile, reserve, uuidFileText } from './numbers.ts';

/** 引数の誤り。終了コード 5 */
export class UsageError extends Error {}
/** そのほかの失敗 (見つからない ・ 重複 ・ 番号を使い切った)。終了コード 1 */
export class Failure extends Error {}

/** フォルダが表す状態 (archived は、済のまま退避したもの) */
export const StateOf: Record<Folder, string> = { todo: '未', doing: '着手', pending: '保留', done: '済', archived: '済' };

/**
 * 連番の桁 (英字は小文字)。l は欠番にした 35 字 (共通ルール、ai-agent-rules #1903)。
 * 前は l の代わりに大文字の L を使っていた。前からある L の番号は、k と m の間に数える (Legacy)
 */
const Digits = '0123456789abcdefghijkmnopqrstuvwxyz';
const Base = Digits.length;
const Legacy = 'L';
const NumberMax = Base * Base - 1;

/**
 * 既にあるファイルを、読んで直して書き戻すときの書き方 (課題 i261118-01。決定 273-A)。
 * 同じフォルダの一時ファイルに書いてから置き換える。途中で落ちても、半分だけ書かれたファイルは残らない
 */
export function writeText(file: string, text: string): void {
	writeAtomic(file, Buffer.from(text, 'utf8'));
}

function itemsDirOf(root: string): string {
	return path.join(root, ...ItemsRel.split('/'));
}

// ---- 日付と連番 ----

/** 今日の日付 (JST) の yyyy-mm-dd。試験だけが、環境変数 ISSUE_TEST_TODAY で固定する */
export function todayJst(): string {
	const fixed = process.env.ISSUE_TEST_TODAY;
	if (fixed !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(fixed)) return fixed;
	const parts = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
	const v = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
	return v('year') + '-' + v('month') + '-' + v('day');
}

/**
 * いまの日時 (JST) の yyyy-mm-dd hh:mm。試験だけが、環境変数 ISSUE_TEST_NOW (yyyy-mm-dd hh:mm) で固定する。
 * ISSUE_TEST_TODAY だけがあれば、日付はそれ、時刻はいまの時刻にする
 */
export function nowJst(): string {
	const fixed = process.env.ISSUE_TEST_NOW;
	if (fixed !== undefined && isRealDateTime(fixed)) return fixed;
	// 日付と時刻は、1 つの Date から取る (別々に取ると、0 時をまたいだとき日付と時刻がずれる)
	const now = new Date();
	const parts = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
	const v = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
	const day = process.env.ISSUE_TEST_TODAY;
	const date = day !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : `${v('year')}-${v('month')}-${v('day')}`;
	return date + ' ' + v('hour').padStart(2, '0') + ':' + v('minute').padStart(2, '0');
}

function nnOf(n: number): string {
	return Digits[Math.floor(n / Base) % Base] + Digits[n % Base];
}

/** 桁の値。前からある L は k と m の間 (k + 0.5) */
function digitOf(c: string): number {
	return c === Legacy ? Digits.indexOf('k') + 0.5 : Digits.indexOf(c);
}

/** 連番の値。前からある L を含むときは小数になるので、新しい番号は切り上げて取る */
function numberOf(nn: string): number {
	const a = digitOf(nn[0]);
	const b = digitOf(nn[1]);
	return a < 0 || b < 0 ? -1 : a * Base + b;
}

/** id を、日付と連番の順に並べるための比較 (文字コード順と違う: 前からある L は 0〜9 と a〜k の後) */
export function compareId(a: string, b: string): number {
	const da = a.slice(1, 7);
	const db = b.slice(1, 7);
	if (da !== db) return da < db ? -1 : 1;
	return numberOf(a.slice(8, 10)) - numberOf(b.slice(8, 10));
}

// ---- init ----

/**
 * project-uuid.txt を作る (207-A ・ 208-A)。既にあれば変えない (newId なら project_uuid を振り直す)。
 * 古い project-id.txt があれば、乱数を変えずに project-uuid.txt へ移し、古いほうを消す (moved)
 */
export function initProject(root: string, newId: boolean): { rel: string; result: 'created' | 'exists' | 'replaced' | 'moved' } {
	if (newId) requireNumbersPlace();
	const rel = ItemsRel + '/' + UuidFileName;
	const file = path.join(itemsDirOf(root), UuidFileName);
	const oldFile = path.join(itemsDirOf(root), OldIdFileName);
	const current = readProjectFile(root);
	if (current !== null && !newId) {
		if (current.kind === 'uuid') return { rel, result: 'exists' };
		if (current.uuid === null || !/^[0-9a-f]{32}$/.test(current.uuid)) throw new Failure(`${ItemsRel}/${OldIdFileName} の project_id が読めない (直してから issue init)`);
		fs.writeFileSync(file, uuidFileText(current.uuid, mainFolderName(root)), { flag: 'wx' });
		fs.rmSync(oldFile);
		return { rel, result: 'moved' };
	}
	const projectId = current?.projectId ?? mainFolderName(root);
	const uuid = crypto.randomUUID().replace(/-/g, '');
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeText(file, uuidFileText(uuid, projectId, current?.formerIds ?? []));
	fs.rmSync(oldFile, { force: true });
	// 前の uuid の予約を、新しい uuid の名前に写す (222-A)
	if (current?.uuid) copyUuid(root, current.uuid, uuid, projectId);
	return { rel, result: current !== null ? 'replaced' : 'created' };
}

/** 予約を使う操作は、何かを書く前にこれを呼ぶ。試験中の印があるのに置き場の指定が無ければ、失敗にする (i261227-01 の決定 370-A) */
export function requireNumbersPlace(): void {
	const problem = numbersPlaceProblem();
	if (problem !== null) throw new Failure(problem);
}

/** 番号の予約の置き場。キーを決められなければ (project-uuid.txt を作ったあとなので、ふつうは起きない) 失敗にする */
export function numbersBaseFor(root: string): string {
	const base = numbersBaseOf(root);
	if (base === null) throw new Failure(`番号の予約の置き場を決められない (${ItemsRel}/${UuidFileName} が無い。issue init で作る)`);
	prune(base, todayJst());
	return base;
}

// ---- new ----

/** 題から件名 (スラッグ) を作る。使えない文字は - にし、30 文字までに切る。作れなければ空 */
export function slugFromTitle(title: string): string {
	let out = '';
	for (const ch of title.trim()) out += SlugPattern.test(ch) ? ch : '-';
	out = out.replace(/-+/g, '-').replace(/^-|-$/g, '');
	return [...out].slice(0, SlugMax).join('').replace(/-$/, '');
}

export function singleLine(value: string, name: string): string {
	const text = value.trim();
	if (text === '') throw new UsageError(`${name} が空`);
	if (text.includes('\n') || text.includes('\r')) throw new UsageError(`${name} に改行は書けない`);
	return text;
}

function hasFileWithId(root: string, id: string): boolean {
	for (const folder of Folders) {
		if (listMdNames(path.join(itemsDirOf(root), folder)).some((n) => n.startsWith(id + '-'))) return true;
	}
	return false;
}

/** その日 (yymmdd) の連番の最大。無ければ 0 */
function maxNumber(root: string, date6: string): number {
	const pattern = new RegExp(`^i${date6}-([0-9a-kLm-z]{2})-`);
	let max = 0;
	for (const folder of Folders) {
		for (const name of listMdNames(path.join(itemsDirOf(root), folder))) {
			const m = pattern.exec(name);
			if (m !== null) max = Math.max(max, numberOf(m[1]));
		}
	}
	return max;
}

export type NewOptions = { title: string; group: string; slug?: string; from?: string; refs?: string; body?: string; state?: string; id?: string };

/** --id で指定できる番号の形 (i270103-01 の決定 401-A)。日付は実在する日、連番は 01 からで、欠番の l と古い L は使わない */
function checkNewId(id: string): string {
	const m = /^i(\d{2})(\d{2})(\d{2})-([0-9a-km-z]{2})$/.exec(id);
	const ok = m !== null && m[4] !== '00' && isRealDateTime(`20${m[1]}-${m[2]}-${m[3]} 00:00`);
	if (!ok) throw new UsageError(`--id の形が違う: ${id} (例: i261103-01。日付は実在する日、連番は 01 から。l は使わない)`);
	return id;
}

/** new で使える状態。着手は started、済は closed が要るので、立てたあとに set で変える */
const NewTargets: Record<string, Folder> = { 未: 'todo', 保留: 'pending' };

/** todo/ (state が保留なら pending/) に課題を作る。何かを作る前に、引数をすべて確かめる */
export function newIssue(root: string, o: NewOptions): { id: string; rel: string; createdProjectId: boolean } {
	const folder = NewTargets[o.state ?? '未'];
	if (folder === undefined) throw new UsageError(`new の --state に使えない語: ${o.state} (未 ・ 保留。着手 ・ 済 は、立てたあとに issue set で変える)`);
	const title = singleLine(o.title, '--title');
	const group = singleLine(o.group, '--group');
	const from = o.from === undefined ? undefined : singleLine(o.from, '--from');
	let refs: string | undefined;
	if (o.refs !== undefined) {
		const parts = o.refs.split(',').map((s) => s.trim());
		if (parts.some((s) => !isRefForm(s))) throw new UsageError(`--refs の形が違う: ${o.refs} (番号をカンマで区切る。chat の発言は #1923 か m261117-0c の形)`);
		refs = parts.join(', ');
	}
	const slug = o.slug !== undefined ? o.slug : slugFromTitle(title);
	if (slug === '') throw new UsageError('題から件名を作れない。--slug で指定する');
	if (!SlugPattern.test(slug)) throw new UsageError(`--slug に使えない文字がある: ${slug} (英数字 ・ - ・ _ ・ . ・ 日本語だけ。空白は不可)`);
	if ([...slug].length > SlugMax) throw new UsageError(`--slug が ${SlugMax} 文字を超えている: ${slug}`);

	const groupsFile = path.join(itemsDirOf(root), 'groups.txt');
	if (fs.existsSync(groupsFile)) {
		const names = fs.readFileSync(groupsFile, 'utf8').split('\n').map((s) => s.trim()).filter((s) => s !== '');
		if (!names.includes(group)) throw new UsageError(`--group ${group} が groups.txt に無い (あるのは: ${names.join(' ・ ')})`);
	}

	// 保管 (archived/) は、グループに課題を立てる妨げにしない (i261109-04-d4。112-A ・ 215-A を改めた)

	const wanted = o.id === undefined ? undefined : checkNewId(o.id);
	if (wanted !== undefined && hasFileWithId(root, wanted)) throw new Failure(`${wanted} の課題は既にある (何も作らない)`);

	requireNumbersPlace();
	// 無いときだけ作る。古い project-id.txt を移すのは issue init の役目 (同時の new で移し合わないため)
	const createdProjectId = readProjectFile(root) === null && initProject(root, false).result === 'created';

	const today = todayJst();
	const date6 = today.slice(2, 4) + today.slice(5, 7) + today.slice(8, 10);
	// 予約は、ホームの下の共有の置き場に取り、書き終えても残す (p261109-01 の 202-A ・ 205-A)
	const base = numbersBaseFor(root);
	const targetDir = path.join(itemsDirOf(root), folder);
	const reservedMax = maxReserved(base, 'ids', new RegExp(`^i${date6}-([0-9a-kLm-z]{2})$`), numberOf);

	// 前からある L の番号は値が小数 (k + 0.5) になるので、切り捨ててから次を取る
	// --id の指定があれば、その番号だけを試す。予約できなければ、ほかの番号にせずに断る
	const first = wanted === undefined ? Math.max(1, Math.floor(maxNumber(root, date6)) + 1, Math.floor(reservedMax) + 1) : 1;
	for (let n = first; n <= (wanted === undefined ? NumberMax : 1); n++) {
		const id = wanted ?? `i${date6}-${nnOf(n)}`;
		if (hasFileWithId(root, id)) continue;
		if (!reserve(base, 'ids', id, { kind: 'issue', title, root: path.resolve(root) })) continue;
		{
			// 予約を取る間に、別の new が作り終えていないかを、もう一度見る
			if (hasFileWithId(root, id)) continue;
			const lines = ['schema: 1', `id: ${id}`, `title: ${title}`, `group: ${group}`, `created: ${today}`];
			if (from !== undefined) lines.push(`from: ${from}`, 'confirmed: false');
			if (refs !== undefined) lines.push(`refs: ${refs}`);
			const trimmedBody = o.body === undefined ? '' : o.body.replace(/\r\n?/g, '\n').trim();
			let body: string;
			if (trimmedBody === '') {
				body = '\n## 概要 (目的・背景・依頼)\n\n## やること\n';
			} else if (/^##(\s|$)/.test(trimmedBody)) {
				body = '\n' + trimmedBody + '\n';
			} else {
				body = '\n## 概要 (目的・背景・依頼)\n\n' + trimmedBody + '\n';
			}
			const name = `${id}-${slug}.md`;
			fs.mkdirSync(targetDir, { recursive: true });
			fs.writeFileSync(path.join(targetDir, name), '---\n' + lines.join('\n') + '\n---\n' + body, { flag: 'wx' });
			return { id, rel: `${ItemsRel}/${folder}/${name}`, createdProjectId };
		}
	}
	if (wanted !== undefined) throw new Failure(`${wanted} は予約済みで使えない (この PC の別の作業が取った番号。何も作らない)`);
	throw new Failure(`${date6} の番号 (01 〜 ${nnOf(NumberMax)}) を使い切った`);
}

// ---- 読む (show ・ list) ----

type Loaded = { folder: Folder; rel: string; text: string };

export function loadFile(root: string, folder: Folder, name: string): Loaded {
	const rel = `${ItemsRel}/${folder}/${name}`;
	const raw = fs.readFileSync(path.join(itemsDirOf(root), folder, name), 'utf8');
	return { folder, rel, text: raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n') };
}

export type IssueView = {
	id: string;
	state: string;
	folder: Folder;
	file: string;
	meta: Record<string, string>;
	body: string;
	todos: { state: string; text: string }[];
	/** ファイルの全文 (人向けの表示に使う) */
	text: string;
};

/** id のファイルを、状態のフォルダすべてから探す。無ければ、複数あれば Failure */
export function locateIssue(root: string, id: string): { folder: Folder; name: string } {
	const found: { folder: Folder; name: string }[] = [];
	for (const folder of Folders) {
		for (const name of listMdNames(path.join(itemsDirOf(root), folder))) {
			if (name.startsWith(id + '-')) found.push({ folder, name });
		}
	}
	if (found.length === 0) throw new Failure(`${id} の課題が見つからない`);
	if (found.length > 1) throw new Failure(`${id} のファイルが複数ある: ${found.map((f) => `${f.folder}/${f.name}`).join(' ・ ')} (issue check で確かめる)`);
	return found[0];
}

/** id のファイルを、状態のフォルダすべてから探して読む */
export function showIssue(root: string, id: string): IssueView {
	const located = locateIssue(root, id);
	const loaded = loadFile(root, located.folder, located.name);
	const parts = splitIssue(loaded.text);
	const meta: Record<string, string> = {};
	for (const p of parts.parsed.pairs) meta[p.key] = p.value;
	const todos: { state: string; text: string }[] = scanTodos(parts.body.split('\n')).items.map((t) => ({ state: t.state, text: t.text }));
	return { id, state: StateOf[loaded.folder], folder: loaded.folder, file: loaded.rel, meta, body: parts.body, todos, text: loaded.text };
}

export type ListItem = { id: string; state: string; folder: Folder; group: string; title: string; created: string; closed?: string; file: string };

/**
 * 指定のフォルダの課題を、id の順に並べて返す。メタ情報が読めないものは飛ばし、warn で知らせる。
 * missing の鍵のどれかを持たない課題だけに絞る (決定 271-A。空なら絞らない)
 */
export function listIssues(root: string, folders: Folder[], group: string | null, warn: (message: string) => void, missing: string[] = [], unconfirmed: boolean = false): ListItem[] {
	const items: ListItem[] = [];
	for (const folder of folders) {
		for (const name of listMdNames(path.join(itemsDirOf(root), folder))) {
			const nameMatch = NamePattern.exec(name);
			if (nameMatch === null) continue;
			let loaded: Loaded;
			try {
				loaded = loadFile(root, folder, name);
			} catch {
				warn(`[警告] ${ItemsRel}/${folder}/${name}: 読めない`);
				continue;
			}
			const parts = splitIssue(loaded.text);
			if (parts.broken) {
				warn(`[警告] ${loaded.rel}: メタ情報を読めない (issue check で確かめる)`);
				continue;
			}
			const get = (k: string): string => parts.parsed.pairs.find((p) => p.key === k)?.value ?? '';
			if (group !== null && get('group') !== group) continue;
			if (missing.length > 0 && !missing.some((k) => get(k) === '')) continue;
			// 報告元があり、確認が false の課題だけ (i261203-03)
			if (unconfirmed && !(parts.parsed.pairs.some((p) => p.key === 'from') && get('confirmed') === 'false')) continue;
			const closed = get('closed');
			items.push({ id: nameMatch[1], state: StateOf[folder], folder, group: get('group'), title: get('title'), created: get('created'), ...(closed !== '' ? { closed } : {}), file: loaded.rel });
		}
	}
	return items.sort((a, b) => compareId(a.id, b.id));
}

// ---- 動かす (set ・ archive ・ unarchive) ----

/**
 * 済 (done/ ・ archived/) へ動かせない理由。動かせるなら空。
 * 報告元の確認が未でも済にできる (決定 322-B) ので、set は allowUnconfirmed で見る。archive は確認待ちを止める
 */
function doneBlockers(text: string, allowUnconfirmed: boolean = false): string[] {
	const parts = splitIssue(text);
	if (parts.broken) return ['メタ情報を読めない'];
	const reasons: string[] = [];
	const open = scanTodos(parts.body.split('\n')).items.filter((t) => t.state !== '済').length;
	if (open > 0) reasons.push(`未・着手のやることが ${open} 件残っている`);
	const get = (k: string): string | undefined => parts.parsed.pairs.find((p) => p.key === k)?.value;
	if (!allowUnconfirmed && get('from') !== undefined && get('confirmed') !== 'true') reasons.push('報告元の確認 (confirmed) が true でない (issue list --unconfirmed で探し、確かめたら issue confirm <id>)');
	return reasons;
}

/** ファイルを動かす。git の管理下 (追跡中) なら git mv、そうでなければ名前を変えるだけ */
function moveIssueFile(root: string, fromRel: string, toRel: string): void {
	const from = path.join(root, ...fromRel.split('/'));
	const to = path.join(root, ...toRel.split('/'));
	if (fs.existsSync(to)) throw new Failure(`${toRel} が既にある (動かさない)`);
	fs.mkdirSync(path.dirname(to), { recursive: true });
	const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '--', fromRel], { cwd: root, encoding: 'utf8', timeout: 30000 }).status === 0;
	if (tracked) {
		const r = spawnSync('git', ['mv', '--', fromRel, toRel], { cwd: root, encoding: 'utf8', timeout: 30000 });
		if (r.status !== 0) throw new Failure(`git mv に失敗した: ${(r.stderr ?? '').trim().split('\n')[0]}`);
	} else {
		fs.renameSync(from, to);
	}
}

/** set で使える状態 (archived は archive で動かす) */
export const SetTargets: Record<string, Folder> = { 未: 'todo', 着手: 'doing', 保留: 'pending', 済: 'done' };

export type SetResult = {
	id: string; state: string; folder: Folder; from: { state: string; folder: Folder }; file: string; moved: boolean;
	/** 動かしたときに書いた・消した日時の鍵 (started ・ closed) */
	stamps: string[];
	/** 報告元の確認が未 (true でない) のまま済にした (i261203-03。--unconfirmed の有無によらない。決定 322-B) */
	unconfirmed?: boolean;
	/** 日時を書けなかった理由 (状態は動かした)。読み書きできないファイル (BOM ・ CR など) のとき */
	warning?: string;
};

/**
 * 動かしたときに書く・消す日時 (課題 i261120-01。決定 278-A ・ 279-A ・ 282-A)。
 * 着手へ: started が無ければ書く (最初の着手日。再着手で上書きしない)。済から戻すなら closed を消す。
 * 済へ: closed を書く。未・保留へ動かすとき、済 (archived を含む) からなら closed を消す。started は消さない。
 * 保留にした日時は書かない
 */
function stampsFor(text: string, from: Folder, target: Folder): FieldValues {
	const parts = splitIssue(text);
	const get = (k: string): string | undefined => parts.broken ? undefined : parts.parsed.pairs.find((p) => p.key === k)?.value;
	const out: FieldValues = {};
	if (target === 'done') out.closed = nowJst();
	if (target === 'doing' && get('started') === undefined) out.started = nowJst();
	if (target !== 'done' && (from === 'done' || from === 'archived') && get('closed') !== undefined) out.closed = '';
	return out;
}

/**
 * 課題の状態を変える (ファイルを隣のフォルダへ動かす)。済にするときは、やることが残っていれば拒否する。
 * 報告元の確認は問わない (決定 322-B)。unconfirmed (--unconfirmed) は、今までの呼び出しのために受けるだけで、動きは変えない。
 * 動かしたあとに、started ・ closed を書く (動かしてから書く: 失敗しても状態は動いたまま。git mv は名前の変更だけを
 * stage するので、日時の書き込みは stage 前の変更として残る)
 */
export function setState(root: string, id: string, state: string, unconfirmed: boolean = false): SetResult {
	const target = SetTargets[state];
	if (target === undefined) throw new UsageError(`--state に使えない語: ${state} (未 ・ 着手 ・ 保留 ・ 済。archived は issue archive で動かす)`);
	if (unconfirmed && target !== 'done') throw new UsageError('--unconfirmed は、--state 済 のときだけ使える (付けなくても、報告元の確認が未のまま済にできる)');
	const cur = locateIssue(root, id);
	const from = { state: StateOf[cur.folder], folder: cur.folder };
	// archived から直接動かせるのは、保留だけ (課題 i261225-03)
	if (cur.folder === 'archived' && target !== 'pending') throw new Failure(`${id} は archived/ にある。グループを戻す issue unarchive <group> のあとで動かす (保留にするなら、そのまま --state 保留)`);
	const toRel = `${ItemsRel}/${target}/${cur.name}`;
	if (cur.folder === target) return { id, state, folder: target, from, file: toRel, moved: false, stamps: [] };
	// 読めなくても (済にしないなら) 動かせた今までの動きを保つ。日時は、読めたときだけ書く
	let text = '';
	try {
		text = loadFile(root, cur.folder, cur.name).text;
	} catch (e) {
		if (target === 'done') throw e;
	}
	if (target === 'done') {
		const reasons = doneBlockers(text, true);
		if (reasons.length > 0) throw new Failure(`${id} を済にできない: ${reasons.join(' ・ ')}`);
	}
	const plan = stampsFor(text, cur.folder, target);
	// 確認が未のまま済にしたか (報告元があり、confirmed が true でない)。ここまで来た済は、ほかの理由では止まらない
	const skipped = target === 'done' && doneBlockers(text).length > 0;
	moveIssueFile(root, `${ItemsRel}/${cur.folder}/${cur.name}`, toRel);
	const result: SetResult = { id, state, folder: target, from, file: toRel, moved: true, stamps: [], ...(skipped ? { unconfirmed: true } : {}) };
	if (Object.keys(plan).length > 0) {
		try {
			result.stamps = setFields(root, id, plan).changed;
		} catch (e) {
			// 理由を問わず (BOM ・ CR ・ EACCES ・ EBUSY)、状態は動いたので、警告にする。
			// もう一度 --state を流しても、動かないので書けない。書くなら --closed / --started
			const key = Object.keys(plan)[0];
			result.warning = `${Object.keys(plan).join(' ・ ')} を書けなかった (状態は動かした): ${(e as Error).message} (直したあと、issue set ${id} --${key} "<yyyy-mm-dd hh:mm>" で書く)`;
		}
	}
	return result;
}

function groupOf(text: string): string | null {
	const parts = splitIssue(text);
	if (parts.broken) return null;
	return parts.parsed.pairs.find((p) => p.key === 'group')?.value ?? null;
}

type Member = { folder: Folder; name: string; id: string; text: string };

/** 指定のフォルダの課題を読む。メタ情報が読めない課題は、unreadable に入れる */
export function loadAll(root: string, folders: Folder[]): { members: (Member & { group: string })[]; unreadable: string[] } {
	const members: (Member & { group: string })[] = [];
	const unreadable: string[] = [];
	for (const folder of folders) {
		for (const name of listMdNames(path.join(itemsDirOf(root), folder))) {
			const nameMatch = NamePattern.exec(name);
			if (nameMatch === null) continue;
			let text: string;
			try {
				text = loadFile(root, folder, name).text;
			} catch {
				unreadable.push(`${folder}/${name}`);
				continue;
			}
			const group = groupOf(text);
			if (group === null) unreadable.push(`${folder}/${name}`);
			else members.push({ folder, name, id: nameMatch[1], text, group });
		}
	}
	return { members, unreadable };
}

export type GroupMoveResult = { group: string; moved: string[]; already: number };

/** グループの全件が済 (done/) なら、archived/ へ動かす。1 件でも満たさなければ、1 件も動かさない */
export function archiveGroup(root: string, group: string): GroupMoveResult {
	const { members, unreadable } = loadAll(root, Folders.filter((f) => f !== 'archived'));
	if (unreadable.length > 0) throw new Failure(`メタ情報を読めない課題があり、グループを判定できない: ${unreadable.join(' ・ ')} (issue check で確かめる)`);
	const mine = members.filter((m) => m.group === group);
	const archivedCount = loadAll(root, ['archived']).members.filter((m) => m.group === group).length;
	if (mine.length === 0 && archivedCount === 0) throw new Failure(`グループ ${group} の課題が無い`);
	const open = mine.filter((m) => m.folder !== 'done');
	if (open.length > 0) throw new Failure(`グループ ${group} に、未・着手・保留の課題が残っている: ${open.map((m) => m.id).join(' ・ ')}`);
	const problems: string[] = [];
	for (const m of mine) {
		const reasons = doneBlockers(m.text);
		if (reasons.length > 0) problems.push(`${m.id} (${reasons.join(' ・ ')})`);
	}
	if (problems.length > 0) throw new Failure(`済の条件を満たさない課題がある: ${problems.join(' ・ ')}`);
	for (const m of mine) {
		if (fs.existsSync(path.join(itemsDirOf(root), 'archived', m.name))) throw new Failure(`${ItemsRel}/archived/${m.name} が既にある (動かさない)`);
	}
	const sorted = [...mine].sort((a, b) => compareId(a.id, b.id));
	for (const m of sorted) moveIssueFile(root, `${ItemsRel}/done/${m.name}`, `${ItemsRel}/archived/${m.name}`);
	return { group, moved: sorted.map((m) => m.id), already: archivedCount };
}

/** 済の課題を 1 件だけ archived/ へ動かす (214-A)。既に archived/ にあれば moved は空 */
export function archiveOne(root: string, id: string): GroupMoveResult {
	const { members, unreadable } = loadAll(root, [...Folders]);
	const me = members.find((m) => m.id === id);
	if (me === undefined) {
		if (unreadable.length > 0) throw new Failure(`課題 ${id} が見つからない (メタ情報を読めない課題がある: ${unreadable.join(' ・ ')})`);
		throw new Failure(`課題 ${id} が無い`);
	}
	if (me.folder === 'archived') return { group: me.group, moved: [], already: 1 };
	if (me.folder !== 'done') throw new Failure(`課題 ${id} は ${StateOf[me.folder]}。済 (done/) の課題だけを archived/ へ動かせる`);
	const reasons = doneBlockers(me.text);
	if (reasons.length > 0) throw new Failure(`課題 ${id} は済の条件を満たさない: ${reasons.join(' ・ ')}`);
	if (fs.existsSync(path.join(itemsDirOf(root), 'archived', me.name))) throw new Failure(`${ItemsRel}/archived/${me.name} が既にある (動かさない)`);
	moveIssueFile(root, `${ItemsRel}/done/${me.name}`, `${ItemsRel}/archived/${me.name}`);
	return { group: me.group, moved: [id], already: 0 };
}

/**
 * その日より前の済の課題を、グループを問わず archived/ へ動かす (216-A)。
 * 済にした日 (closed の日付) があればそれで、無ければ立てた日 (created) で選ぶ (課題 i261120-01 の決定 280-B。i261109-04-d3 を置き換える)。
 * 済の条件を満たさない課題は飛ばす。dryRun なら動かさない
 */
export function archiveClosedBefore(root: string, before: string, dryRun: boolean): { moved: string[]; skipped: { id: string; reason: string }[] } {
	const { members } = loadAll(root, ['done']);
	// frontmatter の鍵だけを見る (本文の行頭の「closed: …」を拾わない)。closed の形が正しいときだけ頭 10 文字を使い、誤りなら created に落とす (stats と同じ選び方)
	const get = (text: string, k: string): string => {
		const parts = splitIssue(text.replace(/\r/g, ''));
		if (!parts.broken) return (parts.parsed.pairs.find((p) => p.key === k)?.value ?? '').trim();
		return new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(text.replace(/\r/g, ''))?.[1].trim() ?? '';   // メタ情報を読めない課題は、飛ばす理由が出る (doneBlockers)
	};
	const targets = members.filter((m) => {
		const raw = get(m.text, 'closed');
		const d = raw !== '' && isRealClosed(raw) ? raw.slice(0, 10) : '';
		const c = d !== '' ? d : get(m.text, 'created');
		return c !== '' && c < before;
	}).sort((a, b) => compareId(a.id, b.id));
	const moved: string[] = [];
	const skipped: { id: string; reason: string }[] = [];
	for (const m of targets) {
		const reasons = doneBlockers(m.text);
		if (reasons.length > 0) { skipped.push({ id: m.id, reason: reasons.join(' ・ ') }); continue; }
		if (fs.existsSync(path.join(itemsDirOf(root), 'archived', m.name))) { skipped.push({ id: m.id, reason: `${ItemsRel}/archived/${m.name} が既にある` }); continue; }
		if (!dryRun) moveIssueFile(root, `${ItemsRel}/done/${m.name}`, `${ItemsRel}/archived/${m.name}`);
		moved.push(m.id);
	}
	return { moved, skipped };
}

/** archived/ のグループの課題を、done/ へ戻す */
export function unarchiveGroup(root: string, group: string): GroupMoveResult {
	const { members, unreadable } = loadAll(root, ['archived']);
	if (unreadable.length > 0) throw new Failure(`メタ情報を読めない課題がある: ${unreadable.join(' ・ ')} (issue check で確かめる)`);
	const mine = members.filter((m) => m.group === group);
	if (mine.length === 0) throw new Failure(`グループ ${group} の課題が archived/ に無い`);
	for (const m of mine) {
		if (fs.existsSync(path.join(itemsDirOf(root), 'done', m.name))) throw new Failure(`${ItemsRel}/done/${m.name} が既にある (動かさない)`);
	}
	const sorted = [...mine].sort((a, b) => compareId(a.id, b.id));
	for (const m of sorted) moveIssueFile(root, `${ItemsRel}/archived/${m.name}`, `${ItemsRel}/done/${m.name}`);
	return { group, moved: sorted.map((m) => m.id), already: 0 };
}

// ---- グループ名の付け替え (regroup。課題 i261220-01) ----

export type GroupsTxtChange = 'replaced' | 'removed' | 'added' | 'unchanged' | 'none';
export type RegroupResult = { from: string; to: string; dryRun: boolean; ids: string[]; groupsTxt: GroupsTxtChange };

/** 書き戻して壊れるファイル (BOM ・ CR ・ UTF-8 でないバイト) は書き換えないので、生の内容を読み直して確かめる */
function readClean(abs: string, rel: string): string {
	const bytes = fs.readFileSync(abs);
	const raw = bytes.toString('utf8');
	if (!Buffer.from(raw, 'utf8').equals(bytes)) throw new Failure(`${rel} が UTF-8 でない。直してから (何も書き換えない)`);
	if (raw.startsWith('﻿') || raw.includes('\r')) throw new Failure(`${rel} に BOM か CR (CRLF) がある。issue check で確かめて直してから (何も書き換えない)`);
	return raw;
}

/** groups.txt の直し方。旧の行だけなら同じ位置で置換、新もあれば旧を消す、どちらも無ければ新を足す */
function planGroupsTxt(raw: string, from: string, to: string): { change: GroupsTxtChange; text: string } {
	const lines = raw.split('\n');
	const names = lines.map((l) => l.trim());
	const at = names.indexOf(from);
	const hasTo = names.includes(to);
	if (at >= 0) {
		if (hasTo) return { change: 'removed', text: lines.filter((_, i) => names[i] !== from).join('\n') };
		return { change: 'replaced', text: lines.map((l, i) => names[i] === from ? to : l).join('\n') };
	}
	if (hasTo) return { change: 'unchanged', text: raw };
	return { change: 'added', text: (raw === '' || raw.endsWith('\n') ? raw : raw + '\n') + to + '\n' };
}

/**
 * グループ <from> の課題の group の行を <to> にする。全部のフォルダが対象で、ファイルは動かさない。decisions は触らない。
 * 書く前に全件を確かめ、1 件でも書けないものがあれば何も書き換えない
 */
export function regroup(root: string, from: string, to: string, dryRun: boolean): RegroupResult {
	const a = singleLine(from, '<旧>');
	const b = singleLine(to, '<新>');
	if (a === b) throw new UsageError('<旧> と <新> が同じ');
	// | だけは meta が塊の始まりと読み、番号の形は issue archive が課題番号と読む
	if (b === '|' || /^i\d{6}-[0-9a-zA-Z]{2}$/.test(b)) throw new UsageError(`<新> に使えない名前: ${b}`);
	const { members, unreadable } = loadAll(root, [...Folders]);
	if (unreadable.length > 0) throw new Failure(`メタ情報を読めない課題があり、付け替えられない: ${unreadable.join(' ・ ')} (issue check で確かめる)`);
	const mine = members.filter((m) => m.group === a).sort((x, y) => compareId(x.id, y.id));

	const writes: { abs: string; text: string }[] = [];
	for (const m of mine) {
		const rel = `${ItemsRel}/${m.folder}/${m.name}`;
		const abs = path.join(itemsDirOf(root), m.folder, m.name);
		const raw = readClean(abs, rel);
		const lines = raw.split('\n');
		// 行番号と値は、いま読んだ内容から取る (読み直す間に変わっていたら書かない)
		const pair = splitIssue(raw).parsed.pairs.find((p) => p.key === 'group');
		const at = (pair?.line ?? 0) - 1;
		if (at < 0 || pair?.value !== a ||!/^group:\s*(?!\|\s*$)\S/.test(lines[at])) throw new Failure(`${rel} の group の行を書き換えられない形 (何も書き換えない)`);
		lines[at] = `group: ${b}`;
		writes.push({ abs, text: lines.join('\n') });
	}

	const groupsFile = path.join(itemsDirOf(root), 'groups.txt');
	let groupsTxt: GroupsTxtChange = 'none';
	let groupsNext: string | null = null;
	let listed = false;
	if (fs.existsSync(groupsFile)) {
		const raw = readClean(groupsFile, `${ItemsRel}/groups.txt`);
		listed = raw.split('\n').some((l) => l.trim() === a);
		const plan = planGroupsTxt(raw, a, b);
		groupsTxt = plan.change;
		if (plan.text !== raw) groupsNext = plan.text;
	}
	// 旧の行だけが残っている (途中で失敗したあとの流し直し ・ 課題の無いグループ名) なら、groups.txt を直す
	if (mine.length === 0 && !listed) throw new Failure(`グループ ${a} の課題が無い`);

	if (!dryRun) {
		// groups.txt を先に書く (課題が残っていれば、流し直しで拾える。逆順だと、足すはずの新が抜ける)
		if (groupsNext !== null) writeText(groupsFile, groupsNext);
		let done = 0;
		try {
			for (const w of writes) { writeText(w.abs, w.text); done++; }
		} catch (e) {
			throw new Failure(`${writes.length} 件のうち ${done} 件を書いたところで失敗した (${(e as NodeJS.ErrnoException).code ?? '書けない'})。原因を除いて、同じコマンドを流し直す`);
		}
	}
	return { from: a, to: b, dryRun, ids: mine.map((m) => m.id), groupsTxt };
}

// ---- やること (todo) ----

export type TodoItem = { n: number; state: string; text: string };

function todoItemsOf(lines: string[]): { index: number; item: TodoItem }[] {
	return scanTodos(lines, bodyStart(lines)).items.map((t, i) => ({ index: t.index, item: { n: i + 1, state: t.state, text: t.text } }));
}

export function listTodos(root: string, id: string): TodoItem[] {
	const located = locateIssue(root, id);
	return todoItemsOf(loadFile(root, located.folder, located.name).text.split('\n')).map((t) => t.item);
}

export type TodoEdit = { kind: 'add'; text: string } | { kind: 'set'; n: number; state: string } | { kind: 'skip'; n: number; by: string; reason: string };

/** 見送りの括弧に書く 誰 ・ 理由の形を確かめる (決定 319-A。誰は ・ と括弧と空白を含まない。理由は空でなく、改行を含まない) */
function checkSkipArgs(by: string, reason: string): { by: string; reason: string } {
	const b = by.trim();
	const r = reason.trim();
	if (b === '') throw new UsageError('--skip には --by <誰> が要る (空にしない)');
	if (/[・()（）\s]/.test(b)) throw new UsageError(`--by に ・ ・ 括弧 ・ 空白は書けない (括弧の区切りと衝突する): ${by}`);
	if (r === '') throw new UsageError('--skip には --reason <理由> が要る (空にしない)');
	if (/[\r\n]/.test(r)) throw new UsageError('--reason に改行は書けない');
	return { by: b, reason: r };
}

/** やることを足す・状態を変える。BOM や CR のあるファイルは、書き換えない */
export function editTodo(root: string, id: string, edit: TodoEdit): { todos: TodoItem[]; changed: TodoItem } {
	const located = locateIssue(root, id);
	const rel = `${ItemsRel}/${located.folder}/${located.name}`;
	const abs = path.join(itemsDirOf(root), located.folder, located.name);
	const raw = fs.readFileSync(abs, 'utf8');
	if (raw.startsWith('﻿') || raw.includes('\r')) throw new Failure(`${rel} に BOM か CR (CRLF) がある。issue check で確かめて直してから (書き換えない)`);
	const isDone = located.folder === 'done' || located.folder === 'archived';

	if (edit.kind === 'add') {
		const given = edit.text.trim();
		if (given === '') throw new UsageError('--add の文が空');
		if (/[\r\n]/.test(given)) throw new UsageError('--add の文に改行は書けない');
		// 文頭の状態の語 ([未] ・ [着手] ・ [済]) は、状態として使う (課題 i261219-02。語が無い文は [未])。最初の 1 語だけ
		const lead = /^\[(未|着手|済)\]\s*/.exec(given);
		const mark = lead === null ? '未' : lead[1];
		const text = lead === null ? given : given.slice(lead[0].length).trim();
		if (text === '') throw new UsageError(`--add の文が空 (状態の語 [${mark}] だけで、文が無い)`);
		// ツールの出力 ([OK] ・ [NG] 始まり) をそのまま文にしようとしていたら、足さない (課題 i261219-03)
		if (/^\[(?:OK|NG)\](?:\s|$)/.test(text)) throw new UsageError(`--add の文が [OK] ・ [NG] で始まる。ツールの出力をそのまま文にしようとしていないか (足した文は課題の中にある): ${text.slice(0, 40)}`);
		if (isDone) throw new Failure(`${id} は ${located.folder}/ にある。やること (未) を足せない (先に issue set --state 着手)`);
		const lines = toWordForm(raw.split('\n'));   // 書くのは語の形 (決定 299-1-B)
		const items = todoItemsOf(lines);
		let next: string;
		if (items.length > 0) {
			lines.splice(items[items.length - 1].index + 1, 0, `- [${mark}] ${text}`);
			next = lines.join('\n');
		} else {
			// やることの行が無いとき。本文だけ・フェンスの外の「## 」見出しを見る (検査と同じ)
			const start = bodyStart(lines);
			const fenced = fenceLines(lines, start);
			const isHead = (i: number): boolean => i >= start && !fenced.has(i) && lines[i].startsWith('## ');
			const empty = lines.findIndex((l, i) => isHead(i) && TodoHeadRe.test(l));
			const post = lines.findIndex((l, i) => isHead(i) && isPostReviewHead(l));
			if (empty >= 0) {
				// 空の「## やること」が既にあれば、その下に足す (見出しを二重にしない)
				lines.splice(empty + 1, 0, `- [${mark}] ${text}`);
				next = lines.join('\n');
			} else if (post >= 0) {
				// 事後のレビューの見出しがあれば、その直前に作る (後ろに作ると form-order の警告になる)
				lines.splice(post, 0, ...(post > 0 && lines[post - 1] !== '' ? [''] : []), '## やること', `- [${mark}] ${text}`, '');
				next = lines.join('\n');
			} else {
				next = (raw.endsWith('\n') ? raw : raw + '\n') + `\n## やること\n- [${mark}] ${text}\n`;
			}
		}
		writeText(abs, next);
		const todos = todoItemsOf(next.split('\n')).map((t) => t.item);
		return { todos, changed: todos[todos.length - 1] };
	}

	const lines = toWordForm(raw.split('\n'));   // 書くのは語の形 (決定 299-1-B)
	const items = todoItemsOf(lines);
	if (!Number.isInteger(edit.n) || edit.n < 1 || edit.n > items.length) throw new UsageError(`やることの番号が範囲外: ${edit.n} (1 〜 ${items.length})`);
	if (edit.kind === 'skip') {
		// 見送り (課題 i261219-01。決定 318-A ・ 319-A): 未 ・ 着手の行を「- [済] [見送り] (誰・日付・理由: …) 元の文」にする
		const { by, reason } = checkSkipArgs(edit.by, edit.reason);
		const at = items[edit.n - 1];
		if (at.item.state === '済') throw new Failure(`やること ${edit.n} は済 (見送りにできるのは、未 ・ 着手の行だけ)`);
		if (startsWithSkip(at.item.text)) throw new Failure(`やること ${edit.n} は、すでに [見送り] が付いている (状態だけ直すなら --done ${edit.n})`);
		// 字下げは保ち、印と文の間は 1 空白にする (括弧の後ろに空白が無い行 ・ 文が空の行も、正の形に揃える)
		const indent = /^\s*/.exec(lines[at.index])?.[0] ?? '';
		lines[at.index] = `${indent}- [済] ${skipPrefix(by, todayJst(), reason)}${at.item.text}`.trimEnd();
		const nextSkip = lines.join('\n');
		if (nextSkip !== raw) writeText(abs, nextSkip);
		const todosSkip = todoItemsOf(nextSkip.split('\n')).map((t) => t.item);
		return { todos: todosSkip, changed: todosSkip[edit.n - 1] };
	}
	if (isDone && edit.state !== '済') throw new Failure(`${id} は ${located.folder}/ にある。やることを ${edit.state} にできない (先に issue set --state 着手)`);
	const target = items[edit.n - 1];
	lines[target.index] = withMark(lines[target.index], edit.state);
	const next = lines.join('\n');
	if (next !== raw) writeText(abs, next);
	const todos = todoItemsOf(next.split('\n')).map((t) => t.item);
	return { todos, changed: todos[edit.n - 1] };
}

// ---- 報告元の確認 (confirm) ----

export type ConfirmResult = { id: string; confirmed: boolean; from: string; changed: boolean; file: string };

/**
 * 報告元の確認 (confirmed) を true / false に直す。フォルダは動かさず、その行だけを書き換える。
 * from (報告元) が無い課題には要らないので、UsageError。BOM や CR のあるファイルは、書き換えない
 */
export function setConfirmed(root: string, id: string, value: boolean): ConfirmResult {
	const located = locateIssue(root, id);
	const rel = `${ItemsRel}/${located.folder}/${located.name}`;
	const abs = path.join(itemsDirOf(root), located.folder, located.name);
	const raw = fs.readFileSync(abs, 'utf8');
	if (raw.startsWith('﻿') || raw.includes('\r')) throw new Failure(`${rel} に BOM か CR (CRLF) がある。issue check で確かめて直してから (書き換えない)`);
	const parts = splitIssue(raw);
	if (parts.broken) throw new Failure(`${rel} のメタ情報を読めない。issue check で確かめて直してから (書き換えない)`);
	const get = (k: string): string | undefined => parts.parsed.pairs.find((p) => p.key === k)?.value;
	const from = get('from');
	if (from === undefined) throw new UsageError(`${id} には from (報告元) が無い。confirmed は、他プロジェクトからの報告の課題だけに要る`);
	const text = value ? 'true' : 'false';
	if (get('confirmed') === text) return { id, confirmed: value, from, changed: false, file: rel };

	const lines = raw.split('\n');
	const end = lines.indexOf('---', 1);
	let confirmedAt = -1;
	let fromAt = -1;
	for (let i = 1; i < end; i++) {
		if (/^confirmed:/.test(lines[i])) confirmedAt = i;
		if (/^from:/.test(lines[i])) fromAt = i;
	}
	if (confirmedAt >= 0) lines[confirmedAt] = `confirmed: ${text}`;
	else lines.splice(fromAt + 1, 0, `confirmed: ${text}`);
	writeText(abs, lines.join('\n'));
	return { id, confirmed: value, from, changed: true, file: rel };
}

// ---- version ・ released ・ kind ・ note を書く (課題 i261117-03。決定 269-A 〜 272-B) ----

/** 書ける鍵: version ・ released ・ kind ・ note と、started ・ closed (課題 i261120-01。決定 287-D) */
const WritableKeys = [...FieldKeys, ...StampKeys] as const;
export type FieldValues = Partial<Record<(typeof WritableKeys)[number], string>>;
/** 値が yyyy-mm-dd hh:mm (実在する日時) の鍵 */
const DateTimeKeys: readonly string[] = ['released', ...StampKeys];
export type FieldsResult = { id: string; changed: string[]; file: string; /** 書いたあとのメタ情報に残る、形の誤りの数 */ problems: number };

/** key で始まる行から、その鍵の行の範囲 (| の塊なら、続く 2 字下げの行まで) の終わりの次を返す */
function blockEnd(lines: string[], at: number, limit: number): number {
	let i = at + 1;
	if (lines[at].replace(/\s+$/, '').endsWith(': |')) {
		// 塊の中の空行は、そのあとに 2 字下げの行が続くときだけ含める (meta.ts の parsePairs と同じ)
		for (;;) {
			let next = i;
			while (next < limit && lines[next] === '') next++;
			if (next >= limit || !lines[next].startsWith('  ')) break;
			i = next + 1;
		}
	}
	return i;
}

/**
 * 4 つの鍵を書く。値が空文字なら、その鍵を消す。知らない鍵 ・ 鍵の並び ・ 本文は触らない (その行だけを書き換える)。
 * 新しい鍵は、鍵の順 (KeyOrder) で、手前にある鍵の後ろに入れる。BOM や CR のあるファイルは書き換えない
 */
export function setFields(root: string, id: string, values: FieldValues, dryRun = false): FieldsResult {
	const entries = WritableKeys.filter((k) => values[k] !== undefined);
	if (entries.length === 0) throw new UsageError('書く鍵が無い (--version ・ --released ・ --kind ・ --note ・ --started ・ --closed)');
	for (const key of entries) {
		const v = (values[key] ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
		if (key !== 'note' && v.includes('\n')) throw new UsageError(`--${key} に改行は書けない (複数行にできるのは --note だけ)`);
		if (key === 'closed') {
			if (v.trim() !== '' && !isRealClosed(v.trim())) throw new UsageError(`--closed が実在する yyyy-mm-dd hh:mm (または yyyy-mm-dd) でない: ${v} (例: 2026-11-17 11:30)`);
		} else if (DateTimeKeys.includes(key) && v.trim() !== '' && !isRealDateTime(v.trim())) throw new UsageError(`--${key} が実在する yyyy-mm-dd hh:mm でない: ${v} (例: 2026-11-17 11:30)`);
	}
	const located = locateIssue(root, id);
	const rel = `${ItemsRel}/${located.folder}/${located.name}`;
	const abs = path.join(itemsDirOf(root), located.folder, located.name);
	const raw = fs.readFileSync(abs, 'utf8');
	if (raw.startsWith('﻿') || raw.includes('\r')) throw new Failure(`${rel} に BOM か CR (CRLF) がある。issue check で確かめて直してから (書き換えない)`);
	if (splitIssue(raw).broken) throw new Failure(`${rel} のメタ情報を読めない。issue check で確かめて直してから (書き換えない)`);

	let lines = raw.split('\n');
	const changed: string[] = [];
	for (const key of entries) {
		const text = (values[key] ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
		// note は、行頭の空白も値のうち (塊で書く)。ほかは前後の空白を落とす
		const value = key === 'note' ? text : text.trim();
		const end = lines.indexOf('---', 1);
		// いま書いてある鍵の範囲
		let start = -1;
		for (let i = 1; i < end; i++) if (lines[i].startsWith(key + ':')) { start = i; break; }
		const newLines = value === '' ? [] : fieldLines(key, value);
		if (start >= 0) {
			const stop = blockEnd(lines, start, end);
			const old = lines.slice(start, stop);
			if (old.join('\n') === newLines.join('\n')) continue;
			lines = [...lines.slice(0, start), ...newLines, ...lines.slice(stop)];
			changed.push(key);
			continue;
		}
		if (newLines.length === 0) continue;
		// 手前にある鍵 (鍵の順で前のもの) の、いちばん後ろの次へ入れる
		const order = (KeyOrder as readonly string[]).indexOf(key);
		let at = end;
		let found = -1;
		for (let i = 1; i < end; i++) {
			const m = /^([a-z][a-z0-9_]*):/.exec(lines[i]);
			if (m === null) continue;
			const o = (KeyOrder as readonly string[]).indexOf(m[1]);
			if (o >= 0 && o < order) found = blockEnd(lines, i, end);
		}
		if (found >= 0) at = found;
		lines = [...lines.slice(0, at), ...newLines, ...lines.slice(at)];
		changed.push(key);
	}
	// dryRun は、値と対象のファイルの検査だけをして、書かない (--state と一緒のとき、状態を動かす前に誤りを見つける)
	const nextText = lines.join('\n');
	if (changed.length > 0 && !dryRun) writeText(abs, nextText);
	// 書いたあとのメタ情報に形の誤り (重複 ・ x-foo など) が残っているか。残っていても書く (その行だけを書き換える設計) が、呼び出し側が知らせる (決定 274-A)
	const problems = splitIssue(nextText).parsed.problems.length;
	return { id, changed, file: rel, problems };
}

// ---- 探す (search) ----

export type SearchHit = ListItem & { matches: { line: number; text: string }[] };

const SnippetMax = 120;

/** 指定のフォルダの課題から、題と本文 (ファイルの全文) に語を含む行を探す。英字は大小を区別しない */
/**
 * 探す語から、1 行が当たるかを返す関数を作る。regex が真なら正規表現として (213-A)、偽なら部分一致で探す。
 * どちらも英字の大小を区別しない。壊れた式は UsageError (終了コード 5)
 */
export function lineMatcher(term: string, regex: boolean): (line: string) => boolean {
	if (!regex) {
		const needle = term.toLowerCase();
		return (line) => line.toLowerCase().includes(needle);
	}
	let re: RegExp;
	try {
		re = new RegExp(term, 'i');
	} catch (e) {
		throw new UsageError(`--regex の式が読めない: ${term} (${(e as Error).message})`);
	}
	return (line) => re.test(line);
}

export function searchIssues(root: string, term: string, folders: Folder[], group: string | null, warn: (message: string) => void, regex = false): SearchHit[] {
	const hit = lineMatcher(term, regex);
	const hits: SearchHit[] = [];
	for (const folder of folders) {
		for (const name of listMdNames(path.join(itemsDirOf(root), folder))) {
			const nameMatch = NamePattern.exec(name);
			if (nameMatch === null) continue;
			let loaded: Loaded;
			try {
				loaded = loadFile(root, folder, name);
			} catch {
				warn(`[警告] ${ItemsRel}/${folder}/${name}: 読めない`);
				continue;
			}
			const parts = splitIssue(loaded.text);
			if (parts.broken) {
				warn(`[警告] ${loaded.rel}: メタ情報を読めない (issue check で確かめる)`);
				continue;
			}
			const get = (k: string): string => parts.parsed.pairs.find((p) => p.key === k)?.value ?? '';
			if (group !== null && get('group') !== group) continue;
			const matches: { line: number; text: string }[] = [];
			loaded.text.split('\n').forEach((line, index) => {
				if (hit(line)) matches.push({ line: index + 1, text: [...line.trim()].slice(0, SnippetMax).join('') });
			});
			if (matches.length === 0) continue;
			const closed = get('closed');
			hits.push({ id: nameMatch[1], state: StateOf[folder], folder, group: get('group'), title: get('title'), created: get('created'), ...(closed !== '' ? { closed } : {}), file: loaded.rel, matches });
		}
	}
	return hits.sort((a, b) => compareId(a.id, b.id));
}
