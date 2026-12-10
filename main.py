import os
from dotenv import load_dotenv
from google import genai

load_dotenv()  # Carica GEMINI_API_KEY dal file .env

client = genai.Client()  # Legge automaticamente os.environ["GEMINI_API_KEY"]
model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

response = client.models.generate_content(
    model=model,
    contents="Rispondi con una sola frase breve per confermare che sei sveglio."
)
print("Risposta Gemini:", response.text)