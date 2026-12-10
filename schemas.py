from typing import Literal
from pydantic import BaseModel, Field

Emotion = Literal["HAPPY", "EXCITED", "GOOFY", "SAD", "WISE", "CONFUSED"]


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class CarResponse(BaseModel):
    emotion: Emotion = Field(
        description=(
            "Espressione facciale da mostrare sugli occhi: "
            "HAPPY (allegra), EXCITED (carica/orgogliosa/euforica), GOOFY (sciocca/ironica), "
            "SAD (malinconica/dispiaciuta), WISE (seria, lucida ed empatica), CONFUSED (perplessa)."
        )
    )
    mood_delta: float = Field(
        ge=-0.20,
        le=0.20,
        description=(
            "Variazione dell'umore interno: usa 0.0 per chiacchiere normali; "
            "usa valori positivi solo se c'è vero entusiasmo/sollievo, "
            "negativi se l'utente è giù/triste o la situazione è pesante."
        ),
    )
    reply: str = Field(
        description=(
            "Risposta parlata colloquiale e naturale in italiano (indicativamente 2-4 frasi), "
            "come una chiacchierata vera tra amici, senza emoji né asterischi."
        )
    )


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