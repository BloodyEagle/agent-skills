@echo off
rem Переключение ZCode <-> guardrails. Примеры:
rem   zcode-route.cmd -Preview
rem   zcode-route.cmd -Status
rem   zcode-route.cmd -On
rem   zcode-route.cmd -On -IncludeZai
rem   zcode-route.cmd -Off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0zcode-route.ps1" %*
