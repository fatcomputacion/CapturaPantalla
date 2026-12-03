'use strict';

/* =========================================================================
 * Editor de capturas: numeración de pasos, flechas, recuadros, texto libre y
 * difuminado de datos privados. Exporta un PNG con la leyenda de los pasos.
 * Todas las coordenadas de los objetos están en píxeles de la imagen original.
 * ========================================================================= */

const COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#0a84ff', '#af52de', '#1d1d1f', '#ffffff'];
const SIZE_STEPS = [0.75, 1, 1.35, 1.8, 2.4];
const FONT = "'Segoe UI', system-ui, sans-serif";

const stage = document.getElementById('stage');
const wrap = document.getElementById('canvasWrap');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const textInput = document.getElementById('textInput');
const stepsEl = document.getElementById('steps');
const emptyEl = document.getElementById('empty');
const titleEl = document.getElementById('title');
const legendEl = document.getElementById('legend');
const sizeEl = document.getElementById('size');
const zoomLabel = document.getElementById('zoomLabel');
const toastEl = document.getElementById('toast');

const state = {
  img: null,
  scaleFactor: 1, // escala de la pantalla de origen (para dimensionar anotaciones)
  objects: [],
  selectedId: null,
  tool: 'marker',
  color: COLORS[0],
  hlColor: '#ffcc00', // color del resaltador (independiente del resto)
  lum: null, // luminancia de la imagen, para elegir cómo resaltar
  size: 2,
  zoom: 'fit', // 'fit' o número (1 = tamaño real en pantalla)
  undo: [],
  redo: [],
  nextId: 1,
};

let drag = null; // interacción en curso con el mouse
let editingText = null; // { obj, isNew }

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const unit = () => state.scaleFactor * SIZE_STEPS[state.size - 1];
const markers = () => state.objects.filter((o) => o.type === 'marker');
const byId = (id) => state.objects.find((o) => o.id === id);
const selected = () => byId(state.selectedId);

function displayScale() {
  // Píxeles CSS por píxel de imagen
  return canvas.getBoundingClientRect().width / canvas.width || 1;
}

function toImage(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) / r.width) * canvas.width,
    y: ((e.clientY - r.top) / r.height) * canvas.height,
  };
}

function normRect(o) {
  return {
    x: Math.min(o.x, o.x + o.w),
    y: Math.min(o.y, o.y + o.h),
    w: Math.abs(o.w),
    h: Math.abs(o.h),
  };
}

function distToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function contrastOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#1d1d1f' : '#ffffff';
}

function toast(html, ms = 2600) {
  toastEl.innerHTML = html;
  toastEl.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => toastEl.classList.remove('show'), ms);
}

// ---------------------------------------------------------------------------
// Historial (deshacer / rehacer)
// ---------------------------------------------------------------------------

function snapshot() {
  return JSON.stringify(state.objects);
}

function pushHistory() {
  state.undo.push(snapshot());
  if (state.undo.length > 200) state.undo.shift();
  state.redo = [];
  updateButtons();
}

function restore(json) {
  state.objects = JSON.parse(json);
  if (!selected()) state.selectedId = null;
  renderSteps();
  render();
  updateButtons();
}

function undo() {
  if (!state.undo.length) return;
  state.redo.push(snapshot());
  restore(state.undo.pop());
}

function redo() {
  if (!state.redo.length) return;
  state.undo.push(snapshot());
  restore(state.redo.pop());
}

function updateButtons() {
  document.getElementById('undo').disabled = !state.undo.length;
  document.getElementById('redo').disabled = !state.redo.length;
  document.getElementById('delete').disabled = !state.selectedId;
}

// ---------------------------------------------------------------------------
// Dibujo
// ---------------------------------------------------------------------------

function drawBlur(c, o) {
  const r = normRect(o);
  if (r.w < 1 || r.h < 1) return;
  const block = Math.max(Math.round(9 * state.scaleFactor), Math.round(Math.min(r.w, r.h) / 10));
  const sw = Math.max(1, Math.ceil(r.w / block));
  const sh = Math.max(1, Math.ceil(r.h / block));
  const tmp = drawBlur.tmp || (drawBlur.tmp = document.createElement('canvas'));
  tmp.width = sw;
  tmp.height = sh;
  const t = tmp.getContext('2d');
  t.imageSmoothingEnabled = true;
  t.imageSmoothingQuality = 'high';
  t.drawImage(state.img, r.x, r.y, r.w, r.h, 0, 0, sw, sh);
  c.save();
  c.imageSmoothingEnabled = false;
  c.drawImage(tmp, 0, 0, sw, sh, r.x, r.y, r.w, r.h);
  c.restore();
}

/** Luminancia promedio (0-255) de una zona de la imagen original. */
function regionLuma(r) {
  const L = state.lum;
  if (!L) return 255;
  const W = canvas.width;
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(W, Math.ceil(r.x + r.w));
  const y1 = Math.min(canvas.height, Math.ceil(r.y + r.h));
  const step = Math.max(1, Math.round(Math.sqrt(((x1 - x0) * (y1 - y0)) / 2500)));
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      sum += L[y * W + x];
      n++;
    }
  }
  return n ? sum / n : 255;
}

function drawHighlight(c, o) {
  const r = normRect(o);
  if (r.w < 1 || r.h < 1) return;
  // Fondo claro: "multiplicar" como un marcador real (el texto oscuro queda nítido).
  // Fondo oscuro: tinte translúcido para que el texto claro siga legible.
  const light = (o.light ?? regionLuma(r) > 110);
  c.save();
  c.beginPath();
  c.roundRect(r.x, r.y, r.w, r.h, Math.min(r.h * 0.18, 6 * state.scaleFactor));
  c.fillStyle = o.color;
  if (light) {
    c.globalCompositeOperation = 'multiply';
    c.globalAlpha = 0.85;
    c.fill();
  } else {
    c.clip();
    c.globalAlpha = 0.5;
    c.fill();
    // Recuperar los píxeles claros (el texto) por encima del tinte
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'lighten';
    c.drawImage(state.img, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  }
  c.restore();
}

function drawRect(c, o) {
  const r = normRect(o);
  const rad = Math.min(o.lw * 1.5, r.w / 2, r.h / 2);
  c.save();
  c.lineWidth = o.lw;
  c.strokeStyle = o.color;
  c.shadowColor = 'rgba(0,0,0,0.35)';
  c.shadowBlur = o.lw * 1.2;
  c.beginPath();
  c.roundRect(r.x, r.y, r.w, r.h, rad);
  c.stroke();
  c.restore();
}

function drawArrow(c, o) {
  const ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
  const len = Math.hypot(o.x2 - o.x1, o.y2 - o.y1);
  const head = Math.min(Math.max(o.lw * 4, 12), len * 0.6);
  const bx = o.x2 - Math.cos(ang) * head * 0.85;
  const by = o.y2 - Math.sin(ang) * head * 0.85;
  c.save();
  c.strokeStyle = o.color;
  c.fillStyle = o.color;
  c.lineWidth = o.lw;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.shadowColor = 'rgba(0,0,0,0.35)';
  c.shadowBlur = o.lw * 1.2;
  c.beginPath();
  c.moveTo(o.x1, o.y1);
  c.lineTo(bx, by);
  c.stroke();
  c.beginPath();
  c.moveTo(o.x2, o.y2);
  c.lineTo(o.x2 - head * Math.cos(ang - 0.45), o.y2 - head * Math.sin(ang - 0.45));
  c.lineTo(o.x2 - head * Math.cos(ang + 0.45), o.y2 - head * Math.sin(ang + 0.45));
  c.closePath();
  c.fill();
  c.restore();
}

function textMetrics(c, o) {
  c.font = `600 ${o.size}px ${FONT}`;
  const lines = String(o.text).split('\n');
  const lh = o.size * 1.2;
  const w = Math.max(...lines.map((l) => c.measureText(l).width), o.size * 0.5);
  return { lines, lh, w, h: lines.length * lh };
}

function drawText(c, o) {
  const m = textMetrics(c, o);
  c.save();
  c.font = `600 ${o.size}px ${FONT}`;
  c.textBaseline = 'top';
  c.lineJoin = 'round';
  c.lineWidth = Math.max(2, o.size / 5);
  c.strokeStyle = contrastOn(o.color) === '#ffffff' ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.85)';
  c.fillStyle = o.color;
  m.lines.forEach((line, i) => {
    const y = o.y + i * m.lh + o.size * 0.08;
    c.strokeText(line, o.x, y);
    c.fillText(line, o.x, y);
  });
  c.restore();
}

function drawMarker(c, o, n) {
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.4)';
  c.shadowBlur = o.r * 0.5;
  c.shadowOffsetY = o.r * 0.1;
  c.beginPath();
  c.arc(o.x, o.y, o.r, 0, Math.PI * 2);
  c.fillStyle = o.color;
  c.fill();
  c.shadowColor = 'transparent';
  c.lineWidth = Math.max(2, o.r * 0.16);
  c.strokeStyle = o.color === '#ffffff' ? '#1d1d1f' : '#ffffff';
  c.stroke();
  c.fillStyle = contrastOn(o.color);
  c.font = `700 ${Math.round(o.r * (n > 9 ? 1.0 : 1.2))}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(String(n), o.x, o.y + o.r * 0.06);
  c.restore();
}

/** Dibuja la imagen con todas las anotaciones (sin controles de selección). */
function drawScene(c) {
  c.drawImage(state.img, 0, 0);
  // Difuminados primero: nunca tapan otras anotaciones
  state.objects.filter((o) => o.type === 'blur').forEach((o) => drawBlur(c, o));
  state.objects.filter((o) => o.type === 'highlight').forEach((o) => drawHighlight(c, o));
  state.objects.forEach((o) => {
    if (o === (editingText && editingText.obj)) return;
    if (o.type === 'rect') drawRect(c, o);
    else if (o.type === 'arrow') drawArrow(c, o);
    else if (o.type === 'text') drawText(c, o);
  });
  markers().forEach((o, i) => drawMarker(c, o, i + 1));
}

function handlesFor(o) {
  if (!o) return [];
  if (o.type === 'arrow') {
    return [
      { key: 'p1', x: o.x1, y: o.y1 },
      { key: 'p2', x: o.x2, y: o.y2 },
    ];
  }
  if (o.type === 'rect' || o.type === 'blur' || o.type === 'highlight') {
    const r = normRect(o);
    return [
      { key: 'nw', x: r.x, y: r.y },
      { key: 'ne', x: r.x + r.w, y: r.y },
      { key: 'sw', x: r.x, y: r.y + r.h },
      { key: 'se', x: r.x + r.w, y: r.y + r.h },
    ];
  }
  return [];
}

function bounds(o) {
  if (o.type === 'marker') return { x: o.x - o.r, y: o.y - o.r, w: o.r * 2, h: o.r * 2 };
  if (o.type === 'arrow') {
    return {
      x: Math.min(o.x1, o.x2),
      y: Math.min(o.y1, o.y2),
      w: Math.abs(o.x2 - o.x1),
      h: Math.abs(o.y2 - o.y1),
    };
  }
  if (o.type === 'text') {
    const m = textMetrics(ctx, o);
    return { x: o.x, y: o.y, w: m.w, h: m.h };
  }
  return normRect(o);
}

function render() {
  if (!state.img) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawScene(ctx);

  const o = selected();
  if (o) {
    const px = 1 / displayScale(); // 1 px de pantalla en px de imagen
    const b = bounds(o);
    const pad = 4 * px;
    ctx.save();
    ctx.setLineDash([5 * px, 4 * px]);
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = '#0a84ff';
    if (o.type !== 'arrow') ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    ctx.setLineDash([]);
    handlesFor(o).forEach((h) => {
      const s = 9 * px;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0a84ff';
      ctx.lineWidth = 1.5 * px;
      ctx.fillRect(h.x - s / 2, h.y - s / 2, s, s);
      ctx.strokeRect(h.x - s / 2, h.y - s / 2, s, s);
    });
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// Selección (hit test)
// ---------------------------------------------------------------------------

function hitTest(p) {
  const px = 1 / displayScale();
  const tol = 7 * px;
  const order = [
    ...markers().slice().reverse(),
    ...state.objects.filter((o) => o.type === 'text').reverse(),
    ...state.objects.filter((o) => o.type === 'arrow').reverse(),
    ...state.objects.filter((o) => o.type === 'rect').reverse(),
    ...state.objects.filter((o) => o.type === 'highlight').reverse(),
    ...state.objects.filter((o) => o.type === 'blur').reverse(),
  ];
  for (const o of order) {
    if (o.type === 'marker' && Math.hypot(p.x - o.x, p.y - o.y) <= o.r + tol) return o;
    if (o.type === 'arrow' && distToSegment(p, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }) <= o.lw + tol) return o;
    if (o.type === 'text' || o.type === 'blur' || o.type === 'highlight') {
      const b = bounds(o);
      if (p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol) return o;
    }
    if (o.type === 'rect') {
      const r = normRect(o);
      const t = o.lw / 2 + tol;
      const inOuter = p.x >= r.x - t && p.x <= r.x + r.w + t && p.y >= r.y - t && p.y <= r.y + r.h + t;
      const inInner = p.x > r.x + t && p.x < r.x + r.w - t && p.y > r.y + t && p.y < r.y + r.h - t;
      if (inOuter && !inInner) return o;
    }
  }
  return null;
}

function hitHandle(p) {
  const o = selected();
  if (!o) return null;
  const tol = 8 / displayScale();
  return handlesFor(o).find((h) => Math.abs(p.x - h.x) <= tol && Math.abs(p.y - h.y) <= tol) || null;
}

function select(id) {
  state.selectedId = id;
  showActiveSwatch();
  updateButtons();
  stepsEl.querySelectorAll('.step').forEach((li) => li.classList.toggle('selected', li.dataset.id === String(id)));
  render();
}

// ---------------------------------------------------------------------------
// Interacción con el mouse
// ---------------------------------------------------------------------------

function newObject(type, p) {
  const u = unit();
  const base = { id: state.nextId++, type, color: state.color };
  switch (type) {
    case 'marker':
      return { ...base, x: p.x, y: p.y, r: Math.round(15 * u), text: '' };
    case 'arrow':
      return { ...base, x1: p.x, y1: p.y, x2: p.x, y2: p.y, lw: Math.max(2, Math.round(4 * u)) };
    case 'rect':
      return { ...base, x: p.x, y: p.y, w: 0, h: 0, lw: Math.max(2, Math.round(3.5 * u)) };
    case 'highlight':
      return { ...base, color: state.hlColor, x: p.x, y: p.y, w: 0, h: 0 };
    case 'blur':
      return { ...base, x: p.x, y: p.y, w: 0, h: 0 };
    case 'text':
      return { ...base, x: p.x, y: p.y, size: Math.round(22 * u), text: '' };
    default:
      return null;
  }
}

canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !state.img) return;
  if (editingText) {
    commitText();
    return;
  }
  const p = toImage(e);

  // Arrastrar un control de la selección actual (con cualquier herramienta)
  const h = hitHandle(p);
  if (h) {
    const o = selected();
    let anchor = null;
    if (o.type === 'rect' || o.type === 'blur' || o.type === 'highlight') {
      const r = normRect(o);
      anchor = {
        x: h.key.includes('w') ? r.x + r.w : r.x,
        y: h.key.includes('n') ? r.y + r.h : r.y,
      };
    }
    drag = { mode: 'handle', key: h.key, obj: o, anchor, before: snapshot() };
    return;
  }

  if (state.tool === 'select') {
    const o = hitTest(p);
    select(o ? o.id : null);
    if (o) {
      drag = { mode: 'move', obj: o, last: p, moved: false, before: snapshot() };
    }
    return;
  }

  if (state.tool === 'marker') {
    // Clic sobre un número existente: moverlo en lugar de crear otro
    const hit = hitTest(p);
    if (hit && hit.type === 'marker') {
      select(hit.id);
      drag = { mode: 'move', obj: hit, last: p, moved: false, before: snapshot() };
      return;
    }
    pushHistory();
    const o = newObject('marker', p);
    state.objects.push(o);
    renderSteps();
    select(o.id);
    focusStep(o.id);
    return;
  }

  if (state.tool === 'text') {
    const hit = hitTest(p);
    if (hit && hit.type === 'text') {
      select(hit.id);
      startTextEdit(hit, false);
      return;
    }
    const o = newObject('text', p);
    o.y -= o.size * 0.6;
    startTextEdit(o, true);
    return;
  }

  // Herramientas de arrastre: flecha, recuadro, difuminado
  const o = newObject(state.tool, p);
  if (!o) return;
  drag = { mode: 'create', obj: o, start: p, before: snapshot() };
  state.objects.push(o);
  select(o.id);
});

window.addEventListener('mousemove', (e) => {
  if (!drag) {
    if (state.img && state.tool === 'select' && e.target === canvas) {
      const p = toImage(e);
      canvas.style.cursor = hitHandle(p) ? 'nwse-resize' : hitTest(p) ? 'move' : 'default';
    }
    return;
  }
  const p = toImage(e);
  const o = drag.obj;

  if (drag.mode === 'create') {
    if (o.type === 'arrow') {
      o.x2 = p.x;
      o.y2 = p.y;
    } else {
      o.w = p.x - o.x;
      o.h = p.y - o.y;
    }
  } else if (drag.mode === 'move') {
    const dx = p.x - drag.last.x;
    const dy = p.y - drag.last.y;
    drag.last = p;
    if (dx || dy) drag.moved = true;
    if (o.type === 'arrow') {
      o.x1 += dx;
      o.y1 += dy;
      o.x2 += dx;
      o.y2 += dy;
    } else {
      o.x += dx;
      o.y += dy;
    }
  } else if (drag.mode === 'handle') {
    if (o.type === 'arrow') {
      if (drag.key === 'p1') {
        o.x1 = p.x;
        o.y1 = p.y;
      } else {
        o.x2 = p.x;
        o.y2 = p.y;
      }
    } else {
      // La esquina opuesta queda fija; el rectángulo se arma entre ella y el mouse
      const a = drag.anchor;
      Object.assign(o, normRect({ x: a.x, y: a.y, w: p.x - a.x, h: p.y - a.y }));
    }
  }
  render();
});

window.addEventListener('mouseup', () => {
  if (!drag) return;
  const { mode, obj, before } = drag;
  drag = null;

  if (mode === 'create') {
    const tooSmall =
      obj.type === 'arrow'
        ? Math.hypot(obj.x2 - obj.x1, obj.y2 - obj.y1) < 6 / displayScale()
        : Math.abs(obj.w) < 4 / displayScale() || Math.abs(obj.h) < 4 / displayScale();
    if (tooSmall) {
      state.objects = state.objects.filter((o) => o !== obj);
      select(null);
      return;
    }
    if (obj.type !== 'arrow') Object.assign(obj, normRect(obj));
    if (obj.type === 'highlight') obj.light = regionLuma(obj) > 110;
    state.undo.push(before);
    state.redo = [];
    updateButtons();
  } else if (before && snapshot() !== before) {
    // Mover o redimensionar: guardar en el historial solo si cambió algo
    state.undo.push(before);
    state.redo = [];
    updateButtons();
  }
  render();
});

canvas.addEventListener('dblclick', (e) => {
  const o = hitTest(toImage(e));
  if (!o) return;
  if (o.type === 'text') startTextEdit(o, false);
  else if (o.type === 'marker') focusStep(o.id);
});

// ---------------------------------------------------------------------------
// Texto libre
// ---------------------------------------------------------------------------

function startTextEdit(obj, isNew) {
  editingText = { obj, isNew, before: snapshot() };
  const s = displayScale();
  textInput.hidden = false;
  textInput.value = obj.text;
  textInput.style.left = `${obj.x * s}px`;
  textInput.style.top = `${obj.y * s}px`;
  textInput.style.fontSize = `${obj.size * s}px`;
  textInput.style.color = obj.color;
  autosizeText();
  render();
  setTimeout(() => textInput.focus(), 0);
}

function autosizeText() {
  textInput.style.width = '0px';
  textInput.style.height = '0px';
  textInput.style.width = `${textInput.scrollWidth + 12}px`;
  textInput.style.height = `${textInput.scrollHeight + 2}px`;
}

function commitText(cancel = false) {
  if (!editingText) return;
  const { obj, isNew, before } = editingText;
  editingText = null;
  textInput.hidden = true;
  const value = textInput.value.replace(/\s+$/, '');
  if (cancel) {
    render();
    return;
  }
  if (!value) {
    if (!isNew) {
      state.undo.push(before);
      state.redo = [];
      state.objects = state.objects.filter((o) => o !== obj);
      select(null);
    }
    render();
    updateButtons();
    return;
  }
  if (value !== obj.text || isNew) {
    state.undo.push(before);
    state.redo = [];
    obj.text = value;
    if (isNew) state.objects.push(obj);
    select(obj.id);
  }
  updateButtons();
  render();
}

textInput.addEventListener('input', autosizeText);
textInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') commitText(true);
  else if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    commitText();
  }
});
textInput.addEventListener('blur', () => commitText());

// ---------------------------------------------------------------------------
// Panel de pasos
// ---------------------------------------------------------------------------

const ICON_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>';
const ICON_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
const ICON_DEL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';

function renderSteps() {
  const list = markers();
  stepsEl.innerHTML = '';
  emptyEl.hidden = list.length > 0;
  list.forEach((m, i) => {
    const li = document.createElement('li');
    li.className = 'step' + (m.id === state.selectedId ? ' selected' : '');
    li.dataset.id = String(m.id);

    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = String(i + 1);
    badge.style.background = m.color;
    badge.style.color = contrastOn(m.color);
    badge.title = 'Seleccionar en la imagen';
    badge.addEventListener('click', () => select(m.id));

    const ta = document.createElement('textarea');
    ta.placeholder = `Explicación del paso ${i + 1}…`;
    ta.value = m.text;
    let before = null;
    ta.addEventListener('focus', () => {
      before = snapshot();
      select(m.id);
    });
    ta.addEventListener('input', () => {
      m.text = ta.value;
    });
    ta.addEventListener('change', () => {
      if (before && before !== snapshot()) {
        state.undo.push(before);
        state.redo = [];
        updateButtons();
      }
      before = snapshot();
    });

    const actions = document.createElement('div');
    actions.className = 'step-actions';
    const up = document.createElement('button');
    up.innerHTML = ICON_UP;
    up.title = 'Subir';
    up.disabled = i === 0;
    up.addEventListener('click', () => moveMarker(m.id, -1));
    const down = document.createElement('button');
    down.innerHTML = ICON_DOWN;
    down.title = 'Bajar';
    down.disabled = i === list.length - 1;
    down.addEventListener('click', () => moveMarker(m.id, 1));
    const del = document.createElement('button');
    del.innerHTML = ICON_DEL;
    del.title = 'Eliminar paso';
    del.addEventListener('click', () => removeObject(m.id));
    actions.append(up, down, del);

    li.append(badge, ta, actions);
    stepsEl.append(li);
  });
}

function focusStep(id) {
  const ta = stepsEl.querySelector(`.step[data-id="${id}"] textarea`);
  if (ta) {
    ta.scrollIntoView({ block: 'nearest' });
    ta.focus();
  }
}

/** Cambia el orden (y por lo tanto el número) de un paso. */
function moveMarker(id, dir) {
  const list = markers();
  const i = list.findIndex((m) => m.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  pushHistory();
  const a = state.objects.indexOf(list[i]);
  const b = state.objects.indexOf(list[j]);
  [state.objects[a], state.objects[b]] = [state.objects[b], state.objects[a]];
  renderSteps();
  render();
}

function removeObject(id) {
  if (!byId(id)) return;
  pushHistory();
  state.objects = state.objects.filter((o) => o.id !== id);
  if (state.selectedId === id) state.selectedId = null;
  renderSteps();
  render();
  updateButtons();
}

// ---------------------------------------------------------------------------
// Barra de herramientas
// ---------------------------------------------------------------------------

function setTool(tool) {
  if (editingText) commitText();
  state.tool = tool;
  stage.dataset.tool = tool;
  canvas.style.cursor = '';
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  showActiveSwatch();
}

document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

const swatchesEl = document.getElementById('swatches');
COLORS.forEach((c) => {
  const b = document.createElement('button');
  b.className = 'swatch';
  b.style.background = c;
  b.title = c;
  b.addEventListener('click', () => setColor(c));
  swatchesEl.append(b);
});

/** El resaltador tiene su propio color (amarillo por defecto). */
function editingHighlight() {
  const o = selected();
  return o ? o.type === 'highlight' : state.tool === 'highlight';
}

function showActiveSwatch() {
  const c = editingHighlight() ? state.hlColor : state.color;
  swatchesEl.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('active', s.title === c));
}

function setColor(c) {
  if (editingHighlight()) {
    state.hlColor = c;
    localStorage.setItem('hlColor', c);
  } else {
    state.color = c;
    localStorage.setItem('color', c);
  }
  showActiveSwatch();
  const o = selected();
  if (o && o.type !== 'blur' && o.color !== c) {
    pushHistory();
    o.color = c;
    if (o.type === 'marker') renderSteps();
    render();
  }
}

sizeEl.addEventListener('input', () => {
  state.size = Number(sizeEl.value);
  localStorage.setItem('size', sizeEl.value);
  const o = selected();
  if (!o) return;
  const u = unit();
  if (!sizeEl.dataset.pushed) {
    pushHistory();
    sizeEl.dataset.pushed = '1';
  }
  if (o.type === 'marker') o.r = Math.round(15 * u);
  else if (o.type === 'arrow') o.lw = Math.max(2, Math.round(4 * u));
  else if (o.type === 'rect') o.lw = Math.max(2, Math.round(3.5 * u));
  else if (o.type === 'text') o.size = Math.round(22 * u);
  render();
});
sizeEl.addEventListener('change', () => delete sizeEl.dataset.pushed);

document.getElementById('undo').addEventListener('click', undo);
document.getElementById('redo').addEventListener('click', redo);
document.getElementById('delete').addEventListener('click', () => state.selectedId && removeObject(state.selectedId));
document.getElementById('zoomFit').addEventListener('click', () => setZoom('fit'));
document.getElementById('zoom100').addEventListener('click', () => setZoom(1));
document.getElementById('save').addEventListener('click', save);
document.getElementById('copy').addEventListener('click', copy);

// ---------------------------------------------------------------------------
// Zoom
// ---------------------------------------------------------------------------

function fitZoom() {
  const dpr = window.devicePixelRatio || 1;
  const availW = stage.clientWidth - 48;
  const availH = stage.clientHeight - 48;
  const natW = canvas.width / dpr;
  const natH = canvas.height / dpr;
  return Math.min(1, availW / natW, availH / natH);
}

function setZoom(z) {
  if (!state.img) return;
  state.zoom = z;
  const dpr = window.devicePixelRatio || 1;
  const eff = z === 'fit' ? fitZoom() : z;
  canvas.style.width = `${(canvas.width / dpr) * eff}px`;
  canvas.style.height = `${(canvas.height / dpr) * eff}px`;
  zoomLabel.textContent = `${Math.round(eff * 100)}%`;
  render();
}

window.addEventListener('resize', () => state.zoom === 'fit' && setZoom('fit'));

stage.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const cur = state.zoom === 'fit' ? fitZoom() : state.zoom;
    const next = Math.min(4, Math.max(0.1, cur * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    setZoom(next);
  },
  { passive: false }
);

// ---------------------------------------------------------------------------
// Exportación (PNG con leyenda)
// ---------------------------------------------------------------------------

function wrapLines(c, text, maxW) {
  const out = [];
  String(text)
    .split('\n')
    .forEach((para) => {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) {
        out.push('');
        return;
      }
      let line = '';
      words.forEach((w) => {
        const test = line ? `${line} ${w}` : w;
        if (c.measureText(test).width <= maxW || !line) {
          line = test;
        } else {
          out.push(line);
          line = w;
        }
        // Palabras larguísimas: cortar por caracteres
        while (c.measureText(line).width > maxW && line.length > 1) {
          let k = line.length - 1;
          while (k > 1 && c.measureText(line.slice(0, k)).width > maxW) k--;
          out.push(line.slice(0, k));
          line = line.slice(k);
        }
      });
      if (line) out.push(line);
    });
  return out;
}

function buildExport() {
  const img = state.img;
  const sf = state.scaleFactor;
  const title = titleEl.value.trim();
  const steps = legendEl.checked ? markers() : [];
  const withExtras = Boolean(title) || steps.length > 0;

  // Imagen anotada
  const annotated = document.createElement('canvas');
  annotated.width = img.naturalWidth;
  annotated.height = img.naturalHeight;
  drawScene(annotated.getContext('2d'));
  if (!withExtras) return annotated;

  const W = Math.max(img.naturalWidth, Math.round(760 * sf));
  const pad = Math.round(28 * sf);
  const fs = Math.round(Math.min(Math.max(W / 62, 15 * sf), 24 * sf));
  const titleFs = Math.round(fs * 1.45);
  const r = Math.round(fs * 0.85);
  const textX = r * 2 + Math.round(fs * 0.7); // relativo al borde izquierdo del contenido
  const textW = W - textX;
  const lh = Math.round(fs * 1.4);

  const m = document.createElement('canvas').getContext('2d');
  m.font = `400 ${fs}px ${FONT}`;
  const wrapped = steps.map((s) => wrapLines(m, s.text.trim() || '—', textW));
  m.font = `700 ${titleFs}px ${FONT}`;
  const titleLines = title ? wrapLines(m, title, W) : [];

  let H = pad;
  if (titleLines.length) H += titleLines.length * Math.round(titleFs * 1.3) + Math.round(fs * 0.9);
  const imgY = H;
  H += img.naturalHeight;
  if (steps.length) {
    H += pad;
    wrapped.forEach((lines) => {
      H += Math.max(r * 2, lines.length * lh) + Math.round(fs * 0.75);
    });
    H -= Math.round(fs * 0.75);
  }
  H += pad;

  const out = document.createElement('canvas');
  out.width = W + pad * 2;
  const fullW = out.width;
  out.height = H;
  const c = out.getContext('2d');
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, fullW, H);

  const ox = pad; // borde izquierdo del contenido
  c.fillStyle = '#1d2027';
  c.textBaseline = 'top';

  let y = pad;
  if (titleLines.length) {
    c.font = `700 ${titleFs}px ${FONT}`;
    titleLines.forEach((line) => {
      c.fillText(line, ox, y);
      y += Math.round(titleFs * 1.3);
    });
  }

  const ix = Math.round((fullW - img.naturalWidth) / 2);
  c.drawImage(annotated, ix, imgY);
  c.strokeStyle = '#d5d9e0';
  c.lineWidth = Math.max(1, Math.round(sf));
  c.strokeRect(ix - 0.5, imgY - 0.5, img.naturalWidth + 1, img.naturalHeight + 1);

  y = imgY + img.naturalHeight + pad;
  steps.forEach((s, i) => {
    const lines = wrapped[i];
    const blockH = Math.max(r * 2, lines.length * lh);
    // Círculo con el número
    const cx = ox + r;
    const cy = y + r;
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fillStyle = s.color;
    c.fill();
    if (s.color === '#ffffff') {
      c.strokeStyle = '#1d1d1f';
      c.lineWidth = Math.max(1, r * 0.12);
      c.stroke();
    }
    c.fillStyle = contrastOn(s.color);
    c.font = `700 ${Math.round(r * (i + 1 > 9 ? 0.95 : 1.15))}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(i + 1), cx, cy + r * 0.06);
    // Texto
    c.textAlign = 'left';
    c.textBaseline = 'top';
    c.font = `400 ${fs}px ${FONT}`;
    c.fillStyle = s.text.trim() ? '#1d2027' : '#9aa1b1';
    const textTop = y + Math.max(0, (r * 2 - lh) / 2) + (lh - fs) / 2;
    lines.forEach((line, k) => c.fillText(line, ox + textX, textTop + k * lh));
    y += blockH + Math.round(fs * 0.75);
  });

  return out;
}

async function save() {
  if (editingText) commitText();
  const dataUrl = buildExport().toDataURL('image/png');
  const file = await window.api.saveImage(dataUrl);
  if (file) {
    toast(`Guardado <a id="reveal">Mostrar en carpeta</a>`, 5000);
    document.getElementById('reveal').addEventListener('click', () => window.api.revealFile(file));
  }
}

async function copy() {
  if (editingText) commitText();
  await window.api.copyImage(buildExport().toDataURL('image/png'));
  toast('Imagen copiada al portapapeles');
}

// ---------------------------------------------------------------------------
// Teclado
// ---------------------------------------------------------------------------

window.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement && document.activeElement.tagName);
  const k = e.key.toLowerCase();

  if (e.ctrlKey && k === 's') {
    e.preventDefault();
    save();
    return;
  }
  if (e.ctrlKey && e.shiftKey && k === 'c') {
    e.preventDefault();
    copy();
    return;
  }
  if (typing) {
    if (e.key === 'Escape') document.activeElement.blur();
    return;
  }
  if (e.ctrlKey && k === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if (e.ctrlKey && k === 'y') {
    e.preventDefault();
    redo();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (state.selectedId) removeObject(state.selectedId);
  } else if (e.key === 'Escape') {
    select(null);
  } else if (!e.ctrlKey && !e.altKey) {
    const map = { v: 'select', n: 'marker', a: 'arrow', r: 'rect', h: 'highlight', t: 'text', b: 'blur' };
    if (map[k]) setTool(map[k]);
  }
});

// ---------------------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------------------

(async () => {
  const init = await window.api.getInit();
  if (!init) return;
  state.scaleFactor = init.scaleFactor || 1;
  if (init.localExt) {
    const ext = document.createElement('script');
    ext.src = 'local/editor-ext.js';
    document.body.append(ext);
  }
  const savedSize = Number(localStorage.getItem('size'));
  if (savedSize >= 1 && savedSize <= 5) state.size = savedSize;
  sizeEl.value = String(state.size);
  state.hlColor = localStorage.getItem('hlColor') || state.hlColor;
  setColor(localStorage.getItem('color') || COLORS[0]);
  setTool('marker');

  const img = new Image();
  img.onload = () => {
    state.img = img;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    // Mapa de luminancia de la imagen original (lo usa el resaltador)
    const tmp = document.createElement('canvas');
    tmp.width = img.naturalWidth;
    tmp.height = img.naturalHeight;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.drawImage(img, 0, 0);
    const px = tctx.getImageData(0, 0, tmp.width, tmp.height).data;
    state.lum = new Uint8Array(tmp.width * tmp.height);
    for (let i = 0, j = 0; j < state.lum.length; i += 4, j++) {
      state.lum[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    }
    document.title = `Editor de captura · ${img.naturalWidth} × ${img.naturalHeight}`;
    renderSteps();
    updateButtons();
    setZoom('fit');
  };
  img.src = init.dataUrl;
})();
