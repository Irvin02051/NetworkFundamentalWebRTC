const startBtn = document.getElementById("startBtn");
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const statsBox = document.getElementById("statsBox");

let currentStream = null;
let animationFrameId = null;
let pc1 = null;
let pc2 = null;

// Stop the previous stream, peer connections, and animation before starting again.
function cleanupCurrentSource() {
  if (currentStream) {
    currentStream.getTracks().forEach(track => track.stop());
    currentStream = null;
  }

  if (pc1) {
    pc1.close();
    pc1 = null;
  }

  if (pc2) {
    pc2.close();
    pc2 = null;
  }

  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  remoteVideo.srcObject = null;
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

// Create a simple local loopback connection from pc1 to pc2.
async function startLocalWebRTC(stream) {
  const localPc1 = new RTCPeerConnection();
  const localPc2 = new RTCPeerConnection();

  pc1 = localPc1;
  pc2 = localPc2;

  localPc1.onicecandidate = async event => {
    if (!event.candidate || localPc2.signalingState === "closed") return;
    await localPc2.addIceCandidate(event.candidate);
  };

  localPc2.onicecandidate = async event => {
    if (!event.candidate || localPc1.signalingState === "closed") return;
    await localPc1.addIceCandidate(event.candidate);
  };

  localPc2.ontrack = event => {
    remoteVideo.srcObject = event.streams[0];
  };

  stream.getTracks().forEach(track => {
    localPc1.addTrack(track, stream);
  });

  const offer = await localPc1.createOffer();
  await localPc1.setLocalDescription(offer);
  await localPc2.setRemoteDescription(offer);

  const answer = await localPc2.createAnswer();
  await localPc2.setLocalDescription(answer);
  await localPc1.setRemoteDescription(answer);
}

startBtn.onclick = async () => {
  cleanupCurrentSource();
  statsBox.textContent = "Requesting camera access...";
  let stream;
  let sourceMessage;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false
    });

    sourceMessage = "Using real camera stream.";
  } catch (error) {
    if (error.name === "NotFoundError") {
      stream = createCanvasFallbackStream();
      sourceMessage =
        "No camera was found. Using canvas fallback video. Connect a webcam to use a real camera.";
    } else {
      statsBox.textContent = `Camera error: ${error.name}: ${error.message}`;
      return;
    }
  }

  currentStream = stream;
  localVideo.srcObject = stream;
  statsBox.textContent = `${sourceMessage} Starting local WebRTC connection...`;

  try {
    await startLocalWebRTC(stream);
    statsBox.textContent = `${sourceMessage} Local WebRTC connection started.`;
  } catch (error) {
    statsBox.textContent = `WebRTC setup error: ${error.name}: ${error.message}`;
  }
};
