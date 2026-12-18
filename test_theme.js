const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const template = fs.readFileSync('templates/index.html', 'utf8');
const startup = template.match(/<script>([\s\S]*?)<\/script>/)[1];
const app = fs.readFileSync('static/dashboard.js', 'utf8');
const themeCode = app.slice(0, app.indexOf("  const storageKey = 'kilo-catalog-v1';")) + '\n})();';

function makePage(initial, dark = false, blocked = false) {
  const storage = new Map(initial ? [['kilo-color-scheme', initial]] : []);
  const listeners = {};
  const selectListeners = {};
  const systemListeners = {};
  const meta = {content: 'light dark'};
  const select = {value: 'system', options: [{textContent: ''}], addEventListener: (name, fn) => { selectListeners[name] = fn; }};
  const media = {matches: dark, addEventListener: (name, fn) => { systemListeners[name] = fn; }};
  const document = {
    documentElement: {dataset: {}},
    querySelector: () => meta,
    getElementById: () => select,
  };
  const localStorage = {
    getItem: (key) => { if (blocked) throw Error('blocked'); return storage.get(key) ?? null; },
    setItem: (key, value) => { if (blocked) throw Error('blocked'); storage.set(key, value); },
    removeItem: (key) => { if (blocked) throw Error('blocked'); storage.delete(key); },
  };
  const context = vm.createContext({document, localStorage, window: {matchMedia: () => media, addEventListener: (name, fn) => { listeners[name] = fn; }}});
  vm.runInContext(startup, context);
  vm.runInContext(themeCode, context);
  return {storage, listeners, selectListeners, systemListeners, meta, select, media, document};
}

const system = makePage(null, true);
assert.equal(system.meta.content, 'light dark');
assert.equal(system.select.options[0].textContent, 'System (currently dark)');
system.select.value = 'light';
system.selectListeners.change();
assert.equal(system.meta.content, 'light');
assert.equal(system.storage.get('kilo-color-scheme'), 'light');
system.media.matches = false;
system.systemListeners.change();
assert.equal(system.meta.content, 'light');
assert.equal(system.storage.get('kilo-color-scheme'), 'light');
system.select.value = 'system';
system.selectListeners.change();
assert.equal(system.meta.content, 'light dark');
assert.equal(system.document.documentElement.dataset.theme, undefined);
assert.equal(system.storage.has('kilo-color-scheme'), false);
system.listeners.storage({key: 'kilo-color-scheme', newValue: 'dark'});
assert.equal(system.document.documentElement.dataset.theme, 'dark');
assert.equal(system.select.value, 'dark');

const restored = makePage('dark');
assert.equal(restored.meta.content, 'dark');
assert.equal(restored.select.value, 'dark');
const blocked = makePage(null, false, true);
blocked.select.value = 'dark';
blocked.selectListeners.change();
assert.equal(blocked.meta.content, 'dark');
console.log('Theme behavior: system, overrides, persistence, sync and blocked storage passed.');
