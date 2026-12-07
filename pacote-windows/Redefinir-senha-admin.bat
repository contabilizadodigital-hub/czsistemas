@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  REDEFINIR A SENHA DO ADMINISTRADOR
echo  Use so se perdeu a senha E os codigos de recuperacao.
echo  Isso gera uma senha temporaria e desliga a verificacao em duas etapas do administrador.
echo  Fica registrado na auditoria.
echo.
set /p OK= Digite SIM para continuar: 
if /i not "%OK%"=="SIM" goto fim
"node\node.exe" "app\redefinir-senha-admin.cjs" %*
:fim
echo.
pause
