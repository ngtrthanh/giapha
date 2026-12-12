@echo off
chcp 65001 >nul 2>&1
cd /d "%~dp0"
echo.
echo  Chuyen du lieu CUC BO (anh + du lieu) len web app tren Cloudflare.
echo  Du lieu tren web se bi GHI DE. Lan dau se mo trinh duyet de dang nhap Cloudflare.
echo.
where node >nul 2>&1
if errorlevel 1 ( echo [LOI] Chua cai Node.js. & pause & exit /b 1 )
if not exist "node_modules\wrangler" call npm install --no-audit --no-fund
node scripts\dua-len-web.mjs
pause
