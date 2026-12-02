/*
 * Central do Escritório.exe — abre o escritório (Central + ZapFlow).
 * Roda "node\node.exe app\iniciar.cjs" a partir da pasta do próprio .exe, nesta janela.
 * Fechar a janela encerra tudo.
 */
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#include <windows.h>
#include <stdio.h>
#include <wchar.h>

static void pausar(void) {
    wprintf(L"\nPressione Enter para fechar...");
    getwchar();
}

int wmain(void) {
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleTitleW(L"Central do Escritório");

    /* cores ANSI no console do Windows 10+ */
    HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD modo = 0;
    if (GetConsoleMode(out, &modo)) SetConsoleMode(out, modo | 0x0004 /* ENABLE_VIRTUAL_TERMINAL_PROCESSING */);

    wchar_t pasta[MAX_PATH * 2];
    DWORD n = GetModuleFileNameW(NULL, pasta, MAX_PATH * 2);
    if (n == 0 || n >= MAX_PATH * 2) { wprintf(L"Não consegui descobrir a pasta do programa.\n"); pausar(); return 1; }
    wchar_t *barra = wcsrchr(pasta, L'\\');
    if (barra) *barra = 0;

    wchar_t node[MAX_PATH * 2], script[MAX_PATH * 2], cmd[MAX_PATH * 5];
    swprintf(node, MAX_PATH * 2, L"%ls\\node\\node.exe", pasta);
    swprintf(script, MAX_PATH * 2, L"%ls\\app\\iniciar.cjs", pasta);

    if (GetFileAttributesW(node) == INVALID_FILE_ATTRIBUTES || GetFileAttributesW(script) == INVALID_FILE_ATTRIBUTES) {
        wprintf(L"Arquivos do programa não encontrados.\n"
                L"Extraia o zip inteiro (botão direito > Extrair tudo) e abra o .exe de dentro da pasta extraída.\n");
        pausar();
        return 1;
    }

    swprintf(cmd, MAX_PATH * 5, L"\"%ls\" --no-warnings \"%ls\"", node, script);
    wprintf(L"Abrindo a Central do Escritório...\n\n");

    STARTUPINFOW si; PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof si); si.cb = sizeof si;
    ZeroMemory(&pi, sizeof pi);
    if (!CreateProcessW(node, cmd, NULL, NULL, FALSE, 0, NULL, pasta, &si, &pi)) {
        wprintf(L"Não consegui iniciar (erro %lu).\n", GetLastError());
        pausar();
        return 1;
    }
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD codigo = 0;
    GetExitCodeProcess(pi.hProcess, &codigo);
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    if (codigo != 0) pausar();
    return (int)codigo;
}
