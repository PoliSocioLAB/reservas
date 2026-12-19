import test from 'node:test';
import assert from 'node:assert/strict';
import { createPendingCounter, createPendingSound } from '../web/pending-counter.js';

test('Recuento privado, avisos de nuevas solicitudes y protección del cambio de sesión', async t => {
  globalThis.document = { hidden: false };
  let reduced = false;
  globalThis.matchMedia = () => ({ matches: reduced });
  let calls = 0;
  let animations = 0;
  let arrivals = 0;
  let latest = '2026-12-13T10:00:00Z';
  let next = 1;
  const badge = { hidden: true, animate: () => animations++ };
  const label = {};
  const counter = createPendingCounter({ badge, label, onArrival: () => arrivals++, getPending: async () => {
    calls++;
    const count = await next;
    return count === null ? null : { count, latest: count ? latest : null };
  } });
  t.after(() => {
    counter.setEnabled(false);
    delete globalThis.document;
    delete globalThis.matchMedia;
  });
  await counter.refresh();
  assert.equal(calls, 0);
  await counter.setEnabled(true);
  assert.equal(label.textContent, '1 solicitud pendiente');
  assert.equal(badge.hidden, false);
  await counter.refresh();
  assert.equal(animations, 1);
  assert.equal(arrivals, 0);
  latest = '2026-12-13T10:01:00Z';
  next = 12;
  await counter.refresh();
  assert.equal(badge.textContent, '12');
  assert.equal(label.textContent, '12 solicitudes pendientes');
  assert.equal(animations, 2);
  assert.equal(arrivals, 1);
  next = 3;
  await counter.refresh();
  assert.equal(animations, 2);
  next = 0;
  await counter.refresh();
  assert.equal(badge.hidden, true);
  document.hidden = true;
  await counter.refresh();
  assert.equal(calls, 5);
  document.hidden = false;
  reduced = true;
  next = 2;
  await counter.refresh();
  assert.equal(animations, 2);
  assert.equal(badge.textContent, '2');
  latest = '2026-12-13T10:02:00Z';
  await counter.refresh();
  assert.equal(arrivals, 2, 'Se detecta un alta incluso si el total sigue en dos');
  await counter.refresh();
  assert.equal(arrivals, 2);
  next = null;
  await counter.refresh();
  assert.equal(badge.hidden, true);
  next = 2;
  await counter.refresh();
  assert.equal(arrivals, 2, 'Recuperar la conexión no duplica el aviso');
  let resolve;
  next = new Promise(done => { resolve = done; });
  const pending = counter.refresh();
  await counter.setEnabled(false);
  resolve(8);
  await pending;
  assert.equal(badge.hidden, true);
  assert.equal(label.textContent, '');
});

test('Activar el sonido de solicitudes reproduce una prueba al momento y respeta silencio', async t => {
  const storage = new Map();
  const docListeners = new Map();
  const playedFreqs = [];
  let initialState = 'suspended';
  let resolveResume = null;
  let resumeCalls = 0;

  class FakeAudioContext {
    constructor() {
      this.state = initialState;
      this.currentTime = 1;
      this.destination = {};
    }
    resume() {
      resumeCalls++;
      return new Promise(done => {
        resolveResume = () => {
          this.state = 'running';
          done();
        };
      });
    }
    createOscillator() {
      const osc = {
        frequency: { value: 0 },
        connect(node) { return node; },
        start() { playedFreqs.push(this.frequency.value); },
        stop() {},
      };
      return osc;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect(node) { return node; },
      };
    }
    close() {
      this.state = 'closed';
      return Promise.resolve();
    }
  }

  globalThis.localStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
  };
  globalThis.AudioContext = FakeAudioContext;
  globalThis.window = { AudioContext: FakeAudioContext };
  globalThis.document = {
    addEventListener(type, fn) {
      docListeners.set(type, fn);
    },
  };

  let clickHandler = null;
  const attrs = new Map();
  const button = {
    hidden: true,
    setAttribute(k, v) { attrs.set(k, v); },
    addEventListener(type, fn) { if (type === 'click') clickHandler = fn; },
  };

  t.after(() => {
    delete globalThis.localStorage;
    delete globalThis.AudioContext;
    delete globalThis.window;
    delete globalThis.document;
  });

  const sound = createPendingSound(button);
  sound.setStaff(true);
  assert.equal(button.hidden, false);
  assert.equal(attrs.get('aria-pressed'), 'true');

  // Un clic pasivo en el documento solo desbloquea el audio, no reproduce prueba.
  docListeners.get('click')({ type: 'click' });
  assert.equal(resumeCalls, 1);
  resolveResume();
  await Promise.resolve();
  assert.deepEqual(playedFreqs, []);

  // Desactivar (ON -> OFF) no reproduce sonido.
  clickHandler();
  assert.equal(attrs.get('aria-pressed'), 'false');
  assert.equal(storage.get('polisociolab-pending-sound'), 'off');
  assert.deepEqual(playedFreqs, []);

  // Volver a activar (OFF -> ON) reproduce la muestra de 2 notas inmediatamente.
  clickHandler();
  assert.equal(attrs.get('aria-pressed'), 'true');
  assert.equal(storage.get('polisociolab-pending-sound'), 'on');
  assert.deepEqual(playedFreqs, [659.25, 880]);

  // Si empieza silenciado y el AudioContext arranca suspendido, suena en cuanto resume().
  sound.setStaff(false);
  storage.set('polisociolab-pending-sound', 'off');
  playedFreqs.length = 0;
  resumeCalls = 0;
  initialState = 'suspended';

  const sound2 = createPendingSound(button);
  sound2.setStaff(true);
  assert.equal(attrs.get('aria-pressed'), 'false');

  clickHandler();
  assert.equal(resumeCalls, 1);
  assert.deepEqual(playedFreqs, []);
  resolveResume();
  await Promise.resolve();
  assert.deepEqual(playedFreqs, [659.25, 880]);

  // Si se silencia de nuevo antes de que termine resume(), no suena.
  sound2.setStaff(false);
  storage.set('polisociolab-pending-sound', 'off');
  playedFreqs.length = 0;
  const sound3 = createPendingSound(button);
  sound3.setStaff(true);
  clickHandler(); // ON -> lanza resume()
  clickHandler(); // OFF inmediatamente
  resolveResume();
  await Promise.resolve();
  assert.deepEqual(playedFreqs, []);
});
