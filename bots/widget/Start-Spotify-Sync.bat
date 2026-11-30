@echo off
title Spotify PC -^> Termux Widget Sync
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0spotify-pc-sync.ps1" -ServerUrl "http://192.168.1.129:3000" -SyncKey "LamiaSync2026"
pause
