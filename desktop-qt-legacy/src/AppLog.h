#pragma once

#include <QString>

namespace AppLog {
/** Shows output in the terminal the app was started from (it's a GUI exe). */
void consoleAttach();
/** Sends Qt messages to stderr and to <dataDir>/qt.log. */
void install(const QString &dataDir);
}
