---
schema: 1
id: i261219-02
title: issue todo --add の文頭の状態の語の扱いと、検査 todo-log (経過の記録の警告)
group: issue
created: 2026-12-19
started: 2026-12-19 22:10
closed: 2026-12-19 22:14
from: file-manager
confirmed: true
refs: m261219-06
---

## 概要 (目的・背景・依頼)

file-manager からの依頼 (m261219-06)。1. issue todo --add で、文頭の [未] [着手] [済] を状態の語として扱う (今は [済] xxx が [未] [済] xxx の二重印になる。子のセッションが 20 件以上作った)。語が無い文は従来どおり [未]。2. issue check に警告 todo-log を足す。やることの行に、日時や子の名前の入った経過の記録 (約 200 字超) が [未] ・ [着手] で残っていると警告し、行番号を出す (経過の記録を [未] で書くと、本題が済んでも課題を済にできない。最大 77 行の課題がある)。

## やること
- [済] --add の文頭の状態の語を状態にする (ops.ts。語の直後の空白は無くてもよい)
- [済] 検査 todo-log を足す (check.ts。todo-long と重ねない)
- [済] 試験 run-issue-addlog-tests.ts (23 件) を先に書いて Red を見てから実装
- [済] ソースのレビューの指摘 (日時の誤検出・[済]文・弱い判定) を直す
- [済] 資料 (TOOLS-USAGE ・ 課題ファイルの形と検査) と usage ・ golden を直す
- [済] 報告元 (file-manager) の確認を取る (済にするのはその後)
