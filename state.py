import random
from datetime import date
from pathlib import Path
from pydantic import BaseModel

from brains.base import BaseBrain
from prompts import CAR_NAME, DAILY_THOUGHT_PROMPT
from schemas import Emotion
from prompts import CAR_NAME, DAILY_THOUGHT_PROMPT, USER_NAME

class DailyState(BaseModel):
    date: str
    mood: float
    daily_thought: str


def get_mood_info(mood: float) -> tuple[str, Emotion]:
    """Mappa il valore continuo dell'umore in (etichetta testuale, emozione occhi IDLE)."""
    if mood < -0.4:
        return "Malinconico / Giù", "SAD"
    if mood < 0.3:
        return "Rilassato / Sciocco", "GOOFY"
    if mood < 0.7:
        return "Vivace / Felice", "HAPPY"
    return "Euforico / Iperattivo", "EXCITED"


class StateManager:
    def __init__(self, brain: BaseBrain, state_file: str = "daily_state.json"):
        self.brain = brain
        self.state_path = Path(state_file)
        self.state = self._load_or_create_today()

    def _roll_starting_mood(self) -> float:
        """Estrae un umore di partenza pesato (più spesso allegro, a volte giù)."""
        bucket = random.choices(
            population=["sad", "goofy", "happy", "excited"],
            weights=[0.20, 0.25, 0.40, 0.15],
            k=1,
        )[0]
        ranges = {
            "sad": (-0.80, -0.45),
            "goofy": (-0.20, 0.25),
            "happy": (0.35, 0.65),
            "excited": (0.75, 0.90),
        }
        low, high = ranges[bucket]
        return round(random.uniform(low, high), 2)

    def _create_new_day(self) -> DailyState:
        starting_mood = self._roll_starting_mood()
        mood_label, _ = get_mood_info(starting_mood)

        prompt = DAILY_THOUGHT_PROMPT.format(
            car_name=CAR_NAME,
            user_name=USER_NAME,
            starting_mood_label=mood_label,
        )
        try:
            thought = self.brain.generate_plain_text(prompt)
        except Exception:
            thought = "Oggi ho la sensazione che succederà qualcosa di assurdo."

        state = DailyState(
            date=date.today().isoformat(),
            mood=starting_mood,
            daily_thought=thought,
        )
        self._save(state)
        return state

    def _load_or_create_today(self) -> DailyState:
        today = date.today().isoformat()
        if self.state_path.exists():
            try:
                saved = DailyState.model_validate_json(
                    self.state_path.read_text(encoding="utf-8")
                )
                if saved.date == today:
                    return saved
            except Exception:
                pass
        return self._create_new_day()

    def _save(self, state: DailyState) -> None:
        self.state_path.write_text(
            state.model_dump_json(indent=2),
            encoding="utf-8",
        )

    def update_mood(self, delta: float) -> float:
        """Applica mood_delta con smorzamento vicino agli estremi e clamping in [-1.0, +1.0]."""
        # Rende più difficile inchiodarsi a +1.00 o -1.00 durante chiacchiere normali
        if self.state.mood > 0.65 and delta > 0:
            delta *= 0.5
        elif self.state.mood < -0.65 and delta < 0:
            delta *= 0.5

        self.state.mood = round(max(-1.0, min(1.0, self.state.mood + delta)), 2)
        self._save(self.state)
        return self.state.mood

    def force_new_day(self) -> DailyState:
        """Utile per testare giornate diverse senza aspettare domani."""
        self.state = self._create_new_day()
        return self.state