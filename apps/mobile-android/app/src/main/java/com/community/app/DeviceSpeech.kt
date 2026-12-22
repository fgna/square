package com.community.app

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONObject
import java.util.Locale

/**
 * What a page may ask of `SquareSpeech`. Free of Android types so the JVM unit
 * tests can cover it.
 */
internal object SpeechMessage {
    /** A task or a short story; longer texts are refused. */
    const val MAX_CHARS = 2000

    sealed interface Request
    data object Voice : Request
    data object Stop : Request
    data class Speak(val id: Long, val text: String) : Request

    /** Null for anything malformed, empty or too long. */
    fun parse(message: String?): Request? = try {
        val json = JSONObject(message ?: "")
        when (json.getString("type")) {
            "voice" -> Voice
            "stop" -> Stop
            "speak" -> {
                val text = json.getString("text").trim()
                if (text.isEmpty() || text.length > MAX_CHARS) null else Speak(json.getLong("id"), text)
            }
            else -> null
        }
    } catch (_: Exception) { null }

    fun voice(german: Boolean): String = JSONObject().put("type", "voice").put("german", german).toString()
    fun done(id: Long): String = JSONObject().put("type", "done").put("id", id).toString()
}

/**
 * Reads short German texts aloud with a voice installed on this device. Android's
 * WebView has no speech synthesis of its own. Voices that need the network are
 * never used, so no text leaves the device. All calls come from the main thread.
 */
internal class DeviceSpeech(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    private var engine: TextToSpeech? = null
    private var ready: Boolean? = null
    private val waiting = mutableListOf<(String) -> Unit>()
    private var reply: ((String) -> Unit)? = null

    fun handle(message: String?, answer: (String) -> Unit) {
        when (val request = SpeechMessage.parse(message)) {
            SpeechMessage.Voice -> askForVoice(answer)
            SpeechMessage.Stop -> stop()
            is SpeechMessage.Speak -> speak(request, answer)
            null -> Unit
        }
    }

    // The engine starts with the first page that asks for it, not with the app.
    private fun askForVoice(answer: (String) -> Unit) {
        ready?.let { return answer(SpeechMessage.voice(it)) }
        waiting += answer
        if (engine != null) return
        engine = TextToSpeech(context.applicationContext) { status ->
            // May run before the constructor returns.
            main.post { if (engine != null) finishStart(status == TextToSpeech.SUCCESS && chooseVoice()) }
        }
    }

    private fun finishStart(german: Boolean) {
        ready = german
        waiting.forEach { it(SpeechMessage.voice(german)) }
        waiting.clear()
    }

    private fun chooseVoice(): Boolean = try {
        val tts = engine
        val voice = tts?.voices.orEmpty()
            .filter {
                it.locale.language == Locale.GERMAN.language && !it.isNetworkConnectionRequired &&
                    TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty()
            }
            .maxByOrNull { it.quality }
        if (tts == null || voice == null || tts.setVoice(voice) != TextToSpeech.SUCCESS) false else {
            tts.setSpeechRate(0.9f)
            tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) = Unit
                override fun onDone(utteranceId: String?) = finished(utteranceId)
                override fun onStop(utteranceId: String?, interrupted: Boolean) = finished(utteranceId)
                override fun onError(utteranceId: String?, errorCode: Int) = finished(utteranceId)
                @Deprecated("Deprecated in Android")
                override fun onError(utteranceId: String?) = finished(utteranceId)
            })
            true
        }
    } catch (_: Exception) { false } // Some engines fail on their voice list.

    private fun finished(utteranceId: String?) {
        val id = utteranceId?.toLongOrNull() ?: return
        main.post { reply?.invoke(SpeechMessage.done(id)) }
    }

    private fun speak(request: SpeechMessage.Speak, answer: (String) -> Unit) {
        reply = answer
        val started = ready == true &&
            engine?.speak(request.text, TextToSpeech.QUEUE_FLUSH, null, request.id.toString()) == TextToSpeech.SUCCESS
        if (!started) answer(SpeechMessage.done(request.id))
    }

    fun stop() {
        if (ready == true) engine?.stop()
    }

    fun close() {
        reply = null
        waiting.clear()
        engine?.shutdown()
        engine = null
        ready = null
    }
}
