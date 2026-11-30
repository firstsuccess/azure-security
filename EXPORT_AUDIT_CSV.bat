@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0scripts\Export-AuditCsv.ps1"
set "auditExit=%ERRORLEVEL%"
echo.
if "%auditExit%"=="2" echo Some audit data is partial. See collection-status.csv.
if "%auditExit%"=="1" echo A collection or setup error occurred. If prerequisites are missing, run SETUP_AUDIT_CSV.bat.
pause
exit /b %auditExit%
