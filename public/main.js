const startBtn = document.getElementById("startBtn");
const localVideo = document.getElementById("localVideo");
const statsBox = document.getElementById("statsBox");

startBtn.onclick = async () => {
  statsBox.textContent = "Requesting camera access...";

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false
    });

    localVideo.srcObject = stream;
    statsBox.textContent = "Camera started successfully.";
  } catch (error) {
    if (error.name === "NotFoundError") {
      statsBox.textContent =
        "No camera was found. Please connect a webcam and try again.";
      return;
    }

    statsBox.textContent = `Camera error: ${error.name}: ${error.message}`;
  }
};
