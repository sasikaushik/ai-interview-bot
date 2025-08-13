document.addEventListener("DOMContentLoaded", () => {
  const backendURL = "http://localhost:5000";

  const candidateNameInput = document.getElementById("candidateName");
  const roleTitleInput = document.getElementById("roleTitle");
  const roleDescInput = document.getElementById("roleDescription");
  const resumeInput = document.getElementById("resume");
  const startBtn = document.getElementById("startBtn");

  const interviewSection = document.getElementById("interview-section");
  const greetingH2 = document.getElementById("greeting");
  const questionsOl = document.getElementById("questions");

  const playQuestionBtn = document.getElementById("playQuestionBtn");
  const startRecordBtn = document.getElementById("startRecordBtn");
  const stopRecordBtn = document.getElementById("stopRecordBtn");
  const nextQuestionBtn = document.getElementById("nextQuestionBtn");
  const finishBtn = document.getElementById("finishBtn");

  const previewVideo = document.getElementById("preview");
  const transcriptDiv = document.getElementById("transcript");
  const rawOutput = document.getElementById("rawOutput");

  let sessionId = null;
  let questions = [];
  let currentQuestionIndex = -1;

  let mediaRecorder = null;
  let recordedChunks = [];
  let stream = null;

  startBtn.onclick = async () => {
    if (
      !candidateNameInput.value.trim() ||
      !roleTitleInput.value.trim() ||
      !roleDescInput.value.trim() ||
      resumeInput.files.length === 0
    ) {
      alert("Fill all fields and upload resume PDF");
      return;
    }

    const formData = new FormData();
    formData.append("candidate_name", candidateNameInput.value.trim());
    formData.append("role_title", roleTitleInput.value.trim());
    formData.append("role_description", roleDescInput.value.trim());
    formData.append("resume", resumeInput.files[0]);

    startBtn.disabled = true;
    startBtn.textContent = "Starting...";

    try {
      const res = await fetch(backendURL + "/generate", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (data.error) {
        alert("Error: " + data.error);
        startBtn.disabled = false;
        startBtn.textContent = "Start Interview";
        return;
      }

      sessionId = data.session_id;
      questions = data.questions;

      greetingH2.textContent = data.greeting;
      interviewSection.style.display = "block";

      questionsOl.innerHTML = "";
      transcriptDiv.textContent = "";
      rawOutput.textContent = "";

      currentQuestionIndex = -1;
      playQuestionBtn.disabled = false;
      startRecordBtn.disabled = true;
      stopRecordBtn.disabled = true;
      nextQuestionBtn.disabled = true;
      finishBtn.disabled = true;
    } catch (e) {
      alert("Failed to start interview: " + e.message);
    }

    startBtn.disabled = false;
    startBtn.textContent = "Start Interview";
  };

  playQuestionBtn.onclick = async () => {
    currentQuestionIndex++;
    if (currentQuestionIndex >= questions.length) {
      alert("All questions completed! Please finish the interview.");
      playQuestionBtn.disabled = true;
      startRecordBtn.disabled = true;
      stopRecordBtn.disabled = true;
      nextQuestionBtn.disabled = true;
      finishBtn.disabled = false;
      return;
    }

    questionsOl.innerHTML = `<li><strong>Q${currentQuestionIndex + 1}:</strong> ${questions[currentQuestionIndex]}</li>`;

    // Text to speech via browser (simple)
    const utterance = new SpeechSynthesisUtterance(questions[currentQuestionIndex]);
    speechSynthesis.speak(utterance);

    playQuestionBtn.disabled = true;
    startRecordBtn.disabled = false;
    stopRecordBtn.disabled = true;
    nextQuestionBtn.disabled = true;
    finishBtn.disabled = true;

    transcriptDiv.textContent = "";
    rawOutput.textContent = "";
  };

  startRecordBtn.onclick = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert("Media recording not supported by your browser.");
      return;
    }

    recordedChunks = [];

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      previewVideo.srcObject = stream;
      previewVideo.style.display = "block";

      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunks.push(e.data);
      };
      mediaRecorder.onstop = async () => {
        previewVideo.srcObject = null;
        previewVideo.style.display = "none";

        const blob = new Blob(recordedChunks, { type: "video/webm" });
        const formData = new FormData();
        formData.append("file", blob, `answer_q${currentQuestionIndex + 1}.webm`);
        formData.append("session_id", sessionId);
        formData.append("question_index", currentQuestionIndex);

        transcriptDiv.textContent = "Uploading and transcribing answer...";

        try {
          const res = await fetch(backendURL + "/transcribe", {
            method: "POST",
            body: formData,
          });
          const data = await res.json();
          if (data.error) {
            transcriptDiv.textContent = "Transcription error: " + data.error;
          } else {
            transcriptDiv.textContent = `Transcript: ${data.transcript}`;
            rawOutput.textContent = JSON.stringify(data, null, 2);
          }
        } catch (e) {
          transcriptDiv.textContent = "Upload error: " + e.message;
        }

        nextQuestionBtn.disabled = false;
        startRecordBtn.disabled = true;
        stopRecordBtn.disabled = true;
      };

      mediaRecorder.start();

      startRecordBtn.disabled = true;
      stopRecordBtn.disabled = false;
    } catch (e) {
      alert("Could not start recording: " + e.message);
    }
  };

  stopRecordBtn.onclick = () => {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
    stopRecordBtn.disabled = true;
  };

  nextQuestionBtn.onclick = () => {
    questionsOl.innerHTML = "";
    transcriptDiv.textContent = "";
    rawOutput.textContent = "";

    playQuestionBtn.disabled = false;
    nextQuestionBtn.disabled = true;
    startRecordBtn.disabled = true;
    stopRecordBtn.disabled = true;
  };

  finishBtn.onclick = async () => {
    if (!sessionId) {
      alert("No active interview session.");
      return;
    }

    finishBtn.disabled = true;
    finishBtn.textContent = "Evaluating...";

    try {
      const res = await fetch(backendURL + "/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId }),
      });
      const data = await res.json();

      if (data.evaluation) {
        rawOutput.textContent = JSON.stringify(data.evaluation, null, 2);
        alert("Evaluation complete! See details below.");
      } else {
        alert("Evaluation failed.");
      }
    } catch (e) {
      alert("Evaluation error: " + e.message);
    }

    finishBtn.disabled = false;
    finishBtn.textContent = "Finish & Evaluate";
  };
});
