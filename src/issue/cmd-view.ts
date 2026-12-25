/** 閲覧と HTML 出力: view・render */
import fs from 'node:fs';
import path from 'node:path';
import { type Folder } from './check.ts';
import { renderHtml, writeIfChanged } from './render.ts';
import { UsageError } from './ops.ts';
import { ExitOk } from './exit.ts';
import { parseOptions, existingRoot, IdPattern } from './args.ts';
import { foldersFrom } from './view-scope.ts';
import { DefaultRenderFolders, MainPageLabel, defaultOutFile, archiveOutFile, peerOfMain, relShown, openWithDefaultApp } from './render-out.ts';

export function runView(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--state', '--group'], flags: ['--json', '--all'], positionals: 0 });
	const folders: Folder[] = o.values.has('--state') || o.flags.has('--all') ? foldersFrom(o) : DefaultRenderFolders;
	const root = existingRoot(o);
	const outFile = defaultOutFile(root);
	let warnings = 0;
	const r = renderHtml({
		root, outFile, standalone: false, folders, group: o.values.get('--group') ?? null, ids: [],
		warn: (m) => { warnings++; console.error(m); }, peer: peerOfMain(root),
	});
	const written = writeIfChanged(outFile, r.html);
	const shown = relShown(root, outFile);
	const opened = openWithDefaultApp(outFile);
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ file: shown, issues: r.count, written, warnings, opened }));
	} else if (opened) {
		console.log(`[OK] ${shown} を${written === 'unchanged' ? '(変更なし)' : written === 'created' ? '作って' : '作り直して'}開いた (課題 ${r.count} 件)`);
	} else {
		console.log(`[OK] ${shown} を${written === 'unchanged' ? '(変更なし)' : written === 'created' ? '作った' : '作り直した'} (課題 ${r.count} 件)。開けなかったので、自分で開く: ${shown}`);
	}
	return ExitOk;
}

export function runRender(rest: string[]): number {
	const o = parseOptions(rest, { valued: ['--root', '--out', '--state', '--group'], flags: ['--json', '--all', '--standalone'], positionals: 1000 });
	for (const id of o.positionals) {
		if (!IdPattern.test(id)) throw new UsageError(`id の形が違う: ${id} (例: i261103-01)`);
	}
	const standalone = o.flags.has('--standalone');
	const outArg = o.values.get('--out');
	if (standalone && outArg === undefined) throw new UsageError('--standalone は --out と一緒に使う (_issues.html は、ローカルで見る版のため。渡す用は tmp/ などへ出す)');
	const folders: Folder[] = o.values.has('--state') || o.flags.has('--all') ? foldersFrom(o) : DefaultRenderFolders;
	const root = existingRoot(o);
	const outFile = outArg !== undefined ? path.resolve(outArg) : defaultOutFile(root);
	let warnings = 0;
	// 240-A: --out ・ id ・ --group を渡さないときは、保管の一覧 (_issues-archive.html) も作り直す。
	// --all を「全部作り直す」と受け取っても、古い保管の一覧が残らないようにする。リンクを張るため先に作る
	const archiveLines: string[] = [];
	if (outArg === undefined && o.positionals.length === 0 && !o.values.has('--group')) {
		const archiveFile = archiveOutFile(root);
		const a = renderHtml({
			root, outFile: archiveFile, standalone: false, folders: ['archived'], group: null, ids: [],
			warn: (m) => { warnings++; console.error(m); },
			peer: { file: defaultOutFile(root), label: MainPageLabel, always: true },
		});
		if (a.count > 0 || fs.existsSync(archiveFile)) {
			const w = writeIfChanged(archiveFile, a.html);
			const s = relShown(root, archiveFile);
			archiveLines.push(w === 'unchanged' ? `[OK] ${s} は変更なし (課題 ${a.count} 件)` : `[OK] ${s} を${w === 'created' ? '作った' : '作り直した'} (課題 ${a.count} 件)`);
		}
	}
	const r = renderHtml({
		root, outFile, standalone, folders, group: o.values.get('--group') ?? null, ids: o.positionals,
		warn: (m) => { warnings++; console.error(m); },
		peer: outArg === undefined ? peerOfMain(root) : undefined,
	});
	const written = writeIfChanged(outFile, r.html);
	const relToRoot = path.relative(root, outFile);
	const shown = relToRoot.startsWith('..') || path.isAbsolute(relToRoot) ? path.basename(outFile) : relToRoot.split(path.sep).join('/');
	if (o.flags.has('--json')) {
		console.log(JSON.stringify({ file: shown, issues: r.count, written, warnings }));
	} else if (written === 'unchanged') {
		console.log(`[OK] ${shown} は変更なし (課題 ${r.count} 件)`);
	} else {
		console.log(`[OK] ${shown} を${written === 'created' ? '作った' : '作り直した'} (課題 ${r.count} 件)`);
	}
	if (!o.flags.has('--json')) for (const l of archiveLines) console.log(l);
	return ExitOk;
}
