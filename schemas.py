from typing import Literal
from pydantic import BaseModel, Field

# Emozioni che l'LLM può scegliere. Gli stati THINKING / LISTENING / SLEEPING sono solo di sistema
# (li gestisce il frontend) e non vanno nello schema per non confondere il modello.
Emotion = Literal["HAPPY", "EXCITED", "GOOFY", "SAD", "WISE", "CONFUSED", "ANGRY"]


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ReplySegment(BaseModel):
    emotion: Emotion = Field(
        description=(
            "Espressione degli occhi per QUESTA specifica frase/battuta, scelta in base al senso "
            "di ciò che stai dicendo in questo istante (anche diversa dal tuo umore di fondo): "
            "HAPPY (allegra/affettuosa), EXCITED (carica/orgogliosa), GOOFY (ironica/furba/presa in giro), "
            "SAD (malinconica/dispiaciuta), WISE (seria/empatica/concentrata), CONFUSED (perplessa/incredula), "
            "ANGRY (offesa sul serio o indignata: arrabbiatura teatrale e breve, da usare di rado)."
        )
    )
    text: str = Field(
        description="1 o 2 frasi brevi di dialogo parlato naturale in italiano, senza emoji né asterischi."
    )


class CarResponse(BaseModel):
    mood_delta: float = Field(
        ge=-0.8,
        le=0.8,
        description="Variazione dell'umore interno dopo questo scambio (-0.8 crollo netto, 0.0 neutro, +0.8 impennata netta)."
    )
    segments: list[ReplySegment] = Field(
        min_length=1,
        max_length=3,
        description=(
            "La risposta divisa in 1-3 blocchi consecutivi. Usa 1 blocco se il tono resta uguale; "
            "usa 2 o 3 blocchi quando cambia sfumatura dentro la stessa risposta "
            "(es. prima CONFUSED poi GOOFY, oppure prima SAD poi HAPPY)."
        ),
    )

    @property
    def reply(self) -> str:
        return " ".join(s.text.strip() for s in self.segments if s.text.strip())

    @property
    def emotion(self) -> Emotion:
        return self.segments[0].emotion if self.segments else "HAPPY"


class MemoryEpisode(BaseModel):
    date: str
    summary: str


class LongTermMemory(BaseModel):
    facts: list[str] = Field(default_factory=list)
    episodes: list[MemoryEpisode] = Field(default_factory=list)


class MemoryUpdate(BaseModel):
    facts_to_add: list[str] = Field(
        default_factory=list,
        description=(
            "Nuovi fatti utili e durevoli emersi nella chat (amici, eventi importanti, gusti nuovi, progetti) "
            "che NON sono già presenti nei fatti esistenti. Lista vuota se non c'è nulla di nuovo."
        ),
    )
    facts_to_remove: list[str] = Field(
        default_factory=list,
        description=(
            "Testo esatto di eventuali vecchi fatti esistenti che ora sono superati, errati o smentiti. "
            "Lista vuota se nessun vecchio fatto va rimosso."
        ),
    )
    episode_summary: str = Field(
        default="",
        description=(
            "Riassunto in 1 sola frase breve di cosa è successo in questa conversazione se è emerso qualcosa di rilevante "
            "(es. un esame, una serata, un litigio, una novità). Stringa vuota '' se erano solo chiacchiere banali."
        ),
    )