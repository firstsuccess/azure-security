@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0scripts\Install-AuditPrerequisites.ps1"
set "auditExit=%ERRORLEVEL%"
pause
exit /b %auditExit%
