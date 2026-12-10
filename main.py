from dotenv import load_dotenv

from agent import CarAgent
from brains.gemini_brain import GeminiBrain
from memory import MemoryManager
from prompts import CAR_NAME, USER_NAME
from state import StateManager, get_mood_info


def print_status(state_manager: StateManager) -> None:
    s = state_manager.state
    label, idle_emotion = get_mood_info(s.mood)
    print(f"\n--- STATO DI {CAR_NAME.upper()} ({s.date}) ---")
    print(f"Umore: {s.mood:+.2f} ({label}) | Occhi a riposo: [{idle_emotion}]")
    print(f'Nota mentale di oggi: "{s.daily_thought}"')
    print("-" * 45)


def print_memory(memory_manager: MemoryManager) -> None:
    mem = memory_manager.memory
    print(f"\n--- MEMORIA A LUNGO TERMINE DI {CAR_NAME.upper()} ---")
    if not mem.facts and not mem.episodes:
        print("Ancora nessun ricordo salvato.")
    else:
        if mem.facts:
            print("Fatti ricordati:")
            for fact in mem.facts:
                print(f"  - {fact}")
        if mem.episodes:
            print("Episodi recenti:")
            for ep in mem.episodes:
                print(f"  - [{ep.date}] {ep.summary}")
    print("-" * 45)


def save_and_exit(agent: CarAgent) -> None:
    print(f"{CAR_NAME}: A dopo! Ricordati di chiudermi le portiere.")
    print(f"[MEMORIA] {CAR_NAME} sta consolidando i ricordi della chiacchierata...")
    update = agent.end_session()
    if update and (update.facts_to_add or update.episode_summary.strip()):
        if update.facts_to_add:
            print("[MEMORIA] Nuovi fatti salvati:")
            for fact in update.facts_to_add:
                print(f"  + {fact}")
        if update.episode_summary.strip():
            print(f"[MEMORIA] Episodio salvato: {update.episode_summary.strip()}")
    else:
        print("[MEMORIA] Nessuna novità rilevante da aggiungere.")


def main() -> None:
    load_dotenv()

    brain = GeminiBrain()
    state_manager = StateManager(brain)
    memory_manager = MemoryManager(brain)
    agent = CarAgent(brain, state_manager, memory_manager)

    print_status(state_manager)
    print("Comandi: '/stato', '/memoria', '/nuovogiorno', 'esci' (o '/esci')\n")

    while True:
        try:
            user_input = input(f"{USER_NAME}: ").strip()
        except (KeyboardInterrupt, EOFError):
            print()
            save_and_exit(agent)
            break

        if not user_input:
            continue

        cmd = user_input.lower()
        if cmd in {"esci", "/esci", "quit", "exit"}:
            save_and_exit(agent)
            break
        if cmd == "/stato":
            print_status(state_manager)
            continue
        if cmd == "/memoria":
            print_memory(memory_manager)
            continue
        if cmd == "/nuovogiorno":
            state_manager.force_new_day()
            print_status(state_manager)
            continue

        prev_mood = state_manager.state.mood
        try:
            res = agent.chat(user_input)
        except Exception as e:
            print(f"[ERRORE API] {e}\n")
            continue

        new_mood = state_manager.state.mood
        new_label, _ = get_mood_info(new_mood)
        print(f"\n[OCCHI: {res.emotion}] [UMORE: {prev_mood:+.2f} -> {new_mood:+.2f} ({new_label})]")
        print(f"{CAR_NAME}: {res.reply}\n")


if __name__ == "__main__":
    main()