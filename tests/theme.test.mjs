import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const themeSource = fs.readFileSync(path.join(root, 'web/theme.js'), 'utf8');

function createHarness({ systemDark = false, initialStored = null, throwStorage = false } = {}) {
  const store = new Map();
  if (initialStored !== null) store.set('polisociolab-color-scheme', initialStored);

  const colorSchemeMeta = {
    attrs: { name: 'color-scheme', content: 'light dark' },
    dataset: {},
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  };
  const lightThemeMeta = {
    attrs: { name: 'theme-color', content: '#FFFFFF', media: '(prefers-color-scheme: light)' },
    dataset: {},
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  };
  const darkThemeMeta = {
    attrs: { name: 'theme-color', content: '#181D24', media: '(prefers-color-scheme: dark)' },
    dataset: {},
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  };

  let matchesDark = systemDark;
  const mediaListeners = [];
  const winListeners = new Map();
  const dispatched = [];
  const buttonListeners = [];
  const button = {
    dataset: {},
    addEventListener(type, fn) { if (type === 'click') buttonListeners.push(fn); },
  };

  const sandbox = {
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    localStorage: {
      getItem(k) { if (throwStorage) throw new Error('blocked'); return store.has(k) ? store.get(k) : null; },
      setItem(k, v) { if (throwStorage) throw new Error('blocked'); store.set(k, String(v)); },
      removeItem(k) { if (throwStorage) throw new Error('blocked'); store.delete(k); },
    },
    document: {
      readyState: 'complete',
      querySelector(sel) {
        if (sel === 'meta[name="color-scheme"]') return colorSchemeMeta;
        if (sel === 'meta[name="theme-color"][media="(prefers-color-scheme: light)"]') return lightThemeMeta;
        if (sel === 'meta[name="theme-color"][media="(prefers-color-scheme: dark)"]') return darkThemeMeta;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === 'meta[name="theme-color"]') return [lightThemeMeta, darkThemeMeta];
        if (sel === '[data-theme-toggle]') return [button];
        return [];
      },
      addEventListener() {},
    },
    window: null,
  };

  sandbox.window = {
    matchMedia() {
      return {
        get matches() { return matchesDark; },
        addEventListener(type, fn) { if (type === 'change') mediaListeners.push(fn); },
      };
    },
    addEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    dispatchEvent(ev) { dispatched.push(ev); },
  };

  vm.runInNewContext(themeSource, sandbox);

  return {
    api: sandbox.window.poliSocioTheme,
    store,
    colorSchemeMeta,
    lightThemeMeta,
    darkThemeMeta,
    dispatched,
    clickToggle: () => buttonListeners.forEach((fn) => fn()),
    setSystemDark(next) {
      matchesDark = next;
      mediaListeners.forEach((fn) => fn({ matches: next }));
    },
    triggerStorage(key) {
      (winListeners.get('storage') || []).forEach((fn) => fn({ key }));
    },
  };
}

test('sigue prefers-color-scheme por defecto y vuelve al sistema al alternar de nuevo', () => {
  const h = createHarness({ systemDark: true });
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'light dark');
  assert.equal(h.api.getResolved(), 'dark');
  assert.equal(h.api.getStored(), null);

  // 1) El usuario cambia a claro con SO en oscuro -> guarda "light" y fija theme-color claro
  h.clickToggle();
  assert.equal(h.store.get('polisociolab-color-scheme'), 'light');
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'light');
  assert.equal(h.lightThemeMeta.getAttribute('content'), '#FFFFFF');
  assert.equal(h.darkThemeMeta.getAttribute('content'), '#FFFFFF');
  assert.equal(h.api.getResolved(), 'light');

  // 2) Si el SO cambia mientras el usuario fijó claro, se respeta la preferencia manual
  h.setSystemDark(false);
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'light');
  assert.equal(h.store.get('polisociolab-color-scheme'), 'light');

  // 3) Al volver a pulsar con SO ahora claro -> pasa a oscuro y guarda "dark"
  h.clickToggle();
  assert.equal(h.store.get('polisociolab-color-scheme'), 'dark');
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'dark');
  assert.equal(h.lightThemeMeta.getAttribute('content'), '#181D24');
  assert.equal(h.darkThemeMeta.getAttribute('content'), '#181D24');

  // 4) Al volver a pulsar (coincide con SO claro) -> limpia almacenamiento y restaura "light dark"
  h.clickToggle();
  assert.equal(h.store.has('polisociolab-color-scheme'), false);
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'light dark');
  assert.equal(h.lightThemeMeta.getAttribute('content'), '#FFFFFF');
  assert.equal(h.darkThemeMeta.getAttribute('content'), '#181D24');

  // 5) Siguiendo al sistema, un cambio del SO a oscuro actualiza resuelto y emite evento
  const prevEvents = h.dispatched.length;
  h.setSystemDark(true);
  assert.equal(h.api.getResolved(), 'dark');
  assert.equal(h.dispatched.length, prevEvents + 1);
  assert.equal(h.dispatched.at(-1).detail.resolved, 'dark');

  // 6) Sincronización entre pestañas mediante evento storage
  h.store.set('polisociolab-color-scheme', 'light');
  h.triggerStorage('polisociolab-color-scheme');
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'light');
  assert.equal(h.api.getResolved(), 'light');
});

test('el modo oscuro estándar tolera almacenamiento bloqueado y cumple CSP en todas las páginas', () => {
  const h = createHarness({ systemDark: false, throwStorage: true });
  assert.equal(h.api.getResolved(), 'light');
  h.clickToggle();
  assert.equal(h.api.getResolved(), 'dark');
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'dark');

  assert.doesNotMatch(themeSource, /\.innerHTML\s*=/);
  assert.doesNotMatch(themeSource, /\.style\./);

  for (const file of ['web/index.html', 'web/admin.html', 'web/calendario.html', 'web/privacidad.html', 'web/404.html']) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(html, /<meta name="color-scheme" content="light dark">/, `Falta meta color-scheme light dark en ${file}`);
    assert.match(html, /<meta name="darkreader-lock">/, `Falta meta darkreader-lock en ${file}`);
    assert.match(html, /meta name="theme-color" content="[^"]+" media="\(prefers-color-scheme: light\)"/, `Falta theme-color claro en ${file}`);
    assert.match(html, /meta name="theme-color" content="[^"]+" media="\(prefers-color-scheme: dark\)"/, `Falta theme-color oscuro en ${file}`);
  }
});
