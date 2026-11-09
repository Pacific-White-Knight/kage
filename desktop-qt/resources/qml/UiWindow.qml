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

    // Resizing from the edges is Windows' own (WindowPair's WM_NCHITTEST), like Electron.
}
