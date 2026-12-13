import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const themeSource = fs.readFileSync(path.join(root, 'web/theme.js'), 'utf8');

function createHarness({ initialStored = null, throwStorage = false } = {}) {
  const store = new Map();
  if (initialStored !== null) store.set('polisociolab-color-scheme', initialStored);

  const colorSchemeMeta = {
    attrs: { name: 'color-scheme', content: 'light' },
    dataset: {},
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  };
  const themeColorMeta = {
    attrs: { name: 'theme-color', content: '#FFFFFF', 'data-dark-color': '#181D24' },
    dataset: {},
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  };

  let darkReaderLock = null;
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
      head: {
        appendChild(el) {
          if (el.attrs?.name === 'darkreader-lock') darkReaderLock = el;
          return el;
        },
      },
      createElement(tag) {
        const el = {
          tag,
          attrs: {},
          setAttribute(k, v) { this.attrs[k] = String(v); },
          remove() { if (darkReaderLock === el) darkReaderLock = null; },
        };
        return el;
      },
      querySelector(sel) {
        if (sel === 'meta[name="color-scheme"]') return colorSchemeMeta;
        if (sel === 'meta[name="theme-color"]') return themeColorMeta;
        if (sel === 'meta[name="darkreader-lock"]') return darkReaderLock;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '[data-theme-toggle]') return [button];
        return [];
      },
      addEventListener() {},
    },
    window: null,
  };

  sandbox.window = {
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
    themeColorMeta,
    hasDarkReaderLock: () => Boolean(darkReaderLock),
    dispatched,
    clickToggle: () => buttonListeners.forEach((fn) => fn()),
    triggerStorage(key) {
      (winListeners.get('storage') || []).forEach((fn) => fn({ key }));
    },
  };
}

test('modo claro por defecto y modo oscuro estrictamente opcional con sincronización entre pestañas', () => {
  const h = createHarness();
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'light');
  assert.equal(h.themeColorMeta.getAttribute('content'), '#FFFFFF');
  assert.equal(h.api.getResolved(), 'light');
  assert.equal(h.api.getStored(), null);
  assert.equal(h.hasDarkReaderLock(), false);

  // 1) El usuario activa manualmente el modo oscuro -> guarda "dark" y bloquea doble inversión de Dark Reader
  h.clickToggle();
  assert.equal(h.store.get('polisociolab-color-scheme'), 'dark');
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'dark');
  assert.equal(h.themeColorMeta.getAttribute('content'), '#181D24');
  assert.equal(h.hasDarkReaderLock(), true);
  assert.equal(h.api.getResolved(), 'dark');

  // 2) El usuario vuelve a modo claro -> elimina la clave de almacenamiento y libera darkreader-lock
  h.clickToggle();
  assert.equal(h.store.has('polisociolab-color-scheme'), false);
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'light');
  assert.equal(h.themeColorMeta.getAttribute('content'), '#FFFFFF');
  assert.equal(h.hasDarkReaderLock(), false);
  assert.equal(h.api.getResolved(), 'light');

  // 3) Sincronización entre pestañas mediante evento storage
  h.store.set('polisociolab-color-scheme', 'dark');
  h.triggerStorage('polisociolab-color-scheme');
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'dark');
  assert.equal(h.api.getResolved(), 'dark');
});

test('modo oscuro opcional tolera almacenamiento bloqueado y cumple CSP en todas las páginas', () => {
  const h = createHarness({ throwStorage: true });
  assert.equal(h.api.getResolved(), 'light');
  h.clickToggle();
  assert.equal(h.api.getResolved(), 'dark');
  assert.equal(h.colorSchemeMeta.getAttribute('content'), 'dark');

  assert.doesNotMatch(themeSource, /\.innerHTML\s*=/);
  assert.doesNotMatch(themeSource, /\.style\./);

  for (const file of ['web/index.html', 'web/admin.html', 'web/calendario.html', 'web/privacidad.html', 'web/404.html']) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(html, /<meta name="color-scheme" content="light">/, `Falta meta color-scheme light en ${file}`);
  }
});
