'use strict';

const delaySel = document.getElementById('delay');
delaySel.value = localStorage.getItem('delay') || '0';
delaySel.addEventListener('change', () => localStorage.setItem('delay', delaySel.value));

document.querySelectorAll('.tile').forEach((btn) => {
  btn.addEventListener('click', () => {
    window.api.startCapture({
      kind: btn.dataset.kind,
      mode: btn.dataset.mode,
      delay: Number(delaySel.value) || 0,
    });
  });
});

document.getElementById('open').addEventListener('click', () => window.api.openImage());
