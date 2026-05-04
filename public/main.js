const startBtn = document.getElementById("startBtn");
const startLoggingBtn = document.getElementById("startLoggingBtn");
const stopLoggingBtn = document.getElementById("stopLoggingBtn");
const downloadCsvBtn = document.getElementById("downloadCsvBtn");
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const statsBox = document.getElementById("statsBox");

let currentStream = null;
let animationFrameId = null;
let pc1 = null;
let pc2 = null;
let statsIntervalId = null;
let lastBytesSent = null;
let lastTimestamp = null;
let previousSenderBitrateKbps = null;
let isLoggingEnabled = false;
let csvRows = [];

const csvHeaders = [
  "timestamp",
  "senderBitrateKbps",
  "bitrateChangePercent",
  "stabilityState",
  "senderBytesSent",
  "senderPacketsSent",
  "senderFramesEncoded",
  "senderFrameWidth",
  "senderFrameHeight",
  "receiverBytesReceived",
  "receiverPacketsReceived",
  "receiverFramesDecoded",
  "receiverFrameWidth",
  "receiverFrameHeight",
  "receiverJitter",
  "receiverPacketsLost"
];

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

  if (statsIntervalId !== null) {
    clearInterval(statsIntervalId);
    statsIntervalId = null;
  }

  lastBytesSent = null;
  lastTimestamp = null;
  previousSenderBitrateKbps = null;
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

function formatStatValue(value) {
  return value === undefined || value === null ? "N/A" : value;
}

function formatCsvValue(value) {
  if (value === undefined || value === null) {
    return "";
  }

  const text = String(value).replace(/"/g, '""');
  return `"${text}"`;
}

// Compare the current sender bitrate with the previous valid bitrate sample.
function calculateBitrateChangePercent(currentBitrateKbps, previousBitrateKbps) {
  if (currentBitrateKbps === null || previousBitrateKbps === null) {
    return null;
  }

  if (previousBitrateKbps === 0) {
    return currentBitrateKbps === 0 ? 0 : 100;
  }

  return Math.abs(
    ((currentBitrateKbps - previousBitrateKbps) / previousBitrateKbps) * 100
  );
}

function renderStats(senderStats, receiverStats) {
  const bitrateText =
    senderStats.bitrateKbps === undefined || senderStats.bitrateKbps === null
      ? "N/A"
      : senderStats.bitrateKbps.toFixed(2);
  const bitrateChangeText =
    senderStats.bitrateChangePercent === undefined ||
    senderStats.bitrateChangePercent === null
      ? "N/A"
      : senderStats.bitrateChangePercent.toFixed(2);

  statsBox.textContent =
    `Sender Stats (pc1)\n` +
    `Bitrate: ${bitrateText} kbps\n` +
    `Bitrate Change %: ${bitrateChangeText}\n` +
    `Stability State: ${formatStatValue(senderStats.stabilityState)}\n` +
    `Bytes Sent: ${formatStatValue(senderStats.bytesSent)}\n` +
    `Packets Sent: ${formatStatValue(senderStats.packetsSent)}\n` +
    `Frames Encoded: ${formatStatValue(senderStats.framesEncoded)}\n` +
    `Frame Width: ${formatStatValue(senderStats.frameWidth)}\n` +
    `Frame Height: ${formatStatValue(senderStats.frameHeight)}\n\n` +
    `Receiver Stats (pc2)\n` +
    `Bytes Received: ${formatStatValue(receiverStats.bytesReceived)}\n` +
    `Packets Received: ${formatStatValue(receiverStats.packetsReceived)}\n` +
    `Frames Decoded: ${formatStatValue(receiverStats.framesDecoded)}\n` +
    `Frame Width: ${formatStatValue(receiverStats.frameWidth)}\n` +
    `Frame Height: ${formatStatValue(receiverStats.frameHeight)}\n` +
    `Jitter: ${formatStatValue(receiverStats.jitter)}\n` +
    `Packets Lost: ${formatStatValue(receiverStats.packetsLost)}`;
}

function findVideoReport(stats, reportType) {
  let matchingReport = null;

  stats.forEach(report => {
    const isVideoReport =
      report.type === reportType &&
      (report.kind === "video" || report.mediaType === "video");

    if (isVideoReport) {
      matchingReport = report;
    }
  });

  return matchingReport;
}

function createEmptySenderStats() {
  return {
    bitrateKbps: null,
    bitrateChangePercent: null,
    stabilityState: "STABLE",
    bytesSent: null,
    packetsSent: null,
    framesEncoded: null,
    frameWidth: null,
    frameHeight: null
  };
}

function createEmptyReceiverStats() {
  return {
    bytesReceived: null,
    packetsReceived: null,
    framesDecoded: null,
    frameWidth: null,
    frameHeight: null,
    jitter: null,
    packetsLost: null
  };
}

// Add one CSV row for the current 1-second sample when logging is enabled.
function logStatsSample(senderStats, receiverStats) {
  if (!isLoggingEnabled) {
    return;
  }

  csvRows.push({
    timestamp: new Date().toISOString(),
    senderBitrateKbps: senderStats.bitrateKbps,
    bitrateChangePercent: senderStats.bitrateChangePercent,
    stabilityState: senderStats.stabilityState,
    senderBytesSent: senderStats.bytesSent,
    senderPacketsSent: senderStats.packetsSent,
    senderFramesEncoded: senderStats.framesEncoded,
    senderFrameWidth: senderStats.frameWidth,
    senderFrameHeight: senderStats.frameHeight,
    receiverBytesReceived: receiverStats.bytesReceived,
    receiverPacketsReceived: receiverStats.packetsReceived,
    receiverFramesDecoded: receiverStats.framesDecoded,
    receiverFrameWidth: receiverStats.frameWidth,
    receiverFrameHeight: receiverStats.frameHeight,
    receiverJitter: receiverStats.jitter,
    receiverPacketsLost: receiverStats.packetsLost
  });
}

function downloadCsv() {
  const csvLines = [csvHeaders.join(",")];

  csvRows.forEach(row => {
    const values = csvHeaders.map(header => formatCsvValue(row[header]));
    csvLines.push(values.join(","));
  });

  const blob = new Blob([csvLines.join("\n")], { type: "text/csv" });
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = downloadUrl;
  link.download = "webrtc_pc1_pc2_stats.csv";
  link.click();

  URL.revokeObjectURL(downloadUrl);
}

async function collectStats() {
  if (!pc1 || !pc2) return;

  const [pc1Stats, pc2Stats] = await Promise.all([pc1.getStats(), pc2.getStats()]);
  const outboundVideoReport = findVideoReport(pc1Stats, "outbound-rtp");
  const inboundVideoReport = findVideoReport(pc2Stats, "inbound-rtp");

  const senderStats = createEmptySenderStats();
  const receiverStats = createEmptyReceiverStats();

  if (!outboundVideoReport) {
    lastBytesSent = null;
    lastTimestamp = null;
    previousSenderBitrateKbps = null;
  } else {
    const { bytesSent, packetsSent, framesEncoded, frameWidth, frameHeight, timestamp } =
      outboundVideoReport;

    let bitrateKbps = null;

    if (
      bytesSent !== undefined &&
      timestamp !== undefined &&
      lastBytesSent !== null &&
      lastTimestamp !== null
    ) {
      const bytesDiff = bytesSent - lastBytesSent;
      const timeDiffSeconds = (timestamp - lastTimestamp) / 1000;

      if (timeDiffSeconds > 0) {
        bitrateKbps = (bytesDiff * 8) / timeDiffSeconds / 1000;
      }
    }

    const bitrateChangePercent = calculateBitrateChangePercent(
      bitrateKbps,
      previousSenderBitrateKbps
    );
    const stabilityState =
      bitrateChangePercent !== null && bitrateChangePercent > 30
        ? "BURSTY / UNSTABLE"
        : "STABLE";

    lastBytesSent = bytesSent ?? null;
    lastTimestamp = timestamp ?? null;
    // Keep only valid bitrate samples for the next percent-change comparison.
    if (bitrateKbps !== null) {
      previousSenderBitrateKbps = bitrateKbps;
    }

    senderStats.bitrateKbps = bitrateKbps;
    senderStats.bitrateChangePercent = bitrateChangePercent;
    senderStats.stabilityState = stabilityState;
    senderStats.bytesSent = bytesSent;
    senderStats.packetsSent = packetsSent;
    senderStats.framesEncoded = framesEncoded;
    senderStats.frameWidth = frameWidth;
    senderStats.frameHeight = frameHeight;
  }

  if (inboundVideoReport) {
    receiverStats.bytesReceived = inboundVideoReport.bytesReceived;
    receiverStats.packetsReceived = inboundVideoReport.packetsReceived;
    receiverStats.framesDecoded = inboundVideoReport.framesDecoded;
    receiverStats.frameWidth = inboundVideoReport.frameWidth;
    receiverStats.frameHeight = inboundVideoReport.frameHeight;
    receiverStats.jitter = inboundVideoReport.jitter;
    receiverStats.packetsLost = inboundVideoReport.packetsLost;
  }

  renderStats(senderStats, receiverStats);
  logStatsSample(senderStats, receiverStats);
}

function startStatsCollection() {
  if (statsIntervalId !== null) {
    clearInterval(statsIntervalId);
  }

  lastBytesSent = null;
  lastTimestamp = null;
  previousSenderBitrateKbps = null;
  renderStats(createEmptySenderStats(), createEmptyReceiverStats());

  statsIntervalId = setInterval(() => {
    collectStats().catch(error => {
      statsBox.textContent = `Stats error: ${error.name}: ${error.message}`;
    });
  }, 1000);

  collectStats().catch(error => {
    statsBox.textContent = `Stats error: ${error.name}: ${error.message}`;
  });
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
    startStatsCollection();
  } catch (error) {
    statsBox.textContent = `WebRTC setup error: ${error.name}: ${error.message}`;
  }
};

// Start a new CSV capture session.
startLoggingBtn.onclick = () => {
  csvRows = [];
  isLoggingEnabled = true;
};

stopLoggingBtn.onclick = () => {
  isLoggingEnabled = false;
};

downloadCsvBtn.onclick = () => {
  downloadCsv();
};
