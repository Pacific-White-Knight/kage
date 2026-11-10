cmake_minimum_required(VERSION 3.21)
project(media-ninja-qt VERSION 0.1.0 LANGUAGES CXX RC)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)

# Qt from aqtinstall's default location unless the caller points elsewhere (Qt6_DIR / CMAKE_PREFIX_PATH).
set(MN_QT_DEFAULT "C:/Qt/6.8.3/msvc2022_64")
if(NOT Qt6_DIR AND EXISTS "${MN_QT_DEFAULT}")
  list(APPEND CMAKE_PREFIX_PATH "${MN_QT_DEFAULT}")
endif()
find_package(Qt6 6.8 REQUIRED COMPONENTS Core Gui Widgets Network Qml Quick WebEngineCore WebEngineQuick WebChannel)

set(MPV_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party/mpv")
if(NOT EXISTS "${MPV_DIR}/mpv.lib")
  message(FATAL_ERROR "libmpv is missing: run desktop-qt/scripts/fetch-libmpv.ps1")
endif()

qt_add_executable(media-ninja-qt WIN32
  src/main.cpp
  src/AppLog.cpp src/AppLog.h
  src/VideoWindow.cpp src/VideoWindow.h
  src/WindowPair.cpp src/WindowPair.h
  src/MpvPlayer.cpp src/MpvPlayer.h
  src/HdrSwitch.cpp src/HdrSwitch.h
  src/DisplayMode.cpp src/DisplayMode.h
  src/Bridge.cpp src/Bridge.h
  resources/app.rc
)

qt_add_resources(media-ninja-qt "app"
  PREFIX "/"
  BASE resources
  FILES
    resources/qml/UiWindow.qml
    resources/js/bridge-shim.js
    resources/phase0/overlay.html
    resources/icons/icon.png
)

target_include_directories(media-ninja-qt PRIVATE "${MPV_DIR}/include")

# Dev builds (preset "dev") open the DevTools port 9223 by default; release builds don't.
option(MN_DEV "Development build" OFF)
if(MN_DEV)
  target_compile_definitions(media-ninja-qt PRIVATE MN_DEV)
endif()
target_compile_definitions(media-ninja-qt PRIVATE
  NOMINMAX UNICODE _UNICODE
  # Windows 11 SDK guards: the 24H2 HDR DisplayConfig structs need NTDDI_WIN11_GA or later.
  _WIN32_WINNT=0x0A00 WINVER=0x0A00 NTDDI_VERSION=0x0A00000F
)
target_link_libraries(media-ninja-qt PRIVATE
  Qt6::Core Qt6::Gui Qt6::Widgets Qt6::Network Qt6::Qml Qt6::Quick Qt6::WebEngineCore Qt6::WebEngineQuick Qt6::WebChannel
  "${MPV_DIR}/mpv.lib"
  user32
  dwmapi
  shell32
  dbghelp
)

# libmpv-2.dll next to the exe.
add_custom_command(TARGET media-ninja-qt POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different "${MPV_DIR}/libmpv-2.dll" "$<TARGET_FILE_DIR:media-ninja-qt>"
)
