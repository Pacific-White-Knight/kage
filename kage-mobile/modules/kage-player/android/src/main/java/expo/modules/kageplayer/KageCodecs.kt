package expo.modules.kageplayer

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecInfo.CodecProfileLevel
import android.media.MediaCodecList
import android.os.Build
import android.view.Display

/**
 * What this device decodes, for the server's mobile profile (it plays the original when the device
 * decodes the video, else converts it). Codecs are named as ffprobe names them (the server's
 * `videoCodec`), each with the largest picture any of its decoders takes and whether one does
 * 10-bit; `hdr` is what the screen shows (hdr10, hlg, dolby_vision).
 *
 * A decoder can claim more than it does (a Fire tablet's MediaTek MPEG-4 decoder refuses DivX at
 * the first frame): the app drops a codec that failed in playback, see src/lib/device-video.ts.
 */
object KageCodecs {
  private val CODEC_BY_MIME = mapOf(
    "video/avc" to "h264",
    "video/hevc" to "hevc",
    "video/x-vnd.on2.vp8" to "vp8",
    "video/x-vnd.on2.vp9" to "vp9",
    "video/av01" to "av1",
    "video/mp4v-es" to "mpeg4",
    "video/3gpp" to "h263",
    "video/mpeg2" to "mpeg2video",
    "video/wvc1" to "vc1",
    "video/dolby-vision" to "dolby-vision",
  )

  private val TEN_BIT_PROFILES = mapOf(
    "video/avc" to setOf(CodecProfileLevel.AVCProfileHigh10),
    "video/hevc" to setOf(
      CodecProfileLevel.HEVCProfileMain10,
      CodecProfileLevel.HEVCProfileMain10HDR10,
      CodecProfileLevel.HEVCProfileMain10HDR10Plus,
    ),
    "video/x-vnd.on2.vp9" to setOf(
      CodecProfileLevel.VP9Profile2,
      CodecProfileLevel.VP9Profile3,
      CodecProfileLevel.VP9Profile2HDR,
      CodecProfileLevel.VP9Profile3HDR,
    ),
    "video/av01" to setOf(CodecProfileLevel.AV1ProfileMain10, CodecProfileLevel.AV1ProfileMain10HDR10),
  )

  private class Best(var width: Int, var height: Int, var tenBit: Boolean)

  fun capabilities(context: Context): Map<String, Any> {
    val best = linkedMapOf<String, Best>()
    for (info in MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos) {
      if (info.isEncoder) continue
      if (Build.VERSION.SDK_INT >= 29 && info.isAlias) continue
      for (mime in info.supportedTypes) {
        val type = mime.lowercase()
        val codec = CODEC_BY_MIME[type] ?: continue
        val caps = try {
          info.getCapabilitiesForType(mime)
        } catch (_: Exception) {
          continue
        }
        val video = caps.videoCapabilities ?: continue
        val width = video.supportedWidths.upper
        val height = video.supportedHeights.upper
        val tenBit = TEN_BIT_PROFILES[type]?.let { wanted -> caps.profileLevels.any { it.profile in wanted } } ?: false
        val row = best.getOrPut(codec) { Best(0, 0, false) }
        if (width.toLong() * height > row.width.toLong() * row.height) {
          row.width = width
          row.height = height
        }
        row.tenBit = row.tenBit || tenBit
      }
    }
    val hasDolbyVision = best.remove("dolby-vision") != null
    val hdr = mutableListOf<String>()
    try {
      val display = context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)
      display?.hdrCapabilities?.supportedHdrTypes?.forEach { type ->
        when (type) {
          Display.HdrCapabilities.HDR_TYPE_HDR10 -> hdr.add("hdr10")
          Display.HdrCapabilities.HDR_TYPE_HLG -> hdr.add("hlg")
          Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION -> if (hasDolbyVision) hdr.add("dolby_vision")
        }
      }
    } catch (_: Exception) {
      /* no HDR information: SDR only */
    }
    return mapOf(
      "decoders" to best.map { (codec, row) ->
        mapOf("codec" to codec, "width" to row.width, "height" to row.height, "tenBit" to row.tenBit)
      },
      "hdr" to hdr.distinct(),
    )
  }
}
