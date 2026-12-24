@echo off
REM Launch the prototype in bin\ with telemetry logging on.
REM
REM A normal run writes no debug.log. This passes --debug, which turns on the page's
REM telemetry channel and appends it to debug.log in TypoZen's data folder.
REM
REM   TypoZen_Debug.bat                      open with an empty document
REM   TypoZen_Debug.bat "tests\band-1600.md" open a specific file

setlocal
set "HERE=%~dp0"

echo Starting TypoZen with --debug
echo Log: %LOCALAPPDATA%\TypoZen_Cache_Portable\debug.log
start "" "%HERE%bin\TypoZen.exe" --debug %*
endlocal
