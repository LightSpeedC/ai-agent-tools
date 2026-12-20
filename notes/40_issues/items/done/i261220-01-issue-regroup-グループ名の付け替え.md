---
schema: 1
id: i261220-01
title: issue: グループ名を一括で付け替える regroup を足す
group: issue ツール
created: 2026-12-20
started: 2026-12-20 18:15
closed: 2026-12-20 18:21
from: file-manager
confirmed: true
refs: m261220-0a
---

## 概要 (目的・背景・依頼)

file-manager の依頼 (m261220-0a)。issue regroup <旧> <新> [--dry-run]。done・archived・todo・doing の全件が対象。--dry-run は件数と対象の課題番号だけを出す。決定 (decisions) の親参照は変えない。困った場面: 品質レビュー q261220-01 の運用指摘で、同じ意味のグループ名が 5 系統に割れている。issue set に --group が無く、手で書き換えると改行や形式を壊す。利用者の指示: 対応する (12/20)。

## 仕様 (実装前)

- `issue regroup <旧> <新> [--dry-run] [--root <dir>] [--json]`。todo・doing・done・archived のうち、`group:` が `<旧>` と一致する課題の、その行だけを書き換える。ファイルは動かさない。決定 (decisions/) は触らない
- `<新>` が既にあるグループでもよい (まとめる用途)。`<旧>` と `<新>` が同じ・空・改行ありは、終了コード 5
- `<旧>` の課題が 1 件も無ければ、終了コード 1
- メタ情報を読めない課題や、書き換える課題に BOM・CR があれば、1 件も書き換えずに終了コード 1
- `items/groups.txt` があれば、`<旧>` の行を `<新>` にする (`<新>` が既にあれば `<旧>` の行を消す)。無ければ作らない
- `--dry-run` は、件数と対象の課題番号だけを出し、何も書き換えない
- commit はしない (ほかの更新の操作と同じ)
- 事前レビューで追加: `groups.txt` は、旧の行だけあれば同じ位置で置き換え、新もあれば旧の行を消し、どちらも無ければ新を末尾に足し、新だけなら変えない。BOM・CR があれば何も書かず 1
- 終了コード 1 にするのは、旧の課題が 0 件で、`groups.txt` にも旧の行が無いとき。行だけ残っていれば直して 0 (途中で失敗したあとの流し直し)
- `<新>` が `|` だけ・課題番号の形なら、終了コード 5 (メタ情報が壊れる・`archive` が番号と読む)
- 書き換えたら `_issues.html` と保管の一覧を作り直す。`--dry-run` は本番と同じ検査をする。`--json` は `from` `to` `dryRun` `ids` `count` `groupsTxt`

今ある動き: `issue new` は groups.txt に無いグループを拒否する・`issue check` は groups.txt に無いグループを警告する・`archive` / `unarchive` はグループ名で対象を選ぶ (どれも変えない)。

## やること
- [済] regroup を実装し、試験 (run-issue-regroup-tests.ts。28 件) ・ ヘルプ ・ 仕様 ・ TOOLS-USAGE を直す
- [済] 事前レビューとソースレビュー (サブエージェント) の指摘を直す。直さない: 名前の形が違う .md は飛ばす (archive と同じ) ・ groups.txt の旧の行が 2 本 (check がエラーにする状態)
- [済] file-manager の確認を受ける
