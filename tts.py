import os
import edge_tts

from schemas import Emotion

# Puoi provare anche "it-IT-ElsaNeural" nel .env come TTS_VOICE
DEFAULT_VOICE = os.getenv("TTS_VOICE", "it-IT-IsabellaNeural")

# Solo micro-variazioni di ritmo (niente pitch shift per evitare l'effetto metallico)
EMOTION_RATE: dict[Emotion, str] = {
    "EXCITED": "+5%",
    "HAPPY": "+2%",
    "GOOFY": "+3%",
    "SAD": "-6%",
    "WISE": "-4%",
    "CONFUSED": "-2%",
    "ANGRY": "+4%",
}


async def synthesize_speech(text: str, emotion: Emotion = "HAPPY") -> bytes:
    """Genera audio MP3 in memoria usando Microsoft Edge TTS."""
    rate = EMOTION_RATE.get(emotion, "+0%")
    communicate = edge_tts.Communicate(
        text=text,
        voice=DEFAULT_VOICE,
        rate=rate,
    )

    audio_buffer = bytearray()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio_buffer.extend(chunk["data"])

    return bytes(audio_buffer)