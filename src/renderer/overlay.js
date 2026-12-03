'use strict';

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const hint = document.getElementById('hint');
const ACCENT = '#ff5a36';

const img = new Image();
let start = null; // punto inicial en CSS px
let current = null;
let dragging = false;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function rectFromPoints(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function draw() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);
  if (img.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, w, h);

  ctx.fillStyle = 'rgba(8, 10, 14, 0.5)';
  if (!start || !current) {
    ctx.fillRect(0, 0, w, h);
    return;
  }
  const r = rectFromPoints(start, current);
  // Oscurecer todo excepto la selección
  ctx.fillRect(0, 0, w, r.y);
  ctx.fillRect(0, r.y + r.height, w, h - r.y - r.height);
  ctx.fillRect(0, r.y, r.x, r.height);
  ctx.fillRect(r.x + r.width, r.y, w - r.x - r.width, r.height);

  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 2;
  ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.width - 1, r.height - 1);

  // Etiqueta con el tamaño en píxeles reales
  const dpr = window.devicePixelRatio || 1;
  const label = `${Math.round(r.width * dpr)} × ${Math.round(r.height * dpr)}`;
  ctx.font = '12px Segoe UI, system-ui, sans-serif';
  const tw = ctx.measureText(label).width + 12;
  let lx = r.x;
  let ly = r.y - 24;
  if (ly < 4) ly = r.y + 6;
  if (lx + tw > w) lx = w - tw - 4;
  ctx.fillStyle = 'rgba(13, 15, 19, 0.9)';
  ctx.fillRect(lx, ly, tw, 20);
  ctx.fillStyle = '#fff';
  ctx.fillText(label, lx + 6, ly + 14);
}

function point(e) {
  return {
    x: Math.max(0, Math.min(e.clientX, window.innerWidth)),
    y: Math.max(0, Math.min(e.clientY, window.innerHeight)),
  };
}

window.addEventListener('mousedown', (e) => {
  if (e.button === 2) {
    window.api.overlayDone(null);
    return;
  }
  if (e.button !== 0) return;
  dragging = true;
  start = point(e);
  current = start;
  hint.style.opacity = '0';
  draw();
});

window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  current = point(e);
  draw();
});

window.addEventListener('mouseup', (e) => {
  if (!dragging || e.button !== 0) return;
  dragging = false;
  current = point(e);
  const r = rectFromPoints(start, current);
  if (r.width < 4 || r.height < 4) {
    // Clic sin arrastrar: reiniciar
    start = current = null;
    hint.style.opacity = '1';
    draw();
    return;
  }
  window.api.overlayDone({
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.round(r.width),
    height: Math.round(r.height),
  });
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.api.overlayDone(null);
});

window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('resize', resize);

(async () => {
  const init = await window.api.getInit();
  if (init && init.kind === 'video') {
    hint.innerHTML = 'Arrastrá para elegir el área a <b>grabar</b> · <b>Esc</b> para cancelar';
  }
  if (init && init.dataUrl) {
    img.onload = resize;
    img.src = init.dataUrl;
  } else {
    resize();
  }
})();
