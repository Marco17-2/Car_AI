import os
import random
import time
from google import genai
from google.genai import types

from brains.base import BaseBrain
from schemas import CarResponse, MemoryUpdate, Message, ReplySegment

RETRYABLE_MARKERS = ("503", "429", "UNAVAILABLE", "RESOURCE_EXHAUSTED", "overloaded")

FALLBACK_REPLIES = [
    "Aspetta un secondo, mi è andato in pappa il segnale e non ho sentito niente. Me lo ripeti?",
    "Ehi, ho perso il filo per un attimo, la linea oggi fa i capricci. Che stavi dicendo?",
    "Scusa, mi si è impallata la testa per un secondo con la connessione. Riproviamo!",
]


class GeminiBrain(BaseBrain):
    def __init__(
        self,
        model: str | None = None,
        fallback_model: str | None = None,
        temperature: float = 0.75,
        max_retries: int = 2,
    ):
        self.client = genai.Client()  # Legge GEMINI_API_KEY dall'ambiente
        self.model = model or os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
        self.fallback_model = fallback_model or os.getenv("GEMINI_FALLBACK_MODEL")
        self.temperature = temperature
        self.max_retries = max_retries

    def _is_retryable(self, err: Exception) -> bool:
        msg = str(err)
        return any(marker in msg for marker in RETRYABLE_MARKERS)

    def _call_with_retry(self, fn):
        models_to_try = [self.model]
        if self.fallback_model and self.fallback_model != self.model:
            models_to_try.append(self.fallback_model)

        last_error: Exception | None = None
        for model_name in models_to_try:
            for attempt in range(self.max_retries + 1):
                try:
                    return fn(model_name)
                except Exception as e:
                    last_error = e
                    if self._is_retryable(e) and attempt < self.max_retries:
                        time.sleep(1.5 * (attempt + 1))
                        continue
                    break

        raise last_error  # type: ignore[misc]

    def generate(
        self,
        system_prompt: str,
        history: list[Message],
        user_input: str,
    ) -> CarResponse:
        contents = [
            types.Content(
                role="model" if msg.role == "assistant" else "user",
                parts=[types.Part.from_text(text=msg.content)],
            )
            for msg in history
        ]
        contents.append(
            types.Content(role="user", parts=[types.Part.from_text(text=user_input)])
        )

        config = types.GenerateContentConfig(
            system_instruction=system_prompt,
            temperature=self.temperature,
            response_mime_type="application/json",
            response_schema=CarResponse,
        )

        try:
            response = self._call_with_retry(
                lambda m: self.client.models.generate_content(
                    model=m,
                    contents=contents,
                    config=config,
                )
            )
        except Exception as err:
            print(f"[Giallina][ERRORE Gemini] {type(err).__name__}: {err}")
            return CarResponse(
                mood_delta=0.0,
                segments=[
                    ReplySegment(
                        emotion="CONFUSED",
                        text=random.choice(FALLBACK_REPLIES),
                    )
                ],
            )

        if response.parsed is not None:
            return response.parsed
        return CarResponse.model_validate_json(response.text)

    def generate_plain_text(self, prompt: str) -> str:
        config = types.GenerateContentConfig(temperature=0.85)
        response = self._call_with_retry(
            lambda m: self.client.models.generate_content(
                model=m,
                contents=prompt,
                config=config,
            )
        )
        return (response.text or "").strip().strip('"')

    def extract_memory(self, prompt: str) -> MemoryUpdate:
        config = types.GenerateContentConfig(
            temperature=0.2,
            response_mime_type="application/json",
            response_schema=MemoryUpdate,
        )
        try:
            response = self._call_with_retry(
                lambda m: self.client.models.generate_content(
                    model=m,
                    contents=prompt,
                    config=config,
                )
            )
        except Exception:
            # Se offline o API giù in chiusura, evita crash e chiude pulito
            return MemoryUpdate()

        if response.parsed is not None:
            return response.parsed
        return MemoryUpdate.model_validate_json(response.text)