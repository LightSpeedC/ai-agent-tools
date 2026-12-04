---
schema: 1
id: i261204-01
title: issue new ・ init が、存在しないフォルダを --root に渡されると、フォルダごと作ってしまう
group: issue
created: 2026-12-04
started: 2026-12-04 16:51
closed: 2026-12-04 17:39
from: file-manager m261204-03
confirmed: true
refs: m261204-03
---

file-manager の依頼 (m261204-03)。issue new に存在しないフォルダを --root で渡すと、notes/40_issues/ と project-uuid.txt と課題 1 件を作る (src/issue/main.ts の runNew は --root を path.resolve するだけで検査しない。runInit も同じ)。ほしい形: 存在しないフォルダなら何も作らず、理由を出して失敗 (終了コード 5)。新しい置き場は issue init だけ。確かめ方: 存在しない場所を --root に渡して issue new を流し、終了コードが 0 でなく、その場所が作られていないことを見る。

今ある動き (守るもの):
- 存在するフォルダ (items/ が無くても) を --root に渡した issue new は、置き場と project-uuid.txt を作る (run-issue-ops-tests ・ run-issue-tests が使っているか確かめる)
- issue init は、存在するフォルダに project-uuid.txt を作る・既にあれば変えない
- --root 無しの issue new は、items/ を持つプロジェクトが見つからなければ失敗 (終了コード 5)

実装の記録 (12/4): 試験を先に足し (run-issue-tests.ts)、直す前の版で ❌Red (4 件失敗) を見てから、`resolveExistingDir` (src/issue/main.ts) を足して runNew ・ runInit で使い ✅Green (bun ・ node とも 104 件、issue の試験 12 本は bun で全件成功)。存在しない → 「フォルダが無い」、ファイル → 「フォルダではない」で、どちらも終了コード 5 で何も作らない・変えない。存在する空のフォルダへの init ・ new が置き場を作る動きは、変えず試験で守る (範囲は依頼の「存在しないフォルダ」まで。items/ が無い存在するフォルダへの new を断る形は、決めていない)。TOOLS-USAGE に issue の --root の記述は無く、使い方の文 (init ・ new の行) だけを直した。
レビュー (tools-review、12/4、⚠️0 件・推測 4 件) の扱い: 1 (失敗の文が new も置き場を作る今の動きと食い違って読める) は文を「何も作らない」までにし、存在する空フォルダへの new の試験を足した。2 (ファイルを指す --root の試験が無い) は足し、文を分けた。3 (理由の試験が弱い) は `--root` を含むことを見る形にした。4 (new の行に注記が無い) は足した。

## やること
- [済] 存在しない --root を渡す new ・ init が失敗し、何も作らないことの試験を先に足す (直す前の版で ❌Red を見る)
- [済] runNew ・ runInit に、--root のフォルダが存在することの検査を足す (UsageError、終了コード 5)
- [済] TOOLS-USAGE (issue の --root) と使い方の文を直す
- [済] 実装のあとのレビュー (tools-review) の指摘を確かめる
- [済] file-manager へ知らせ、確かめてもらう (課題を閉じるのは確認のあと)
