import json
from datetime import datetime
from pathlib import Path

from brains.base import BaseBrain
from memory import MemoryManager
from prompts import build_system_prompt
from schemas import CarResponse, MemoryUpdate, Message
from state import StateManager, get_mood_info

ITALIAN_DAYS = [
    "Lunedì",
    "Martedì",
    "Mercoledì",
    "Giovedì",
    "Venerdì",
    "Sabato",
    "Domenica",
]


def _get_current_datetime_str() -> str:
    now = datetime.now()
    day_name = ITALIAN_DAYS[now.weekday()]
    hour = now.hour
    if 6 <= hour < 12:
        period = "mattina"
    elif 12 <= hour < 18:
        period = "pomeriggio"
    elif 18 <= hour < 23:
        period = "sera"
    else:
        period = "notte"
    return f"{day_name} {now.strftime('%d/%m/%Y')}, ore {now.strftime('%H:%M')} ({period})"


class CarAgent:
    def __init__(
        self,
        brain: BaseBrain,
        state_manager: StateManager,
        memory_manager: MemoryManager,
        max_history_turns: int = 8,
        dataset_file: str = "dataset.jsonl",
    ):
        self.brain = brain
        self.state_manager = state_manager
        self.memory_manager = memory_manager
        self.max_history_turns = max_history_turns
        self.dataset_path = Path(dataset_file)
        self.history: list[Message] = []
        self.session_transcript: list[Message] = []

    def _log_interaction(
        self, system_prompt: str, user_input: str, response: CarResponse
    ) -> None:
        """Salva lo scambio in formato JSONL per eventuale fine-tuning futuro."""
        record = {
            "timestamp": datetime.now().isoformat(timespec="seconds"),
            "system": system_prompt,
            "user": user_input,
            "assistant": response.model_dump(),
        }
        with self.dataset_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")

    def chat(self, user_input: str, telemetry: str | None = None) -> CarResponse:
        state = self.state_manager.state
        mood_label, _ = get_mood_info(state.mood)

        system_prompt = build_system_prompt(
            mood_value=state.mood,
            mood_label=mood_label,
            daily_thought=state.daily_thought,
            current_datetime=_get_current_datetime_str(),
            memory_block=self.memory_manager.format_for_prompt(),
        )

        effective_input = (
            f"[TELEMETRIA ATTUALE: {telemetry}]\n{user_input}"
            if telemetry
            else user_input
        )

        response = self.brain.generate(
            system_prompt=system_prompt,
            history=self.history,
            user_input=effective_input,
        )

        user_msg = Message(role="user", content=user_input)
        assistant_msg = Message(role="assistant", content=response.model_dump_json())

        # History compatta per latenza bassa; session_transcript completa per la memoria
        self.history.extend([user_msg, assistant_msg])
        self.session_transcript.extend([user_msg, assistant_msg])

        max_msgs = self.max_history_turns * 2
        if len(self.history) > max_msgs:
            self.history = self.history[-max_msgs:]

        self.state_manager.update_mood(response.mood_delta)
        self._log_interaction(system_prompt, user_input, response)

        return response

    def greet(self) -> CarResponse:
        """Genera un saluto iniziale spontaneo coerente con umore e nota mentale di oggi."""
        state = self.state_manager.state
        mood_label, _ = get_mood_info(state.mood)

        system_prompt = build_system_prompt(
            mood_value=state.mood,
            mood_label=mood_label,
            daily_thought=state.daily_thought,
            current_datetime=_get_current_datetime_str(),
            memory_block=self.memory_manager.format_for_prompt(),
        )

        cue = (
            "[EVENTO DI SISTEMA: Marco ha appena acceso lo schermo. "
            "Fagli un saluto breve e naturale di 1-2 frasi coerente col tuo umore attuale "
            "e che lasci intuire con parole tue il tuo stato mentale di oggi, senza recitarlo alla lettera.]"
        )

        response = self.brain.generate(
            system_prompt=system_prompt,
            history=[],
            user_input=cue,
        )

        # Mantiene l'alternanza user/assistant in history così ricorda come ha aperto la chat
        self.history.extend([
            Message(role="user", content="Ehi Giallina, eccomi!"),
            Message(role="assistant", content=response.model_dump_json()),
        ])
        return response

    def end_session(self) -> MemoryUpdate | None:
        """Consolida i ricordi della sessione conclusa in memory.json."""
        update = self.memory_manager.consolidate(self.session_transcript)
        self.session_transcript.clear()
        return update