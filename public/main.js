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
let previousSmoothedBitrateKbps = null;
let frameCaptureIntervalId = null;
let frameCanvas = null;
let frameContext = null;
let frameSampleCount = 0;
let frameDifferenceSampleCount = 0;
let totalFrameDifference = 0;
let previousFrameImageData = null;
let latestFrameStats = createEmptyFrameStats();
let isLoggingEnabled = false;
let csvRows = [];

const SMOOTHING_ALPHA = 0.1;
const STABILITY_THRESHOLD_PERCENT = 30;
const MAX_CONTROLLED_INCREASE_FACTOR = 1.1;
const FRAME_BURST_CONTROLLED_INCREASE_FACTOR = 1.05;
const FRAME_CAPTURE_INTERVAL_MS = 200;
const FRAME_CHANGE_BURST_AVERAGE_FACTOR = 1.5;
const FRAME_CHANGE_BURST_STATE = "FRAME CHANGE BURST";

const csvHeaders = [
  "timestamp",
  "senderBitrateKbps",
  "bitrateChangePercent",
  "stabilityState",
  "controlledBitrateKbps",
  "controlReason",
  "smoothedBitrateKbps",
  "smoothedBitrateChangePercent",
  "smoothedStabilityState",
  "frameSize",
  "frameDifference",
  "frameChangeState",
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

  if (frameCaptureIntervalId !== null) {
    clearInterval(frameCaptureIntervalId);
    frameCaptureIntervalId = null;
  }

  lastBytesSent = null;
  lastTimestamp = null;
  previousSenderBitrateKbps = null;
  previousSmoothedBitrateKbps = null;
  resetFrameAnalysis();
  remoteVideo.srcObject = null;
}

// Create a simple animated canvas and turn it into a video stream.
function createCanvasFallbackStream() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  canvas.width = 640;
  canvas.height = 360;

  function randomColor() {
    const red = Math.floor(Math.random() * 256);
    const green = Math.floor(Math.random() * 256);
    const blue = Math.floor(Math.random() * 256);
    return `rgb(${red}, ${green}, ${blue})`;
  }

  function drawFrame(timestamp) {
    const seconds = timestamp / 1000;
    const circleX = 120 + Math.sin(seconds * 2) * 70;
    const boxY = 180 + Math.cos(seconds * 1.5) * 60;
    const circleRadius = 35 + Math.abs(Math.sin(seconds * 3)) * 45;
    const boxWidth = 90 + Math.abs(Math.sin(seconds * 2.4)) * 130;
    const boxHeight = 55 + Math.abs(Math.cos(seconds * 2.1)) * 95;
    const isBurstFrame = seconds % 2.5 < 0.35;

    context.fillStyle = randomColor();
    context.fillRect(0, 0, canvas.width, canvas.height);

    context.fillStyle = randomColor();
    context.beginPath();
    context.arc(circleX, 110, circleRadius, 0, Math.PI * 2);
    context.fill();

    context.fillStyle = randomColor();
    context.fillRect(360, boxY, boxWidth, boxHeight);

    // A short full-screen-ish flash every 2.5 seconds simulates a large frame burst.
    if (isBurstFrame) {
      context.fillStyle = randomColor();
      context.fillRect(40, 30, canvas.width - 80, canvas.height - 60);

      // Add simple color bands so burst frames have more visual detail.
      for (let bandIndex = 0; bandIndex < 6; bandIndex += 1) {
        context.fillStyle = randomColor();
        context.fillRect(70 + bandIndex * 85, 45, 42, canvas.height - 90);
      }
    }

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

function getStabilityState(bitrateChangePercent) {
  return bitrateChangePercent !== null &&
    bitrateChangePercent > STABILITY_THRESHOLD_PERCENT
    ? "BURSTY / UNSTABLE"
    : "STABLE";
}

function createEmptyFrameStats() {
  return {
    frameSize: null,
    frameDifference: null,
    averageFrameDifference: null,
    frameChangeState: "STABLE"
  };
}

function resetFrameAnalysis() {
  frameSampleCount = 0;
  frameDifferenceSampleCount = 0;
  totalFrameDifference = 0;
  previousFrameImageData = null;
  latestFrameStats = createEmptyFrameStats();
}

function ensureFrameCanvas() {
  if (!frameCanvas) {
    frameCanvas = document.createElement("canvas");
    frameContext = frameCanvas.getContext("2d");
  }
}

function calculateFrameDifference(currentFrameImageData, previousFrameImageData) {
  if (
    !previousFrameImageData ||
    currentFrameImageData.width !== previousFrameImageData.width ||
    currentFrameImageData.height !== previousFrameImageData.height
  ) {
    return null;
  }

  const currentPixels = currentFrameImageData.data;
  const previousPixels = previousFrameImageData.data;
  let differenceTotal = 0;

  // Compare RGB channels only. Alpha is ignored because video frames are opaque.
  for (let index = 0; index < currentPixels.length; index += 4) {
    differenceTotal += Math.abs(currentPixels[index] - previousPixels[index]);
    differenceTotal += Math.abs(currentPixels[index + 1] - previousPixels[index + 1]);
    differenceTotal += Math.abs(currentPixels[index + 2] - previousPixels[index + 2]);
  }

  return differenceTotal / (currentFrameImageData.width * currentFrameImageData.height);
}

function captureFrameSample() {
  if (
    !localVideo.videoWidth ||
    !localVideo.videoHeight ||
    localVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
  ) {
    return;
  }

  ensureFrameCanvas();
  frameCanvas.width = localVideo.videoWidth;
  frameCanvas.height = localVideo.videoHeight;
  frameContext.drawImage(localVideo, 0, 0, frameCanvas.width, frameCanvas.height);

  // Keep frame size as a simple debug value, but detect bursts from pixel changes.
  const frameSize = frameCanvas.toDataURL().length;
  const currentFrameImageData = frameContext.getImageData(
    0,
    0,
    frameCanvas.width,
    frameCanvas.height
  );
  const frameDifference = calculateFrameDifference(
    currentFrameImageData,
    previousFrameImageData
  );
  const previousAverageFrameDifference =
    frameDifferenceSampleCount === 0
      ? null
      : totalFrameDifference / frameDifferenceSampleCount;
  const frameChangeState =
    frameDifference !== null &&
    previousAverageFrameDifference !== null &&
    frameDifference >
      previousAverageFrameDifference * FRAME_CHANGE_BURST_AVERAGE_FACTOR
      ? FRAME_CHANGE_BURST_STATE
      : "STABLE";

  frameSampleCount += 1;
  if (frameDifference !== null) {
    frameDifferenceSampleCount += 1;
    totalFrameDifference += frameDifference;
  }

  const averageFrameDifference =
    frameDifferenceSampleCount === 0
      ? null
      : totalFrameDifference / frameDifferenceSampleCount;

  latestFrameStats = {
    frameSize,
    frameDifference,
    averageFrameDifference,
    frameChangeState
  };
  previousFrameImageData = currentFrameImageData;

  console.log(
    `Frame analysis: frameSize=${frameSize}, frameDifference=${formatStatValue(frameDifference)}, averageFrameDifference=${formatStatValue(averageFrameDifference)}, frameChangeState=${frameChangeState}`
  );
}

function startFrameAnalysis() {
  if (frameCaptureIntervalId !== null) {
    clearInterval(frameCaptureIntervalId);
  }

  resetFrameAnalysis();
  captureFrameSample();
  frameCaptureIntervalId = setInterval(captureFrameSample, FRAME_CAPTURE_INTERVAL_MS);
}

// Limit upward bursts before feeding the sample into the smoothing calculation.
function calculateControlledBitrateKbps(
  currentBitrateKbps,
  previousBitrateKbps,
  stabilityState,
  frameChangeState
) {
  if (currentBitrateKbps === null) {
    return {
      controlledBitrateKbps: null,
      controlReason: "NONE"
    };
  }

  const hasBitrateSpike = stabilityState === "BURSTY / UNSTABLE";
  const hasFrameBurst = frameChangeState === FRAME_CHANGE_BURST_STATE;
  const controlReason =
    hasBitrateSpike && hasFrameBurst
      ? "BITRATE_SPIKE + FRAME_BURST"
      : hasFrameBurst
        ? "FRAME_BURST"
        : hasBitrateSpike
          ? "BITRATE_SPIKE"
          : "NONE";

  // Frame bursts use the stricter +5% cap. Otherwise bitrate spikes use +10%.
  const maxIncreaseFactor = hasFrameBurst
    ? FRAME_BURST_CONTROLLED_INCREASE_FACTOR
    : hasBitrateSpike
      ? MAX_CONTROLLED_INCREASE_FACTOR
      : null;

  if (maxIncreaseFactor !== null && previousBitrateKbps !== null) {
    const maxAllowedBitrateKbps = previousBitrateKbps * maxIncreaseFactor;

    if (currentBitrateKbps > maxAllowedBitrateKbps) {
      return {
        controlledBitrateKbps: maxAllowedBitrateKbps,
        controlReason
      };
    }
  }

  return {
    controlledBitrateKbps: currentBitrateKbps,
    controlReason
  };
}

function renderStats(senderStats, receiverStats, frameStats) {
  const bitrateText =
    senderStats.bitrateKbps === undefined || senderStats.bitrateKbps === null
      ? "N/A"
      : senderStats.bitrateKbps.toFixed(2);
  const bitrateChangeText =
    senderStats.bitrateChangePercent === undefined ||
    senderStats.bitrateChangePercent === null
      ? "N/A"
      : senderStats.bitrateChangePercent.toFixed(2);
  const controlledBitrateText =
    senderStats.controlledBitrateKbps === undefined ||
    senderStats.controlledBitrateKbps === null
      ? "N/A"
      : senderStats.controlledBitrateKbps.toFixed(2);
  const smoothedBitrateText =
    senderStats.smoothedBitrateKbps === undefined ||
    senderStats.smoothedBitrateKbps === null
      ? "N/A"
      : senderStats.smoothedBitrateKbps.toFixed(2);
  const smoothedBitrateChangeText =
    senderStats.smoothedBitrateChangePercent === undefined ||
    senderStats.smoothedBitrateChangePercent === null
      ? "N/A"
      : senderStats.smoothedBitrateChangePercent.toFixed(2);
  const frameSizeText =
    frameStats.frameSize === undefined || frameStats.frameSize === null
      ? "N/A"
      : frameStats.frameSize;
  const frameDifferenceText =
    frameStats.frameDifference === undefined || frameStats.frameDifference === null
      ? "N/A"
      : frameStats.frameDifference.toFixed(2);
  const averageFrameDifferenceText =
    frameStats.averageFrameDifference === undefined ||
    frameStats.averageFrameDifference === null
      ? "N/A"
      : frameStats.averageFrameDifference.toFixed(2);

  statsBox.textContent =
    `Sender Stats (pc1)\n` +
    `Bitrate: ${bitrateText} kbps\n` +
    `Bitrate Change %: ${bitrateChangeText}\n` +
    `Stability State: ${formatStatValue(senderStats.stabilityState)}\n` +
    `Controlled Bitrate: ${controlledBitrateText} kbps\n` +
    `Control Reason: ${formatStatValue(senderStats.controlReason)}\n` +
    `Smoothed Bitrate: ${smoothedBitrateText} kbps\n` +
    `Smoothed Change %: ${smoothedBitrateChangeText}\n` +
    `Smoothed Stability State: ${formatStatValue(senderStats.smoothedStabilityState)}\n` +
    `Bytes Sent: ${formatStatValue(senderStats.bytesSent)}\n` +
    `Packets Sent: ${formatStatValue(senderStats.packetsSent)}\n` +
    `Frames Encoded: ${formatStatValue(senderStats.framesEncoded)}\n` +
    `Frame Width: ${formatStatValue(senderStats.frameWidth)}\n` +
    `Frame Height: ${formatStatValue(senderStats.frameHeight)}\n\n` +
    `Frame Analysis\n` +
    `Current Frame Size: ${frameSizeText}\n` +
    `Frame Difference: ${frameDifferenceText}\n` +
    `Average Frame Difference: ${averageFrameDifferenceText}\n` +
    `Frame Change State: ${formatStatValue(frameStats.frameChangeState)}\n\n` +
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
    controlledBitrateKbps: null,
    controlReason: "NONE",
    smoothedBitrateKbps: null,
    smoothedBitrateChangePercent: null,
    smoothedStabilityState: "STABLE",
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
function logStatsSample(senderStats, receiverStats, frameStats) {
  if (!isLoggingEnabled) {
    return;
  }

  csvRows.push({
    timestamp: new Date().toISOString(),
    senderBitrateKbps: senderStats.bitrateKbps,
    bitrateChangePercent: senderStats.bitrateChangePercent,
    stabilityState: senderStats.stabilityState,
    controlledBitrateKbps: senderStats.controlledBitrateKbps,
    controlReason: senderStats.controlReason,
    smoothedBitrateKbps: senderStats.smoothedBitrateKbps,
    smoothedBitrateChangePercent: senderStats.smoothedBitrateChangePercent,
    smoothedStabilityState: senderStats.smoothedStabilityState,
    frameSize: frameStats.frameSize,
    frameDifference: frameStats.frameDifference,
    frameChangeState: frameStats.frameChangeState,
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
    previousSmoothedBitrateKbps = null;
  } else {
    const { bytesSent, packetsSent, framesEncoded, frameWidth, frameHeight, timestamp } =
      outboundVideoReport;

    let bitrateKbps = null;
    let controlledBitrateKbps = null;
    let controlReason = "NONE";
    let smoothedBitrateKbps = null;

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
    const stabilityState = getStabilityState(bitrateChangePercent);
    const controlResult = calculateControlledBitrateKbps(
      bitrateKbps,
      previousSenderBitrateKbps,
      stabilityState,
      latestFrameStats.frameChangeState
    );
    controlledBitrateKbps = controlResult.controlledBitrateKbps;
    controlReason = controlResult.controlReason;

    // Smooth the controlled bitrate so sudden one-sample bursts have less impact.
    if (controlledBitrateKbps !== null) {
      smoothedBitrateKbps =
        previousSmoothedBitrateKbps === null
          ? controlledBitrateKbps
          : SMOOTHING_ALPHA * controlledBitrateKbps +
            (1 - SMOOTHING_ALPHA) * previousSmoothedBitrateKbps;
    }

    const smoothedBitrateChangePercent = calculateBitrateChangePercent(
      smoothedBitrateKbps,
      previousSmoothedBitrateKbps
    );
    const smoothedStabilityState = getStabilityState(smoothedBitrateChangePercent);

    lastBytesSent = bytesSent ?? null;
    lastTimestamp = timestamp ?? null;
    // Keep only valid bitrate samples for the next percent-change comparison.
    if (bitrateKbps !== null) {
      previousSenderBitrateKbps = bitrateKbps;
      previousSmoothedBitrateKbps = smoothedBitrateKbps;
    }

    senderStats.bitrateKbps = bitrateKbps;
    senderStats.bitrateChangePercent = bitrateChangePercent;
    senderStats.stabilityState = stabilityState;
    senderStats.controlledBitrateKbps = controlledBitrateKbps;
    senderStats.controlReason = controlReason;
    senderStats.smoothedBitrateKbps = smoothedBitrateKbps;
    senderStats.smoothedBitrateChangePercent = smoothedBitrateChangePercent;
    senderStats.smoothedStabilityState = smoothedStabilityState;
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

  renderStats(senderStats, receiverStats, latestFrameStats);
  logStatsSample(senderStats, receiverStats, latestFrameStats);
}

function startStatsCollection() {
  if (statsIntervalId !== null) {
    clearInterval(statsIntervalId);
  }

  lastBytesSent = null;
  lastTimestamp = null;
  previousSenderBitrateKbps = null;
  previousSmoothedBitrateKbps = null;
  startFrameAnalysis();
  renderStats(createEmptySenderStats(), createEmptyReceiverStats(), latestFrameStats);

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
