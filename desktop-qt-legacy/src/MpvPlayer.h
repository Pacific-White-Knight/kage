#pragma once

#include <QElapsedTimer>
#include <QObject>
#include <QStringList>
#include <QVariant>

struct mpv_handle;

/**
 * libmpv in-process. mpv renders into the given native window with vo=gpu-next / gpu-api=d3d11
 * (its own swapchain, so HDR output is real). Property changes and playback events come out as
 * `event(name, value)` on the GUI thread, with the names the web bridge uses:
 * time, duration, paused, buffering, ended, tracks, video, videoOut, hwdec, volume, muted,
 * loaded, error.
 */
class MpvPlayer : public QObject
{
  Q_OBJECT
public:
  explicit MpvPlayer(QObject *parent = nullptr);
  ~MpvPlayer() override;

  /** `options` are extra "name=value" pairs applied after the defaults (from --mpv). */
  bool start(quintptr wid, const QStringList &options);
  void load(const QString &pathOrUrl, double startSeconds, const QStringList &httpHeaders = {});
  void command(const QStringList &args);
  void setProperty(const QString &name, const QVariant &value);
  QVariant property(const QString &name) const;
  /** Latest value of every event (time, duration, tracks, ...) for a page that connects mid-playback. */
  QVariantMap state() const { return m_state; }

signals:
  void event(const QString &name, const QVariant &value);

private:
  Q_INVOKABLE void drain();
  void optionSet(const QString &name, const QString &value);

  mpv_handle *m_mpv = nullptr;
  QElapsedTimer m_timeThrottle;
  QVariantMap m_state;
};
