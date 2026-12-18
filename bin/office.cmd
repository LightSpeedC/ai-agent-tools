@echo off
rem office: Word・Excel・PowerPoint・PDF の文字を UTF-8 で出す (課題 i261218-01)。
rem Rust 版 (src\office-rs\target\release\office.exe) だけ。exe は tools\20_build\build-office-rs.cmd で作る。git には含めない。
setlocal
if exist "%~dp0..\src\office-rs\target\release\office.exe" goto :exe
echo [NG] office.exe がありません。tools\20_build\build-office-rs.cmd で作ってください
exit /b 2

:exe
"%~dp0..\src\office-rs\target\release\office.exe" %*
exit /b %errorlevel%
