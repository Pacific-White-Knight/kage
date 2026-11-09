#include "AppLog.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QMutex>

#include <cstdio>
#include <windows.h>

namespace {
QFile *g_file = nullptr;
QMutex g_lock;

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
  qInstallMessageHandler(handler);
  qInfo().noquote() << "---- start, pid" << QCoreApplication::applicationPid();
}
