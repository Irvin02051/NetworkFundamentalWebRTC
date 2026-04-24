const startBtn = document.getElementById("startBtn");
const localVideo = document.getElementById("localVideo");
const statsBox = document.getElementById("statsBox");

let currentStream = null;
let animationFrameId = null;

// Stop the previous stream and animation before starting a new one.
function cleanupCurrentSource() {
  if (currentStream) {
    currentStream.getTracks().forEach(track => track.stop());
    currentStream = null;
  }

  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
}

// Create a simple animated canvas and turn it into a video stream.
function createCanvasFallbackStream() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  canvas.width = 640;
  canvas.height = 360;

  function drawFrame(timestamp) {
    const seconds = timestamp / 1000;
    const circleX = 120 + Math.sin(seconds * 2) * 70;
    const boxY = 180 + Math.cos(seconds * 1.5) * 60;

    context.fillStyle = "#0f172a";
    context.fillRect(0, 0, canvas.width, canvas.height);

    context.fillStyle = "#22d3ee";
    context.beginPath();
    context.arc(circleX, 110, 45, 0, Math.PI * 2);
    context.fill();

    context.fillStyle = "#f97316";
    context.fillRect(360, boxY, 120, 80);

    context.fillStyle = "#ffffff";
    context.font = "28px sans-serif";
    context.fillText("Canvas Video Fallback", 20, 40);
    context.font = "22px sans-serif";
    context.fillText("No webcam detected", 20, 80);
    context.fillText(`Time: ${seconds.toFixed(1)}s`, 20, 120);

    animationFrameId = requestAnimationFrame(drawFrame);
  }

  animationFrameId = requestAnimationFrame(drawFrame);
  return canvas.captureStream(30);
}

startBtn.onclick = async () => {
  cleanupCurrentSource();
  statsBox.textContent = "Requesting camera access...";

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false
    });

    currentStream = stream;
    localVideo.srcObject = stream;
    statsBox.textContent = "Using real camera stream.";
  } catch (error) {
    if (error.name === "NotFoundError") {
      const fallbackStream = createCanvasFallbackStream();

      currentStream = fallbackStream;
      localVideo.srcObject = fallbackStream;
      statsBox.textContent =
        "No camera was found. Using canvas fallback video. Connect a webcam to use a real camera.";
      return;
    }

    statsBox.textContent = `Camera error: ${error.name}: ${error.message}`;
  }
};
