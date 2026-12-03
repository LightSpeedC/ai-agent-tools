---
schema: 1
id: i261203-03
title: issue: 報告元の確認が未のまま済にできるようにする (--unconfirmed ・ 済でも confirm ・ list --unconfirmed)
group: issue ツール
created: 2026-12-03
started: 2026-12-03 19:32
closed: 2026-12-03 21:56
from: file-manager
confirmed: true
refs: m261203-0f, m261203-0g
---

file-manager からの依頼 (利用者の指示)。確認 (confirmed) が false のままでも、明示して済にでき、済にしたあとも確認待ちが分かるようにする。

今ある動き: set --state 済 は confirmed が true でないと断る (ops.ts doneBlockers)。confirm --undo は済 (done/ ・ archived/) の課題で断る (setConfirmed)。check は、from があり済で confirmed が true でないものを error にする。archive も doneBlockers を通す。list は confirmed を見ない。守る試験: run-issue-edit-tests.ts ・ run-issue-done-tests.ts ・ run-issue-tests (check) の既存の断りの試験。

やること:
- [済] 試験を先に書く (Red を見る)
- [済] 実装: set --state 済 --unconfirmed ・ 済でも confirm と --undo ・ list --unconfirmed ・ check の error をやめる ・ archive は confirmed を問わない
- [済] TOOLS-USAGE の issue の章を直す
- [済] tools-review にレビューを頼む (実装のあと、試験の前)
- [済] file-manager へ、作ったことを返信する (依頼元の確認が取れるまで、この課題は済にしない)
- [済] レビュー (tools-review) の推測 4 件の扱い: 1 (グループ archive の失敗の文に探し方を添える) と 4 (試験の穴 a〜d) は直した。2 (list --unconfirmed は confirmed が無いものを出さない。check が error にするため) と 3 (check に確認待ちの info を出す案) は見送り
