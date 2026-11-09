#include "MpvPlayer.h"

#include <QDebug>
#include <QHash>
#include <QMetaObject>
#include <QVariantMap>

#include <mpv/client.h>

#include <vector>

namespace {

QVariant nodeToVariant(const mpv_node *node)
{
  switch (node->format) {
  case MPV_FORMAT_STRING:
  case MPV_FORMAT_OSD_STRING:
    return QString::fromUtf8(node->u.string);
  case MPV_FORMAT_FLAG:
    return bool(node->u.flag);
  case MPV_FORMAT_INT64:
    return qlonglong(node->u.int64);
  case MPV_FORMAT_DOUBLE:
    return node->u.double_;
  case MPV_FORMAT_NODE_ARRAY: {
    QVariantList list;
    for (int i = 0; i < node->u.list->num; ++i) list << nodeToVariant(&node->u.list->values[i]);
    return list;
  }
  case MPV_FORMAT_NODE_MAP: {
    QVariantMap map;
    for (int i = 0; i < node->u.list->num; ++i) {
      map.insert(QString::fromUtf8(node->u.list->keys[i]), nodeToVariant(&node->u.list->values[i]));
    }
    return map;
  }
  default:
    return {};
  }
}

QString variantToMpvString(const QVariant &value)
{
  if (value.typeId() == QMetaType::Bool) return value.toBool() ? QStringLiteral("yes") : QStringLiteral("no");
  return value.toString();
}

// mpv property -> bridge event name.
const QHash<QString, QString> &observed()
{
  static const QHash<QString, QString> map = {
      {QStringLiteral("time-pos"), QStringLiteral("time")},
      {QStringLiteral("duration"), QStringLiteral("duration")},
      {QStringLiteral("pause"), QStringLiteral("paused")},
      {QStringLiteral("paused-for-cache"), QStringLiteral("buffering")},
      {QStringLiteral("eof-reached"), QStringLiteral("eof")},
      {QStringLiteral("track-list"), QStringLiteral("tracks")},
      {QStringLiteral("video-params"), QStringLiteral("video")},
      {QStringLiteral("video-out-params"), QStringLiteral("videoOut")},
      {QStringLiteral("hwdec-current"), QStringLiteral("hwdec")},
      {QStringLiteral("volume"), QStringLiteral("volume")},
      {QStringLiteral("mute"), QStringLiteral("muted")},
  };
  return map;
}

} // namespace

MpvPlayer::MpvPlayer(QObject *parent) : QObject(parent) {}

MpvPlayer::~MpvPlayer()
{
  if (m_mpv) mpv_terminate_destroy(m_mpv);
}

void MpvPlayer::optionSet(const QString &name, const QString &value)
{
  const int err = mpv_set_option_string(m_mpv, name.toUtf8().constData(), value.toUtf8().constData());
  if (err < 0) qWarning().noquote() << "mpv option" << name << "=" << value << "failed:" << mpv_error_string(err);
}

bool MpvPlayer::start(quintptr wid, const QStringList &options)
{
  m_mpv = mpv_create();
  if (!m_mpv) {
    qCritical() << "mpv_create failed";
    return false;
  }
  const QList<QPair<QString, QString>> defaults = {
      {QStringLiteral("config"), QStringLiteral("no")},  // ignore any user mpv.conf
      {QStringLiteral("wid"), QString::number(qint64(wid))},
      {QStringLiteral("vo"), QStringLiteral("gpu-next")},
      {QStringLiteral("gpu-api"), QStringLiteral("d3d11")},
      {QStringLiteral("hwdec"), QStringLiteral("d3d11va")},
      // Tell the swapchain the video's colour space, so HDR10 goes out as HDR10.
      {QStringLiteral("target-colorspace-hint"), QStringLiteral("yes")},
      {QStringLiteral("video-sync"), QStringLiteral("display-resample")},
      {QStringLiteral("ao"), QStringLiteral("wasapi")},
      {QStringLiteral("input-default-bindings"), QStringLiteral("no")},  // React owns the keyboard
      {QStringLiteral("input-vo-keyboard"), QStringLiteral("no")},
      {QStringLiteral("osc"), QStringLiteral("no")},
      {QStringLiteral("osd-level"), QStringLiteral("0")},
      {QStringLiteral("cursor-autohide"), QStringLiteral("no")},
      {QStringLiteral("keep-open"), QStringLiteral("yes")},
      {QStringLiteral("idle"), QStringLiteral("yes")},
      {QStringLiteral("force-window"), QStringLiteral("yes")},  // black video window from the start
      {QStringLiteral("hr-seek"), QStringLiteral("yes")},
      {QStringLiteral("cache"), QStringLiteral("yes")},
      {QStringLiteral("terminal"), QStringLiteral("no")},
  };
  for (const auto &option : defaults) optionSet(option.first, option.second);
  for (const QString &option : options) {
    const int eq = option.indexOf(QLatin1Char('='));
    if (eq > 0) optionSet(option.left(eq), option.mid(eq + 1));
    else optionSet(option, QStringLiteral("yes"));
  }

  mpv_request_log_messages(m_mpv, "info");
  for (auto it = observed().cbegin(); it != observed().cend(); ++it) {
    mpv_observe_property(m_mpv, 0, it.key().toUtf8().constData(), MPV_FORMAT_NODE);
  }
  mpv_set_wakeup_callback(
      m_mpv, [](void *ctx) { QMetaObject::invokeMethod(static_cast<MpvPlayer *>(ctx), "drain", Qt::QueuedConnection); },
      this);

  const int err = mpv_initialize(m_mpv);
  if (err < 0) {
    qCritical() << "mpv_initialize failed:" << mpv_error_string(err);
    return false;
  }
  m_timeThrottle.start();
  qInfo().noquote() << "mpv" << property(QStringLiteral("mpv-version")).toString() << "started";
  return true;
}

void MpvPlayer::load(const QString &pathOrUrl, double startSeconds, const QStringList &httpHeaders)
{
  if (!m_mpv) return;
  setProperty(QStringLiteral("http-header-fields"), httpHeaders.join(QLatin1Char(',')));
  QStringList args = {QStringLiteral("loadfile"), pathOrUrl, QStringLiteral("replace")};
  if (startSeconds > 0) {
    // loadfile <url> <flags> <index> <options>  (mpv >= 0.38 takes an index before the options)
    args << QStringLiteral("-1") << QStringLiteral("start=%1").arg(startSeconds, 0, 'f', 3);
  }
  setProperty(QStringLiteral("pause"), false);
  command(args);
}

void MpvPlayer::command(const QStringList &args)
{
  if (!m_mpv || args.isEmpty()) return;
  std::vector<QByteArray> bytes;
  bytes.reserve(size_t(args.size()));
  for (const QString &arg : args) bytes.push_back(arg.toUtf8());
  std::vector<const char *> argv;
  for (const QByteArray &b : bytes) argv.push_back(b.constData());
  argv.push_back(nullptr);
  const int err = mpv_command(m_mpv, argv.data());
  if (err < 0) qWarning().noquote() << "mpv command" << args.join(QLatin1Char(' ')) << "failed:" << mpv_error_string(err);
}

void MpvPlayer::setProperty(const QString &name, const QVariant &value)
{
  if (!m_mpv) return;
  const int err = mpv_set_property_string(m_mpv, name.toUtf8().constData(), variantToMpvString(value).toUtf8().constData());
  if (err < 0) qWarning().noquote() << "mpv set" << name << "failed:" << mpv_error_string(err);
}

QVariant MpvPlayer::property(const QString &name) const
{
  if (!m_mpv) return {};
  mpv_node node;
  if (mpv_get_property(m_mpv, name.toUtf8().constData(), MPV_FORMAT_NODE, &node) < 0) return {};
  const QVariant value = nodeToVariant(&node);
  mpv_free_node_contents(&node);
  return value;
}

void MpvPlayer::drain()
{
  while (m_mpv) {
    mpv_event *ev = mpv_wait_event(m_mpv, 0);
    if (ev->event_id == MPV_EVENT_NONE) break;
    switch (ev->event_id) {
    case MPV_EVENT_PROPERTY_CHANGE: {
      auto *prop = static_cast<mpv_event_property *>(ev->data);
      const QString name = observed().value(QString::fromUtf8(prop->name));
      if (name.isEmpty()) break;
      const QVariant value = prop->format == MPV_FORMAT_NODE ? nodeToVariant(static_cast<mpv_node *>(prop->data)) : QVariant();
      m_state.insert(name, value);
      if (name == QLatin1String("time")) {
        // ~4 per second is plenty for a progress bar.
        if (m_timeThrottle.elapsed() < 250) break;
        m_timeThrottle.restart();
      }
      if (name == QLatin1String("eof")) {
        if (value.toBool()) emit event(QStringLiteral("ended"), true);
        break;
      }
      emit event(name, value);
      break;
    }
    case MPV_EVENT_FILE_LOADED:
      emit event(QStringLiteral("loaded"), true);
      break;
    case MPV_EVENT_END_FILE: {
      auto *end = static_cast<mpv_event_end_file *>(ev->data);
      if (end->reason == MPV_END_FILE_REASON_ERROR) {
        emit event(QStringLiteral("error"), QString::fromUtf8(mpv_error_string(end->error)));
      }
      break;
    }
    case MPV_EVENT_LOG_MESSAGE: {
      auto *msg = static_cast<mpv_event_log_message *>(ev->data);
      qInfo().noquote() << QStringLiteral("[mpv/%1] %2").arg(QString::fromUtf8(msg->prefix), QString::fromUtf8(msg->text).trimmed());
      break;
    }
    case MPV_EVENT_SHUTDOWN:
      return;
    default:
      break;
    }
  }
}
