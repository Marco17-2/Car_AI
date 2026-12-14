import asyncio
import base64
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from agent import CarAgent
from brains.gemini_brain import GeminiBrain
from memory import MemoryManager
from prompts import CAR_NAME, USER_NAME
from state import StateManager, get_mood_info
from tts import synthesize_speech

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

agent: CarAgent | None = None
state_manager: StateManager | None = None
memory_manager: MemoryManager | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global agent, state_manager, memory_manager
    brain = GeminiBrain()
    state_manager = StateManager(brain)
    memory_manager = MemoryManager(brain)
    agent = CarAgent(brain, state_manager, memory_manager)
    print(f"[{CAR_NAME}] Server pronto su http://localhost:8000")
    yield
    # Consolidamento automatico della memoria allo spegnimento del server
    if agent and agent.session_transcript:
        print(f"[{CAR_NAME}] Salvataggio ricordi in corso...")
        await asyncio.to_thread(agent.end_session)
        print(f"[{CAR_NAME}] Memoria aggiornata.")


app = FastAPI(title=f"{CAR_NAME} Car AI", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


class ChatRequest(BaseModel):
    message: str
    telemetry: str | None = None


# Una sola conversazione alla volta: evita che due richieste simultanee mescolino la history.
_agent_lock = asyncio.Lock()


def _segment_weight(text: str) -> float:
    """Peso di un segmento nella durata dell'audio: caratteri + piccole pause di punteggiatura."""
    t = text.strip()
    pauses = sum(t.count(c) for c in ".!?…") * 8 + sum(t.count(c) for c in ",;:") * 3
    return float(max(1, len(t) + pauses))


def _build_timeline(res) -> list[dict]:
    """Quando (0.0-1.0 della durata audio) il frontend deve cambiare espressione degli occhi."""
    if not res.segments:
        return []
    weights = [_segment_weight(s.text) for s in res.segments]
    total = sum(weights) or 1.0
    timeline, acc = [], 0.0
    for seg, w in zip(res.segments, weights):
        timeline.append({"emotion": seg.emotion, "at": round(acc / total, 3)})
        acc += w
    return timeline


async def _speech_b64(res) -> str | None:
    try:
        audio_bytes = await synthesize_speech(res.reply, res.emotion)
        return base64.b64encode(audio_bytes).decode("ascii")
    except Exception as e:
        print(f"[TTS WARNING] Sintesi vocale fallita: {e}")
        return None


async def _build_payload(res) -> dict:
    assert state_manager is not None
    s = state_manager.state
    mood_label, idle_emotion = get_mood_info(s.mood)
    return {
        "reply": res.reply,
        "emotion": res.emotion,
        "segments": [{"emotion": seg.emotion, "text": seg.text.strip()} for seg in res.segments],
        "timeline": _build_timeline(res),
        "mood": s.mood,
        "mood_label": mood_label,
        "idle_emotion": idle_emotion,
        "audio_base64": await _speech_b64(res),
    }


@app.get("/")
async def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/state")
async def get_state():
    assert state_manager is not None
    s = state_manager.state
    label, idle_emotion = get_mood_info(s.mood)
    return {
        "car_name": CAR_NAME,
        "user_name": USER_NAME,
        "date": s.date,
        "mood": s.mood,
        "mood_label": label,
        "idle_emotion": idle_emotion,
        "daily_thought": s.daily_thought,
    }

@app.post("/api/greet")
async def greet():
    assert agent is not None and state_manager is not None
    async with _agent_lock:
        res = await asyncio.to_thread(agent.greet)
    return await _build_payload(res)


@app.post("/api/chat")
async def chat(req: ChatRequest):
    assert agent is not None and state_manager is not None
    text = req.message.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Messaggio vuoto")

    async with _agent_lock:
        res = await asyncio.to_thread(agent.chat, text, req.telemetry)
    return await _build_payload(res)


@app.post("/api/new-day")
async def new_day():
    assert state_manager is not None and agent is not None
    async with _agent_lock:
        await asyncio.to_thread(state_manager.force_new_day)
        agent.history.clear()
    s = state_manager.state
    label, idle_emotion = get_mood_info(s.mood)
    return {
        "date": s.date,
        "mood": s.mood,
        "mood_label": label,
        "idle_emotion": idle_emotion,
        "daily_thought": s.daily_thought,
    }


@app.post("/api/end-session")
async def end_session():
    assert agent is not None
    async with _agent_lock:
        update = await asyncio.to_thread(agent.end_session)
    if not update:
        return {"saved": False, "facts_added": [], "episode": ""}
    return {
        "saved": bool(update.facts_to_add or update.episode_summary.strip()),
        "facts_added": update.facts_to_add,
        "episode": update.episode_summary.strip(),
    }