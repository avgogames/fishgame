@echo off
rem Runs the FishTank Windows installer without changing your PowerShell execution policy.
rem Usage: install-windows.cmd [install|uninstall|status|start|stop] [-Lan] [-Port 8080]
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1" %*
if errorlevel 1 pause
