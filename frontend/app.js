'use strict';

const $ = (id) => document.getElementById(id);

// Siempre textContent (nunca innerHTML) para no inyectar HTML desde las respuestas
function setText(id, value) {
  $(id).textContent = (value === null || value === undefined) ? '—' : String(value);
}

function formatUptime(segundos) {
  const s = Math.floor(segundos);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h} h ${m} min ${s % 60} s`;
}

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function marcarEstado(clase, texto) {
  const badge = $('estado');
  badge.className = `badge ${clase}`;
  badge.textContent = texto;
}

async function cargarSalud() {
  try {
    const data = await getJSON('/api/health');
    marcarEstado(data.status === 'UP' ? 'badge-ok' : 'badge-error', data.status);
    setText('uptime', formatUptime(data.uptime));
    setText('timestamp', new Date(data.timestamp).toLocaleString('es-ES'));
  } catch (err) {
    marcarEstado('badge-error', 'DOWN');
    setText('uptime', '—');
    setText('timestamp', err.message);
  }
}

async function cargarInfo() {
  try {
    const data = await getJSON('/api/info');
    setText('modulo', data.modulo);
    setText('entorno', data.entorno);
    setText('hostname', data.hostname);
    setText('protocolo', data.protocolo_recibido);
    setText('ip', data.ip_cliente_propagada);
    setText('host', data.headers && data.headers.host);
    setText('xff', data.headers && data.headers['x-forwarded-for']);
    setText('xfp', data.headers && data.headers['x-forwarded-proto']);
  } catch (err) {
    setText('modulo', `Error: ${err.message}`);
  }
}

function refrescar() {
  marcarEstado('badge-wait', 'Comprobando…');
  cargarSalud();
  cargarInfo();
}

document.addEventListener('DOMContentLoaded', () => {
  $('btn-refrescar').addEventListener('click', refrescar);
  refrescar();
  setInterval(cargarSalud, 10000); // reconsulta la salud cada 10 s
});