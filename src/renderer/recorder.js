'use strict';

const bar = document.getElementById('bar');
const statusEl = document.getElementById('status');
const stopBtn = document.getElementById('stop');
const cancelBtn = document.getElementById('cancel');
const video = document.getElementById('video');
const canvas = document.getElementById('canvas');

const FPS = 30;
const MIME_CANDIDATES = [
  ['video/mp4;codecs=avc1.640028', 'mp4'],
  ['video/mp4;codecs=avc1', 'mp4'],
  ['video/mp4', 'mp4'],
  ['video/webm;codecs=vp9', 'webm'],
  ['video/webm;codecs=vp8', 'webm'],
  ['video/webm', 'webm'],
];

let stream = null;
let recorder = null;
let drawTimer = null;
let clockTimer = null;
let cancelled = false;
let startedAt = 0;
const chunks = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pickMime() {
  for (const [mime, ext] of MIME_CANDIDATES) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  }
  return { mime: '', ext: 'webm' };
}

function even(n) {
  const v = Math.max(2, Math.round(n));
  return v % 2 === 0 ? v : v - 1;
}

function fmt(ms) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function cleanup() {
  clearInterval(drawTimer);
  clearInterval(clockTimer);
  if (stream) stream.getTracks().forEach((t) => t.stop());
}

function close() {
  cleanup();
  window.api.closeRecorder();
}

async function main() {
  const cfg = await window.api.getInit();
  if (!cfg) return close();

  const physW = Math.round(cfg.displaySize.width * cfg.scaleFactor);
  const physH = Math.round(cfg.displaySize.height * cfg.scaleFactor);

  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      audio: false,
      video: {
        frameRate: { ideal: FPS, max: FPS },
        width: { ideal: physW },
        height: { ideal: physH },
      },
    });
  } catch (err) {
    statusEl.textContent = 'No se pudo acceder a la pantalla';
    console.error(err);
    await sleep(2500);
    return close();
  }

  // Sin audio, por las dudas
  stream.getAudioTracks().forEach((t) => {
    t.stop();
    stream.removeTrack(t);
  });

  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) {
    await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
  }

  let recordStream;
  if (cfg.isFull) {
    recordStream = stream;
  } else {
    // Recortar el área elegida dibujando el video en un canvas
    const ratioX = video.videoWidth / cfg.displaySize.width;
    const ratioY = video.videoHeight / cfg.displaySize.height;
    const sx = Math.round(cfg.region.x * ratioX);
    const sy = Math.round(cfg.region.y * ratioY);
    const sw = Math.min(even(cfg.region.width * ratioX), video.videoWidth - sx);
    const sh = Math.min(even(cfg.region.height * ratioY), video.videoHeight - sy);
    canvas.width = even(sw);
    canvas.height = even(sh);
    const ctx = canvas.getContext('2d', { alpha: false });
    const paint = () => ctx.drawImage(video, sx, sy, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    paint();
    drawTimer = setInterval(paint, 1000 / FPS);
    recordStream = canvas.captureStream(FPS);
  }

  // Cuenta regresiva opcional
  for (let i = cfg.delay || 0; i > 0; i--) {
    if (cancelled) return;
    statusEl.textContent = `Empieza en ${i}…`;
    await sleep(1000);
  }
  if (cancelled) return;

  const { mime, ext } = pickMime();
  recorder = new MediaRecorder(recordStream, {
    mimeType: mime || undefined,
    videoBitsPerSecond: 8_000_000,
  });
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };
  recorder.onstop = async () => {
    cleanup();
    if (cancelled || !chunks.length) return close();
    bar.classList.remove('live');
    statusEl.textContent = 'Guardando…';
    const blob = new Blob(chunks, { type: recorder.mimeType || mime || 'video/webm' });
    const buffer = await blob.arrayBuffer();
    await window.api.saveVideo(buffer, ext);
    close();
  };

  // Si el usuario corta la captura desde Windows
  stream.getVideoTracks()[0].addEventListener('ended', () => {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  });

  recorder.start(1000);
  startedAt = Date.now();
  bar.classList.add('live');
  stopBtn.disabled = false;
  statusEl.textContent = `Grabando 00:00 · ${ext.toUpperCase()}`;
  clockTimer = setInterval(() => {
    statusEl.textContent = `Grabando ${fmt(Date.now() - startedAt)} · ${ext.toUpperCase()}`;
  }, 250);
}

stopBtn.addEventListener('click', () => {
  if (recorder && recorder.state !== 'inactive') {
    stopBtn.disabled = true;
    recorder.stop();
  }
});

cancelBtn.addEventListener('click', () => {
  cancelled = true;
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  else close();
});

main();
