#include "AppLog.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QMutex>

#include <cstdio>
#include <windows.h>
#include <dbghelp.h>

namespace {
QFile *g_file = nullptr;
QMutex g_lock;
wchar_t g_crashPath[MAX_PATH] = {};
volatile LONG g_crashing = 0;

// Crash report: the exception and the call stack (module+offset, and the function name where a
// .pdb is next to the module), appended to qt.log with plain Win32 calls (the heap may be broken).
void crashWrite(HANDLE file, const char *text)
{
  DWORD written = 0;
  WriteFile(file, text, DWORD(strlen(text)), &written, nullptr);
  WriteFile(GetStdHandle(STD_ERROR_HANDLE), text, DWORD(strlen(text)), &written, nullptr);
}

void crashReport(EXCEPTION_POINTERS *info)
{
  if (InterlockedExchange(&g_crashing, 1)) return;
  HANDLE file = CreateFileW(g_crashPath, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS, 0, nullptr);
  char line[1024];
  SYSTEMTIME now;
  GetLocalTime(&now);
  snprintf(line, sizeof(line), "%02d:%02d:%02d.%03d [critical] CRASH exception 0x%08lX at %p, thread %lu\n", now.wHour, now.wMinute,
           now.wSecond, now.wMilliseconds, info->ExceptionRecord->ExceptionCode, info->ExceptionRecord->ExceptionAddress,
           GetCurrentThreadId());
  crashWrite(file, line);
  HANDLE process = GetCurrentProcess();
  SymSetOptions(SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS | SYMOPT_FAIL_CRITICAL_ERRORS);
  const bool symbols = SymInitializeW(process, nullptr, TRUE);
  void *frames[48];
  const USHORT count = RtlCaptureStackBackTrace(0, 48, frames, nullptr);
  alignas(SYMBOL_INFO) char symbolBuffer[sizeof(SYMBOL_INFO) + 256];
  for (USHORT i = 0; i < count; ++i) {
    const DWORD64 address = DWORD64(frames[i]);
    HMODULE module = nullptr;
    char moduleName[MAX_PATH] = "?";
    if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           reinterpret_cast<LPCSTR>(frames[i]), &module)) {
      char path[MAX_PATH];
      if (GetModuleFileNameA(module, path, MAX_PATH)) {
        const char *slash = strrchr(path, '\\');
        strncpy_s(moduleName, slash ? slash + 1 : path, _TRUNCATE);
      }
    }
    auto *symbol = reinterpret_cast<SYMBOL_INFO *>(symbolBuffer);
    symbol->SizeOfStruct = sizeof(SYMBOL_INFO);
    symbol->MaxNameLen = 255;
    DWORD64 displacement = 0;
    if (symbols && SymFromAddr(process, address, &displacement, symbol)) {
      snprintf(line, sizeof(line), "    #%02u %s+0x%llx  %s+0x%llx\n", i, moduleName, address - DWORD64(module), symbol->Name, displacement);
    } else {
      snprintf(line, sizeof(line), "    #%02u %s+0x%llx\n", i, moduleName, address - DWORD64(module));
    }
    crashWrite(file, line);
  }
  CloseHandle(file);
}

LONG WINAPI crashUnhandled(EXCEPTION_POINTERS *info)
{
  crashReport(info);
  return EXCEPTION_CONTINUE_SEARCH;
}

// Heap corruption and buffer overruns end the process without reaching the unhandled filter.
LONG WINAPI crashVectored(EXCEPTION_POINTERS *info)
{
  const DWORD code = info->ExceptionRecord->ExceptionCode;
  if (code == 0xC0000374 /* STATUS_HEAP_CORRUPTION */ || code == 0xC0000409 /* STATUS_STACK_BUFFER_OVERRUN */) crashReport(info);
  return EXCEPTION_CONTINUE_SEARCH;
}

void handler(QtMsgType type, const QMessageLogContext &, const QString &msg)
{
  static const char *names[] = {"debug", "warning", "critical", "fatal", "info"};
  const QByteArray line = QStringLiteral("%1 [%2] %3\n")
                              .arg(QDateTime::currentDateTime().toString(QStringLiteral("HH:mm:ss.zzz")),
                                   QString::fromLatin1(names[type]), msg)
                              .toUtf8();
  QMutexLocker locker(&g_lock);
  fwrite(line.constData(), 1, size_t(line.size()), stderr);
  fflush(stderr);
  if (g_file) {
    g_file->write(line);
    g_file->flush();
  }
}
} // namespace

void AppLog::consoleAttach()
{
  if (!AttachConsole(ATTACH_PARENT_PROCESS)) return;
  FILE *stream = nullptr;
  freopen_s(&stream, "CONOUT$", "w", stdout);
  freopen_s(&stream, "CONOUT$", "w", stderr);
}

void AppLog::install(const QString &dataDir)
{
  QDir().mkpath(dataDir);
  g_file = new QFile(QDir(dataDir).filePath(QStringLiteral("qt.log")));
  // Append (a second launch that only hands over to the running copy must not wipe its log);
  // start over once it's past 5 MB.
  const bool restart = g_file->size() > 5 * 1024 * 1024;
  if (!g_file->open(QIODevice::WriteOnly | (restart ? QIODevice::Truncate : QIODevice::Append) | QIODevice::Text)) {
    delete g_file;
    g_file = nullptr;
  }
  QDir(dataDir).filePath(QStringLiteral("qt.log")).toWCharArray(g_crashPath);
  SetUnhandledExceptionFilter(crashUnhandled);
  AddVectoredExceptionHandler(1, crashVectored);
  qInstallMessageHandler(handler);
  qInfo().noquote() << "---- start, pid" << QCoreApplication::applicationPid();
}
