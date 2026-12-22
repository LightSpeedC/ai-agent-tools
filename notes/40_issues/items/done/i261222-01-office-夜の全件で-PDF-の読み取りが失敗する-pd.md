---
schema: 1
id: i261222-01
title: office: 夜の全件で PDF の読み取りが失敗する (pdftotext が登録された PATH に無い)
group: 運用
created: 2026-12-22
started: 2026-12-22 15:33
closed: 2026-12-22 16:07
refs: i261218-01, i261221-01
---

## 概要 (目的・背景・依頼)

12/22 03:00 の夜の全件 (commit 8e5c9a6) で、office の試験 4 通り (bun・node と、exe の呼び出し元 2 通り) が、sample.pdf の 3 項目で失敗した。ほかの試験の失敗は無い。

## 原因

- office.exe は `pdftotext` を PATH から呼ぶ
- この PC の `pdftotext.exe` は、Git の `ucrt64/bin` にある。この場所は、Claude Code のセッションの PATH にはあるが、Windows に登録された PATH (Machine・User) には無い (12/22 測定)
- PATH を登録された分だけにして sample.pdf を読ませると、「pdftotext が見つからない」で終了コード 1。いまのセッションの PATH では読める (12/22 再現)
- 定期の回がこの PATH で動いたことは、記録からは直接は分からない (夜の記録に office の出力の文は出ない)
- 影響は試験だけでない。登録された PATH で動くほかの呼び出し元でも、office は PDF を読めない見込み

## 直し方 (320-B に決定)

12/22 に、利用者の PATH の末尾へ `C:\Program Files\Git\ucrt64\bin` を足した。登録された PATH (Machine・User) だけにして office の試験 (node) を流し、終了コード 0。定期の回そのものでは未確認。ほかの PC では、同じ追加が要る。

### 出した案

登録された PATH には Git の `cmd` フォルダがある (12/22 測定)。

- 320-A (推奨・恒久): office.exe が PATH で見つけられないとき、git の置き場から `ucrt64/bin` の pdftotext を探す。Git がある PC なら、呼び出し元の PATH によらず読める
- 320-B (この PC だけの恒久): 利用者の PATH に pdftotext の場所を足す。ほかの PC では再発する。同じ場所のほかの道具も PATH に入る
- 320-C (暫定): 試験だけが pdftotext の場所を足す。実際の呼び出し元では読めないまま

## やること
- [済] 手元と登録された PATH で、pdftotext の場所を比べて再現する
- [済] 直し方を決める
- [済] 直して、登録された PATH だけで office の試験が通ることを確かめる
