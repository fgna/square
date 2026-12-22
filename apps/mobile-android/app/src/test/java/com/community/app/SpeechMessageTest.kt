package com.community.app

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechMessageTest {
    @Test
    fun readsTheThreeRequests() {
        assertEquals(SpeechMessage.Voice, SpeechMessage.parse("""{"type":"voice"}"""))
        assertEquals(SpeechMessage.Stop, SpeechMessage.parse("""{"type":"stop"}"""))
        assertEquals(
            SpeechMessage.Speak(7, "3 mal 4"),
            SpeechMessage.parse("""{"type":"speak","id":7,"text":" 3 mal 4 "}"""),
        )
    }

    @Test
    fun refusesMalformedEmptyOrLongRequests() {
        val long = "a".repeat(SpeechMessage.MAX_CHARS + 1)
        for (message in listOf(
            null, "", "playing", "{}", """{"type":"other"}""", """{"type":"speak","text":"ohne Nummer"}""",
            """{"type":"speak","id":1}""", """{"type":"speak","id":1,"text":"  "}""",
            """{"type":"speak","id":1,"text":"$long"}""",
        )) assertNull(message, SpeechMessage.parse(message))
    }

    @Test
    fun answersAreJson() {
        val voice = JSONObject(SpeechMessage.voice(true))
        assertEquals("voice", voice.getString("type"))
        assertTrue(voice.getBoolean("german"))
        assertEquals(12, JSONObject(SpeechMessage.done(12)).getLong("id"))
    }
}
