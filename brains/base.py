from abc import ABC, abstractmethod
from schemas import CarResponse, MemoryUpdate, Message


class BaseBrain(ABC):
    """Interfaccia astratta per qualsiasi motore AI (Gemini, Ollama, vLLM, ecc.)."""

    @abstractmethod
    def generate(
        self,
        system_prompt: str,
        history: list[Message],
        user_input: str,
    ) -> CarResponse:
        """Genera una risposta strutturata (emozione, delta umore, testo)."""
        ...

    @abstractmethod
    def generate_plain_text(self, prompt: str) -> str:
        """Genera testo semplice (es. nota mentale del giorno)."""
        ...

    @abstractmethod
    def extract_memory(self, prompt: str) -> MemoryUpdate:
        """Analizza una conversazione conclusa ed estrae ricordi da salvare."""
        ...