import os
import json
import uuid
import subprocess
from pathlib import Path
from flask import Flask, request, jsonify
from flask_cors import CORS
import fitz  # PyMuPDF
import whisper
import requests

print(">>> Starting AI Interview Bot Backend...")

BASE = Path(__file__).parent
UPLOAD_DIR = BASE / "uploads"
SESSIONS_FILE = BASE / "sessions.json"
UPLOAD_DIR.mkdir(exist_ok=True)
if not SESSIONS_FILE.exists():
    SESSIONS_FILE.write_text("[]")

app = Flask(__name__)
CORS(app)

# Load Whisper model
whisper_model = whisper.load_model("base")

# Grok API
GROK_API_KEY = os.getenv("GROK_API_KEY")
GROK_URL = "https://api.grok.ai/v1/generate"

if not GROK_API_KEY:
    raise ValueError("GROK_API_KEY environment variable not set!")

def save_session(session_data):
    sessions = json.loads(SESSIONS_FILE.read_text())
    sessions.append(session_data)
    SESSIONS_FILE.write_text(json.dumps(sessions, indent=2))

def update_session(session_id, field, value):
    sessions = json.loads(SESSIONS_FILE.read_text())
    for s in sessions:
        if s["session_id"] == session_id:
            s[field] = value
            break
    SESSIONS_FILE.write_text(json.dumps(sessions, indent=2))

def extract_resume_text(pdf_file):
    text = ""
    with fitz.open(stream=pdf_file.read(), filetype="pdf") as doc:
        for page in doc:
            text += page.get_text()
    return text.strip()

def call_grok_api(prompt, max_tokens=500):
    headers = {"Authorization": f"Bearer {GROK_API_KEY}", "Content-Type": "application/json"}
    payload = {"prompt": prompt, "max_tokens": max_tokens}
    resp = requests.post(GROK_URL, headers=headers, json=payload)
    resp.raise_for_status()
    return resp.json()["text"].strip()

def generate_questions(resume_text, candidate_name, role_title, role_description):
    prompt = (
        f"You are an expert HR interviewer.\n"
        f"Role Title: {role_title}\n"
        f"Role Description: {role_description}\n"
        f"Candidate Resume:\n{resume_text}\n\n"
        f"Generate exactly 6 interview questions:\n"
        f" - First 3 about the role requirements.\n"
        f" - Next 3 about the candidate's projects and experience.\n"
        f"Return only a JSON object with keys 'greeting' and 'questions', "
        f"with greeting personalized with candidate name."
    )
    try:
        raw_text = call_grok_api(prompt)
        parsed = json.loads(raw_text)
        greeting = parsed.get("greeting", f"Hello {candidate_name}, thank you for applying for {role_title}.")
        questions = parsed.get("questions", [])
    except:
        greeting = f"Hello {candidate_name}, thank you for applying for {role_title}."
        questions = [f"Question {i+1}" for i in range(6)]
    return greeting, questions

@app.route("/generate", methods=["POST"])
def generate():
    candidate_name = request.form.get("candidate_name", "").strip()
    role_title = request.form.get("role_title", "").strip()
    role_description = request.form.get("role_description", "").strip()
    resume_file = request.files.get("resume")

    if not candidate_name or not role_title or not role_description or not resume_file:
        return jsonify({"error": "candidate_name, role_title, role_description, and resume file are required"}), 400

    resume_text = extract_resume_text(resume_file)
    greeting, questions = generate_questions(resume_text, candidate_name, role_title, role_description)

    session_id = str(uuid.uuid4())
    session_obj = {
        "session_id": session_id,
        "candidate_name": candidate_name,
        "role_title": role_title,
        "role_description": role_description,
        "resume_text": resume_text,
        "greeting": greeting,
        "questions": questions,
        "transcripts": []
    }
    save_session(session_obj)
    return jsonify(session_obj)

@app.route("/transcribe", methods=["POST"])
def transcribe():
    if "file" not in request.files:
        return jsonify({"error": "no file provided"}), 400

    f = request.files["file"]
    session_id = request.form.get("session_id")
    question_index = request.form.get("question_index", None)

    orig_filename = f"{uuid.uuid4()}_{f.filename}"
    orig_path = UPLOAD_DIR / orig_filename
    f.save(orig_path)

    wav_filename = orig_filename.rsplit(".", 1)[0] + ".wav"
    wav_path = UPLOAD_DIR / wav_filename

    # Convert to wav with FFmpeg
    ffmpeg_cmd = ["ffmpeg", "-y", "-i", str(orig_path), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav_path)]
    try:
        subprocess.run(ffmpeg_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception as e:
        return jsonify({"error": "ffmpeg conversion failed", "details": str(e)}), 500

    # Transcribe
    result = whisper_model.transcribe(str(wav_path))
    transcript_text = result["text"].strip()

    # Clean up
    try:
        orig_path.unlink()
        wav_path.unlink()
    except:
        pass

    # Save transcript
    sessions = json.loads(SESSIONS_FILE.read_text())
    for s in sessions:
        if s["session_id"] == session_id:
            s["transcripts"].append({
                "question_index": int(question_index) if question_index is not None else None,
                "transcript": transcript_text
            })
            break
    SESSIONS_FILE.write_text(json.dumps(sessions, indent=2))

    return jsonify({"transcript": transcript_text})

@app.route("/health")
def health():
    return jsonify({"status": "ok"})

if __name__ == "__main__":
    app.run(port=5000, debug=True)
