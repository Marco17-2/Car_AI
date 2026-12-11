import json
from datetime import date
from pathlib import Path

from brains.base import BaseBrain
from prompts import CAR_NAME, MEMORY_EXTRACTION_PROMPT, USER_NAME
from schemas import LongTermMemory, MemoryEpisode, MemoryUpdate, Message


class MemoryManager:
    def __init__(
        self,
        brain: BaseBrain,
        memory_file: str = "memory.json",
        max_facts: int = 40,
        max_episodes: int = 15,
    ):
        self.brain = brain
        self.memory_path = Path(memory_file)
        self.max_facts = max_facts
        self.max_episodes = max_episodes
        self.memory = self._load()

    def _load(self) -> LongTermMemory:
        if self.memory_path.exists():
            try:
                return LongTermMemory.model_validate_json(
                    self.memory_path.read_text(encoding="utf-8")
                )
            except Exception:
                pass
        return LongTermMemory()

    def _save(self) -> None:
        self.memory_path.write_text(
            self.memory.model_dump_json(indent=2),
            encoding="utf-8",
        )

    def format_for_prompt(self) -> str:
        """Restituisce fatti ed episodi recenti in forma compatta per il system prompt."""
        if not self.memory.facts and not self.memory.episodes:
            return "Nessun ricordo precedente ancora salvato."

        sections = []
        if self.memory.facts:
            facts_str = "\n".join(f"- {fact}" for fact in self.memory.facts)
            sections.append(f"Cose che sai da chat precedenti:\n{facts_str}")

        if self.memory.episodes:
            episodes_str = "\n".join(
                f"- [{ep.date}] {ep.summary}" for ep in self.memory.episodes[-8:]
            )
            sections.append(f"Ultime chiacchierate rilevanti:\n{episodes_str}")

        return "\n\n".join(sections)

    def _format_transcript(self, messages: list[Message]) -> str:
        """Converte la cronologia in dialogo leggibile, estraendo il testo dal JSON."""
        lines = []
        for msg in messages:
            if msg.role == "user":
                lines.append(f"{USER_NAME}: {msg.content}")
            else:
                text = msg.content
                try:
                    data = json.loads(msg.content)
                    if isinstance(data, dict):
                        if "segments" in data and isinstance(data["segments"], list):
                            text = " ".join(
                                s.get("text", "").strip()
                                for s in data["segments"]
                                if isinstance(s, dict) and s.get("text")
                            )
                        elif "reply" in data:
                            text = data["reply"]
                except Exception:
                    pass
                lines.append(f"{CAR_NAME}: {text}")
        return "\n".join(lines)

    def consolidate(self, session_messages: list[Message]) -> MemoryUpdate | None:
        """Analizza la sessione conclusa e aggiorna memory.json in automatico."""
        if len(session_messages) < 2:
            return None

        existing_facts = (
            "\n".join(f"- {f}" for f in self.memory.facts)
            if self.memory.facts
            else "(nessuno)"
        )
        transcript = self._format_transcript(session_messages)

        prompt = MEMORY_EXTRACTION_PROMPT.format(
            car_name=CAR_NAME,
            user_name=USER_NAME,
            today=date.today().isoformat(),
            existing_facts=existing_facts,
            transcript=transcript,
        )

        update = self.brain.extract_memory(prompt)
        changed = False

        # 1. Rimuovi eventuali fatti superati
        if update.facts_to_remove:
            to_remove = {f.strip().lower() for f in update.facts_to_remove}
            before = len(self.memory.facts)
            self.memory.facts = [
                f for f in self.memory.facts if f.strip().lower() not in to_remove
            ]
            if len(self.memory.facts) != before:
                changed = True

        # 2. Aggiungi nuovi fatti evitando duplicati
        existing_lower = {f.strip().lower() for f in self.memory.facts}
        for raw_fact in update.facts_to_add:
            fact = raw_fact.strip()
            if fact and fact.lower() not in existing_lower:
                self.memory.facts.append(fact)
                existing_lower.add(fact.lower())
                changed = True

        if len(self.memory.facts) > self.max_facts:
            self.memory.facts = self.memory.facts[-self.max_facts:]

        # 3. Aggiungi riassunto dell'episodio se significativo
        summary = update.episode_summary.strip()
        if summary:
            self.memory.episodes.append(
                MemoryEpisode(date=date.today().isoformat(), summary=summary)
            )
            if len(self.memory.episodes) > self.max_episodes:
                self.memory.episodes = self.memory.episodes[-self.max_episodes:]
            changed = True

        if changed:
            self._save()

        return update