---
schema: 1
id: i261216-01
title: src/issue/main.ts を役目で分ける (1063 行。保守性ルールの 1000 行目安を超える)
group: 運用
created: 2026-12-16
closed: 2026-12-16 16:17
---

## 概要 (目的・背景・依頼)
保守性ルール「ファイルの大きさ」(1 つのソースは 1000 行以内を目指す。絶対ではない。超えるときは役目で分ける) に従い、src/issue/main.ts (1063 行) を役目ごとのファイルに分ける。振る舞いは変えない。

## 計画 (分け方)
- main.ts: 入口だけ。`commands` の表・mainEntry・`--help` の組み立て (Flow + Usage + FileFormat を結合する 1 行)・`process.exit`。cmd-* は main.ts を import しない
- usage.ts: Flow・Usage・FileFormat の定数を export するだけ
- exit.ts: ExitOk・ExitFailed・ExitBadArgs
- args.ts: parseOptions・Spec・Options・resolveExistingDir・existingRoot・requireId・IdPattern
- output.ts: label (check・migrate・decide migrate で共用)
- view-scope.ts: foldersFrom・stateLabel・StateToFolder (state 側と view 側の共用)
- render-out.ts: DefaultRenderFolders・defaultOutFile・archiveOutFile・peerOfMain・relShown・autoRender・openWithDefaultApp
- cmd-basic.ts: check・init・new・show (runShow の ID 正規表現は直書きのまま移す)
- cmd-state.ts: list・search・set・todo。`autoRender` は render-out.ts から import する
- cmd-view.ts: render・view (`autoRender` と循環しないよう、共用の定義は render-out.ts 側)
- cmd-group.ts: confirm・archive-before・stats・backfill-closed・group move。IdArgPattern はここに残し、`IdPattern` と違う (archive の番号判定用) と書く
- cmd-migrate.ts: migrate
- cmd-decide.ts: decide・decide migrate。`choice next` は numbers.ts の予約なので cmd-decide に入れず、cmd-basic.ts に置く (理由: 決定の記録ではなく番号の予約)
- ファイルごとの見積もり: 全件 1000 行未満。cmd-decide は約 190 行、cmd-group は約 200 行

## 事前レビュー (tools-review local_77552bdc・2026-12-16)
- ⚠️ 循環 import → 共用の定義を view-scope.ts と render-out.ts に切り出し、cmd-* からはそれだけを import する (反映済み: 上の計画)
- ⚠️ 計画に無い共用の定義 → 上の計画に 1 行ずつ所属を書いた (反映済み)
- ⚠️ ID の正規表現 3 種 (runShow の直書き・IdPattern・IdArgPattern) → 統合しない。移し方は verbatim (反映済み)
- ⚠️ `--help` と誤り時の出力 → 組み立ては main.ts に残す。試験で `--help` のバイト一致を見る (反映済み)
- ⚠️ 副作用 → cmd-* は関数の export だけ。`commands` 表は main.ts (反映済み)
- ❔ runChoice の所属 → cmd-basic.ts に置く (反映済み)
- ❔ 行数の見積もり → 上の計画に書いた (反映済み)
- ❔ 試験が無い → 分ける前に、現在の出力を固定する試験を足す (下の「やること」1 番)
- ❔ bin/issue と tools/40_test の参照先 → 分けた後も main.ts の入口は残るので影響は小さい見込み。確認は実装時に行う

## 今ある動き (守る動き)
全コマンドの出力・終了コード・使い方の文言が変わらないこと。分ける前に、`--help` の出力・代表コマンドの `--json`・誤り時の stderr と終了コード (5) を保存する試験を足し、❌Red を確かめる。そのあとに分け、同じ試験で ✅ を見る。

## 実施の記録
- 分けた後: 固定試験 `tools/40_test/run-issue-output-tests.ts` 8 件 ✅、issue 関連の試験 13 本すべて exit 0 (`run-issue-*.ts`)。型チェック (tsc --noEmit) は通過。
- 分け方の追加: `src/issue/main.ts` の入口の import と、`cmd-*` の共用 (`view-scope.ts`・`render-out.ts`・`args.ts`・`output.ts`・`exit.ts`・`usage.ts`) は、計画どおり。`main.ts` は 96 行。
- 事後レビュー (tools-review local_77552bdc・2026-12-16) の指摘と扱い:
  - ✅ 漏れ・重複・循環 import・--help の組み立て・誤り時の stderr と終了コード: 指摘なし
  - ⚠️ ID の正規表現の違いを捕まえる試験が無い → 試験に `show i261101-0l` (終了コード 5) と `archive i261101-0l` の 2 ケースを足した (反映済み)
  - ⚠️ 試験の範囲が狭い → `search`・`todo`・`stats`・`decide list` の 4 ケースを足した。計 12 ケース (反映済み)
  - ⚠️ golden の出どころが確かめられない → golden を、分ける前の HEAD (`git archive HEAD src`) を取り出した版で保存し直した。試験の説明に保存のしかたを書いた (反映済み)
  - ⚠️ 実行系が片方しか回らない → bun と node の両方で回す形にした。両方で 30 件 ✅ (反映済み)
  - ❔ import の評価順・副作用 → 未確認。分ける前後で固定試験が全ケース一致したことを、確かめた範囲とする
  - ❔ `view-scope.ts` の二重 import → まとめた (反映済み)

## やること
- [済] 事前レビューを tools-review に頼み、指摘を反映する
- [済] 分ける前の出力を固定する試験 (--help・代表コマンドの --json・誤り時の stderr と終了コード 5) を足す (分ける前の版で保存。リファクタなので ❌Red は無く、基準は緑)
- [済] 計画どおりに分けて main.ts を入口だけにする
- [済] 分けたあとに issue 関連の試験を流し、出力と終了コードが変わらないことを見る
- [済] 事後レビューを tools-review に頼み、指摘を直す
- [済] commit・push し、課題を済にする (報告元が無いので confirm は不要)
