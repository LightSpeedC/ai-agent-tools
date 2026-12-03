@echo off
rem prepare-test: 試験の前に、許可リスト (etc\prepare-test.ini の [allow]) にある exe を止め、0 個になったことを確かめる。
rem 中身は src\prepare-test\main.ts。bun を優先し、無ければ node で走らせる。
rem
rem if ( ) のブロックの中で %errorlevel% を見ないこと。
rem ブロックを入った時点で展開されるため、実行前の値 (0) が返る。
rem 判定は goto で行い、終了コードはブロックの外で読む。
rem
rem 終了コードに 1 と 2 を使わない。1 は下の「bun か node が無い」が使い、
rem Stop フックが 2 を「続ける」と読むため。道具の終了コードは 0 ・ 3 ・ 4 ・ 5 ・ 6。
setlocal
where bun >nul 2>&1
if %errorlevel%==0 goto :bun
where node >nul 2>&1
if %errorlevel%==0 goto :node
echo [NG] bun か node が必要です
exit /b 1

:bun
bun "%~dp0..\src\prepare-test\main.ts" %*
exit /b %errorlevel%

:node
node "%~dp0..\src\prepare-test\main.ts" %*
exit /b %errorlevel%
