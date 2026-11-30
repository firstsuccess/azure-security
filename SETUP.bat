@echo off
cd /d "%~dp0"
where node >nul || exit /b 1
call npm.cmd ci || exit /b 1
if not exist .env copy .env.example .env
call npm.cmd test
