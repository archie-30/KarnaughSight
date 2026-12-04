@echo off
cd /d "%~dp0"
git add -A
set "msg="
set /p msg=Commit message (Enter = update): 
if "%msg%"=="" set "msg=update"
git commit -m "%msg%"
git pull --rebase
git push
echo.
pause
