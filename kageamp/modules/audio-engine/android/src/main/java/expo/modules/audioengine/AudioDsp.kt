package expo.modules.audioengine

import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** Equalizer settings shared by the processor (audio thread) and the module (UI). */
internal object EqSettings {
  /** The design's six bands. */
  val FREQUENCIES = floatArrayOf(60f, 150f, 400f, 1000f, 2400f, 15000f)
  const val MAX_DB = 12f

  @Volatile var enabled = false
  @Volatile var gains = FloatArray(6)
  /** Bumped on every change so the processor recomputes its filters. */
  @Volatile var version = 0

  fun set(on: Boolean, newGains: FloatArray) {
    enabled = on
    gains = FloatArray(6) { i -> newGains.getOrElse(i) { 0f }.coerceIn(-MAX_DB, MAX_DB) }
    version += 1
  }
}

/** RBJ cookbook biquad, transposed direct form II, one state pair per channel. */
private class Biquad(channels: Int) {
  var b0 = 1.0; var b1 = 0.0; var b2 = 0.0; var a1 = 0.0; var a2 = 0.0
  private val z1 = DoubleArray(channels)
  private val z2 = DoubleArray(channels)

  fun process(x: Double, ch: Int): Double {
    val y = b0 * x + z1[ch]
    z1[ch] = b1 * x - a1 * y + z2[ch]
    z2[ch] = b2 * x - a2 * y
    return y
  }

  fun reset() {
    z1.fill(0.0)
    z2.fill(0.0)
  }

  fun set(kind: Int, freq: Double, gainDb: Double, q: Double, sampleRate: Double) {
    val a = 10.0.pow(gainDb / 40)
    val w0 = 2 * PI * freq / sampleRate
    val cosw = cos(w0)
    val alpha = sin(w0) / (2 * q)
    val n0: Double; val n1: Double; val n2: Double; val d0: Double; val d1: Double; val d2: Double
    when (kind) {
      LOW_SHELF -> {
        val s = 2 * sqrt(a) * alpha
        n0 = a * ((a + 1) - (a - 1) * cosw + s); n1 = 2 * a * ((a - 1) - (a + 1) * cosw); n2 = a * ((a + 1) - (a - 1) * cosw - s)
        d0 = (a + 1) + (a - 1) * cosw + s; d1 = -2 * ((a - 1) + (a + 1) * cosw); d2 = (a + 1) + (a - 1) * cosw - s
      }
      HIGH_SHELF -> {
        val s = 2 * sqrt(a) * alpha
        n0 = a * ((a + 1) + (a - 1) * cosw + s); n1 = -2 * a * ((a - 1) + (a + 1) * cosw); n2 = a * ((a + 1) + (a - 1) * cosw - s)
        d0 = (a + 1) - (a - 1) * cosw + s; d1 = 2 * ((a - 1) - (a + 1) * cosw); d2 = (a + 1) - (a - 1) * cosw - s
      }
      else -> {
        n0 = 1 + alpha * a; n1 = -2 * cosw; n2 = 1 - alpha * a
        d0 = 1 + alpha / a; d1 = -2 * cosw; d2 = 1 - alpha / a
      }
    }
    b0 = n0 / d0; b1 = n1 / d0; b2 = n2 / d0; a1 = d1 / d0; a2 = d2 / d0
  }

  companion object {
    const val PEAK = 0
    const val LOW_SHELF = 1
    const val HIGH_SHELF = 2
  }
}

/**
 * Six-band equalizer as an ExoPlayer audio processor (16-bit PCM; other encodings pass through
 * untouched). The same on every phone, unlike android.media.audiofx.Equalizer's device bands.
 */
@OptIn(UnstableApi::class)
internal class EqProcessor : BaseAudioProcessor() {
  private var filters: Array<Biquad> = emptyArray()
  private var builtVersion = -1
  private var sampleRate = 44100
  private var channels = 2
  private var preamp = 1.0

  override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
    if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) return AudioProcessor.AudioFormat.NOT_SET
    sampleRate = inputAudioFormat.sampleRate
    channels = inputAudioFormat.channelCount
    builtVersion = -1
    return inputAudioFormat
  }

  override fun queueInput(inputBuffer: ByteBuffer) {
    val size = inputBuffer.remaining()
    if (size == 0) return
    val out = replaceOutputBuffer(size)
    if (!EqSettings.enabled) {
      out.put(inputBuffer)
      out.flip()
      return
    }
    if (builtVersion != EqSettings.version) rebuild()
    val input = inputBuffer.order(ByteOrder.nativeOrder())
    var ch = 0
    while (input.remaining() >= 2) {
      var x = input.short / 32768.0 * preamp
      for (f in filters) x = f.process(x, ch)
      out.putShort((x.coerceIn(-1.0, 0.99997) * 32768.0).toInt().toShort())
      ch = (ch + 1) % channels
    }
    out.flip()
  }

  override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
    filters.forEach { it.reset() }
  }

  override fun onReset() {
    filters = emptyArray()
    builtVersion = -1
  }

  private fun rebuild() {
    val gains = EqSettings.gains
    val nyquist = sampleRate / 2.0
    if (filters.size != EqSettings.FREQUENCIES.size) filters = Array(EqSettings.FREQUENCIES.size) { Biquad(channels) }
    EqSettings.FREQUENCIES.forEachIndexed { i, f ->
      val freq = min(f.toDouble(), nyquist * 0.9)
      val kind = when (i) {
        0 -> Biquad.LOW_SHELF
        EqSettings.FREQUENCIES.lastIndex -> Biquad.HIGH_SHELF
        else -> Biquad.PEAK
      }
      filters[i].set(kind, freq, gains[i].toDouble(), if (kind == Biquad.PEAK) 1.0 else 0.707, sampleRate.toDouble())
    }
    // Headroom: boosting would clip, so lower everything by most of the largest boost.
    val maxBoost = gains.maxOrNull()?.coerceAtLeast(0f) ?: 0f
    preamp = 10.0.pow(-(maxBoost * 0.8) / 20)
    builtVersion = EqSettings.version
  }
}

/**
 * Taps the audio for the Now Playing visualizer: 30 log-spaced bands from a 1024-point FFT, one
 * frame per 1/30 s of audio. Passes audio through unchanged and does no work unless [enabled].
 *
 * ExoPlayer processes audio in bursts, ahead of what you hear. Frames therefore go into a queue
 * that a main-thread ticker drains at a steady 30/s: the queue's backlog equals how far
 * processing runs ahead, which keeps the bars in step with the sound without guessing a latency.
 */
@OptIn(UnstableApi::class)
internal class SpectrumTap : BaseAudioProcessor() {
  private var sampleRate = 44100
  private var channels = 2
  private val window = DoubleArray(FFT_SIZE) { i -> 0.5 - 0.5 * cos(2 * PI * i / (FFT_SIZE - 1)) }
  private val ring = DoubleArray(FFT_SIZE)
  private var ringPos = 0
  private var sinceLast = 0
  private val re = DoubleArray(FFT_SIZE)
  private val im = DoubleArray(FFT_SIZE)

  override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
    if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) return AudioProcessor.AudioFormat.NOT_SET
    sampleRate = inputAudioFormat.sampleRate
    channels = inputAudioFormat.channelCount
    return inputAudioFormat
  }

  override fun queueInput(inputBuffer: ByteBuffer) {
    val size = inputBuffer.remaining()
    if (size == 0) return
    val start = inputBuffer.position()
    if (enabled && listener != null) {
      val input = inputBuffer.duplicate().order(ByteOrder.nativeOrder())
      val hop = sampleRate / FPS
      while (input.remaining() >= 2 * channels) {
        var sum = 0.0
        for (c in 0 until channels) sum += input.short
        ring[ringPos] = sum / channels / 32768.0
        ringPos = (ringPos + 1) % FFT_SIZE
        sinceLast += 1
        if (sinceLast >= hop) {
          sinceLast = 0
          analyse()
        }
      }
    }
    inputBuffer.position(start)
    val out = replaceOutputBuffer(size)
    out.put(inputBuffer)
    out.flip()
  }

  private fun analyse() {
    for (i in 0 until FFT_SIZE) {
      re[i] = ring[(ringPos + i) % FFT_SIZE] * window[i]
      im[i] = 0.0
    }
    fft(re, im)
    val nyquist = sampleRate / 2.0
    val bands = DoubleArray(BANDS)
    for (b in 0 until BANDS) {
      // 40 Hz .. 16 kHz, log spaced.
      val lo = 40.0 * (16000.0 / 40.0).pow(b.toDouble() / BANDS)
      val hi = 40.0 * (16000.0 / 40.0).pow((b + 1).toDouble() / BANDS)
      val i0 = max(1, (lo / nyquist * (FFT_SIZE / 2)).toInt())
      val i1 = max(i0 + 1, min(FFT_SIZE / 2, (hi / nyquist * (FFT_SIZE / 2)).toInt()))
      var peak = 0.0
      for (i in i0 until i1) peak = max(peak, sqrt(re[i] * re[i] + im[i] * im[i]))
      val db = 20 * log10(peak / (FFT_SIZE / 4.0) + 1e-9)
      bands[b] = ((db + 60) / 50).coerceIn(0.0, 1.0)
    }
    frames.offer(bands)
    while (frames.size > MAX_BACKLOG) frames.poll()
  }

  override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
    // Seek / new stream: what was queued no longer matches what will play.
    frames.clear()
  }

  companion object {
    private const val FFT_SIZE = 1024
    const val BANDS = 30
    private const val FPS = 30
    private const val TICK_MS = 1000L / FPS
    /** About 1.5 s; more means the audio pipeline restarted and old frames are stale. */
    private const val MAX_BACKLOG = 45
    /** Bars fall back by this factor per tick (they jump straight up). */
    private const val FALL = 0.82
    private val handler = Handler(Looper.getMainLooper())
    private val frames = java.util.concurrent.ConcurrentLinkedQueue<DoubleArray>()
    private val shown = DoubleArray(BANDS)
    private var nextTick = 0L

    /** Only analyse while the visualizer is showing. */
    @Volatile var enabled = false
      set(value) {
        field = value
        handler.removeCallbacks(ticker)
        frames.clear()
        shown.fill(0.0)
        if (value) {
          nextTick = android.os.SystemClock.uptimeMillis()
          handler.post(ticker)
        }
      }
    @Volatile var listener: ((List<Double>) -> Unit)? = null

    /** Emits one frame per 1/30 s (catching up gently when the backlog grows). */
    private val ticker: Runnable = object : Runnable {
      override fun run() {
        if (!enabled) return
        var frame = frames.poll()
        if (frames.size > 20) frame = frames.poll() ?: frame
        for (b in 0 until BANDS) {
          val target = frame?.get(b) ?: 0.0
          shown[b] = if (target >= shown[b]) target else max(target, shown[b] * FALL)
        }
        listener?.invoke(shown.toList())
        nextTick += TICK_MS
        val now = android.os.SystemClock.uptimeMillis()
        if (nextTick < now - TICK_MS) nextTick = now
        handler.postAtTime(this, nextTick)
      }
    }

    /** In-place iterative radix-2 FFT. */
    private fun fft(re: DoubleArray, im: DoubleArray) {
      val n = re.size
      var j = 0
      for (i in 1 until n) {
        var bit = n shr 1
        while (j and bit != 0) {
          j = j xor bit
          bit = bit shr 1
        }
        j = j xor bit
        if (i < j) {
          var t = re[i]; re[i] = re[j]; re[j] = t
          t = im[i]; im[i] = im[j]; im[j] = t
        }
      }
      var len = 2
      while (len <= n) {
        val ang = -2 * PI / len
        val wr = cos(ang)
        val wi = sin(ang)
        var i = 0
        while (i < n) {
          var cr = 1.0
          var ci = 0.0
          for (k in 0 until len / 2) {
            val ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
            val ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
            re[i + k + len / 2] = re[i + k] - ar
            im[i + k + len / 2] = im[i + k] - ai
            re[i + k] += ar
            im[i + k] += ai
            val ncr = cr * wr - ci * wi
            ci = cr * wi + ci * wr
            cr = ncr
          }
          i += len
        }
        len = len shl 1
      }
    }
  }
}
