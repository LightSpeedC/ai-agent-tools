@echo off
setlocal

rem ---------------------------------------------------------------
rem  office を Rust でビルドする (課題 i261218-01)
rem
rem  出力は src\office-rs\target\release\office.exe。bin\office.cmd ・ bin\office が
rem  これを使う。TypeScript 版は無い。exe は git に含めない。
rem ---------------------------------------------------------------

where cargo >nul 2>&1
if errorlevel 1 goto :nocargo

cargo build --release --manifest-path "%~dp0..\..\src\office-rs\Cargo.toml"
if errorlevel 1 goto :failed

echo.
echo [OK] src\office-rs\target\release\office.exe を作成しました
for %%f in ("%~dp0..\..\src\office-rs\target\release\office.exe") do echo      サイズ: %%~zf バイト
exit /b 0

:nocargo
echo [NG] cargo が見つかりません。Rust を入れてください
exit /b 2

:failed
echo.
echo [NG] ビルドに失敗しました
exit /b 1
