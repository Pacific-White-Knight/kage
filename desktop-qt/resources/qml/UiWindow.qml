import QtQuick
import QtQuick.Window
import QtWebEngine
import QtWebChannel

// The top window of the pair: the whole React app, transparent wherever the page is, so mpv's
// video (in the owner window underneath) shows through on the player page.
Window {
    id: win
    visible: false
    color: "transparent"
    flags: Qt.Window | Qt.FramelessWindowHint
    title: "Media Ninja"
    minimumWidth: 640
    minimumHeight: 400

    WebChannel {
        id: channel
        Component.onCompleted: channel.registerObject("bridge", mnBridge)
    }

    WebEngineView {
        id: view
        anchors.fill: parent
        backgroundColor: "transparent"
        profile: mnProfile
        webChannel: channel
        url: mnUiUrl
        settings.playbackRequiresUserGesture: false
        settings.fullScreenSupportEnabled: true

        // The server may still be starting: retry the first load like Electron does (20 x 300 ms).
        property int retries: 0
        onLoadingChanged: (request) => {
            if (request.status === WebEngineView.LoadFailedStatus && retries < 20) {
                retries += 1
                retry.restart()
            } else if (request.status === WebEngineView.LoadSucceededStatus) {
                retries = 0
            }
        }
        // Page warnings/errors and the native player's "[native]" breadcrumbs go to qt.log.
        onJavaScriptConsoleMessage: (level, message, lineNumber, sourceID) => {
            if (level !== WebEngineView.InfoMessageLevel || message.startsWith("[native]"))
                console.log("[web]", message)
        }
        // Trailers / <video> fullscreen from the page.
        onFullScreenRequested: (request) => {
            request.accept()
            mnBridge.windowSetFullscreen(request.toggleOn)
        }
        Timer {
            id: retry
            interval: 300
            onTriggered: view.reload()
        }
    }

    // Resize borders for the frameless window (not while maximised or fullscreen).
    readonly property bool resizable: win.visibility === Window.Windowed
    readonly property int grip: 6
    Repeater {
        model: [
            { edges: Qt.LeftEdge, x: 0, y: win.grip, w: win.grip, h: -2 * win.grip, cursor: Qt.SizeHorCursor },
            { edges: Qt.RightEdge, x: -win.grip, y: win.grip, w: win.grip, h: -2 * win.grip, cursor: Qt.SizeHorCursor },
            { edges: Qt.TopEdge, x: win.grip, y: 0, w: -2 * win.grip, h: win.grip, cursor: Qt.SizeVerCursor },
            { edges: Qt.BottomEdge, x: win.grip, y: -win.grip, w: -2 * win.grip, h: win.grip, cursor: Qt.SizeVerCursor },
            { edges: Qt.TopEdge | Qt.LeftEdge, x: 0, y: 0, w: win.grip, h: win.grip, cursor: Qt.SizeFDiagCursor },
            { edges: Qt.TopEdge | Qt.RightEdge, x: -win.grip, y: 0, w: win.grip, h: win.grip, cursor: Qt.SizeBDiagCursor },
            { edges: Qt.BottomEdge | Qt.LeftEdge, x: 0, y: -win.grip, w: win.grip, h: win.grip, cursor: Qt.SizeBDiagCursor },
            { edges: Qt.BottomEdge | Qt.RightEdge, x: -win.grip, y: -win.grip, w: win.grip, h: win.grip, cursor: Qt.SizeFDiagCursor }
        ]
        delegate: MouseArea {
            required property var modelData
            visible: win.resizable
            // Negative x/y/w/h are relative to the far edge.
            x: modelData.x < 0 ? win.width + modelData.x : modelData.x
            y: modelData.y < 0 ? win.height + modelData.y : modelData.y
            width: modelData.w <= 0 ? win.width + modelData.w : modelData.w
            height: modelData.h <= 0 ? win.height + modelData.h : modelData.h
            cursorShape: modelData.cursor
            onPressed: win.startSystemResize(modelData.edges)
        }
    }
}
