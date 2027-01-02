import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { SingleFileHtmlBuilder } from '../scripts/build-index.mjs';
import { JanboStore } from '../src/domain/index.js';
import { JanboApp } from '../src/ui/JanboApp.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(currentDir, '..');
const workerDirUrl = pathToFileURL(resolve(rootDir, 'worker')).href;

// worker/ 配下の TypeScript ソースを実 WorkerRouter＋実 SQLite D1 ハーネスとして直接実行する
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL &&
      context.parentURL.startsWith(workerDirUrl) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      const candidateJs = new URL(specifier, context.parentURL);
      if (!existsSync(fileURLToPath(candidateJs))) {
        const candidateTs = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
        if (existsSync(fileURLToPath(candidateTs))) {
          return { url: candidateTs.href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.ts') && url.startsWith(workerDirUrl)) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const transformed = stripTypeScriptTypes(source, { mode: 'transform' });
      return { format: 'module', source: transformed, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const [
  { WorkerConfig },
  { WorkerRouter },
  { InMemoryIdempotencyStore },
  { InMemoryRateLimiter },
  { FixedClock },
  { RecordingEmailSender },
  { StubAppleIdentityClient },
  { SqliteD1Database },
  { SqliteDurableObjectNamespace },
] = await Promise.all([
  import('../worker/src/config/WorkerConfig.ts'),
  import('../worker/src/router/WorkerRouter.ts'),
  import('../worker/src/security/InMemoryIdempotencyStore.ts'),
  import('../worker/src/security/InMemoryRateLimiter.ts'),
  import('../worker/tests/fakes/FixedClock.ts'),
  import('../worker/tests/fakes/RecordingEmailSender.ts'),
  import('../worker/tests/fakes/StubAppleIdentityClient.ts'),
  import('../worker/tests/harness/SqliteD1Database.ts'),
  import('../worker/tests/harness/SqliteDurableObjectNamespace.ts'),
]);

const TEST_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

class MemoryStorage {
  #map = new Map();

  getItem(key) {
    return this.#map.has(key) ? this.#map.get(key) : null;
  }

  setItem(key, value) {
    this.#map.set(key, String(value));
  }

  removeItem(key) {
    this.#map.delete(key);
  }
}

function decodeHtmlEntities(text) {
  return String(text)
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function dataAttrToCamel(attrName) {
  return attrName
    .slice(5)
    .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function unescapeCssValue(raw) {
  return raw.replace(/\\(.)/g, '$1');
}

function matchesCompoundSelector(element, compoundSelector) {
  let rest = compoundSelector.trim();
  if (rest === '') return false;
  if (rest === '*') return true;

  const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    if (element.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) {
      return false;
    }
    rest = rest.slice(tagMatch[0].length);
  }

  while (rest.length > 0) {
    if (rest.startsWith('#')) {
      const idMatch = rest.slice(1).match(/^(?:\\.|[^.#[\s])+/);
      if (!idMatch) return false;
      const expectedId = unescapeCssValue(idMatch[0]);
      if (element.id !== expectedId) return false;
      rest = rest.slice(1 + idMatch[0].length);
    } else if (rest.startsWith('.')) {
      const clsMatch = rest.slice(1).match(/^(?:\\.|[^.#[\s])+/);
      if (!clsMatch) return false;
      const expectedCls = unescapeCssValue(clsMatch[0]);
      if (!element.classList.contains(expectedCls)) return false;
      rest = rest.slice(1 + clsMatch[0].length);
    } else if (rest.startsWith('[')) {
      const endIdx = rest.indexOf(']');
      if (endIdx === -1) return false;
      const expr = rest.slice(1, endIdx).trim();
      const eqIdx = expr.indexOf('=');
      if (eqIdx === -1) {
        if (!element.hasAttribute(expr)) return false;
      } else {
        const attrName = expr.slice(0, eqIdx).trim();
        let rawVal = expr.slice(eqIdx + 1).trim();
        if (
          (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
          (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ) {
          rawVal = rawVal.slice(1, -1);
        }
        const expectedVal = unescapeCssValue(rawVal);
        if (element.getAttribute(attrName) !== expectedVal) return false;
      }
      rest = rest.slice(endIdx + 1);
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelector(element, selector) {
  const groups = selector.split(',').map((s) => s.trim()).filter(Boolean);
  return groups.some((group) => {
    const parts = group.match(/(?:\[[^\]]*\]|\\.|[^\s])+/g);
    if (!parts || parts.length === 0) return false;
    if (!matchesCompoundSelector(element, parts[parts.length - 1])) {
      return false;
    }
    let ancestor = element.parentElement;
    for (let idx = parts.length - 2; idx >= 0; idx -= 1) {
      while (ancestor && !matchesCompoundSelector(ancestor, parts[idx])) {
        ancestor = ancestor.parentElement;
      }
      if (!ancestor) return false;
      ancestor = ancestor.parentElement;
    }
    return true;
  });
}

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? true;
    this.cancelable = init.cancelable ?? true;
    this.defaultPrevented = false;
    this.propagationStopped = false;
    this.target = null;
    this.currentTarget = null;
    this.key = init.key ?? '';
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.altKey = Boolean(init.altKey);
    this.shiftKey = Boolean(init.shiftKey);
    this.pointerId = init.pointerId ?? 1;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.button = init.button ?? 0;
    this.isPrimary = init.isPrimary ?? true;
    this.detail = init.detail ?? 0;
  }

  preventDefault() {
    if (this.cancelable) {
      this.defaultPrevented = true;
    }
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

class FakeClassList {
  #owner;

  constructor(owner) {
    this.#owner = owner;
  }

  #tokens() {
    const raw = this.#owner.getAttribute('class') ?? '';
    return raw.split(/\s+/).filter(Boolean);
  }

  #write(tokens) {
    this.#owner.setAttribute('class', tokens.join(' '));
  }

  add(...names) {
    const set = new Set(this.#tokens());
    for (const name of names) {
      if (name) set.add(name);
    }
    this.#write([...set]);
  }

  remove(...names) {
    const removeSet = new Set(names);
    this.#write(this.#tokens().filter((t) => !removeSet.has(t)));
  }

  contains(name) {
    return this.#tokens().includes(name);
  }

  toggle(name, force) {
    const has = this.contains(name);
    const shouldHave = force === undefined ? !has : Boolean(force);
    if (shouldHave) {
      this.add(name);
    } else {
      this.remove(name);
    }
    return shouldHave;
  }
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
    this.childNodes = [];
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.classList = new FakeClassList(this);
    this.style = {
      top: '',
      transform: '',
      width: '',
      setProperty(prop, val) {
        this[prop] = val;
      },
    };
    this._capturedPointers = new Set();
    this.validity = { badInput: false };
    this.files = null;
    this._value = '';
    this._valueDirty = false;
    this._checked = false;
    this.selectionStart = 0;
    this.selectionEnd = 0;
  }

  get children() {
    return this.childNodes.filter((node) => node instanceof FakeElement);
  }

  get id() {
    return this.getAttribute('id') ?? '';
  }

  set id(val) {
    this.setAttribute('id', String(val));
  }

  get className() {
    return this.getAttribute('class') ?? '';
  }

  set className(val) {
    this.setAttribute('class', String(val));
  }

  get name() {
    return this.getAttribute('name') ?? '';
  }

  set name(val) {
    this.setAttribute('name', String(val));
  }

  get type() {
    return this.getAttribute('type') ?? '';
  }

  set type(val) {
    this.setAttribute('type', String(val));
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }

  set disabled(val) {
    if (val) {
      this.setAttribute('disabled', '');
    } else {
      this.removeAttribute('disabled');
    }
  }

  get checked() {
    return this._checked;
  }

  set checked(val) {
    this._checked = Boolean(val);
  }

  get value() {
    if (this.tagName === 'SELECT' && !this._valueDirty) {
      const options = this.querySelectorAll('option');
      const selectedOpt = options.find((opt) => opt.hasAttribute('selected')) ?? options[0];
      return selectedOpt ? selectedOpt.value : '';
    }
    if (this.tagName === 'OPTION') {
      return this.hasAttribute('value') ? this.getAttribute('value') : this.textContent;
    }
    if (this.tagName === 'TEXTAREA' && !this._valueDirty) {
      return this.textContent;
    }
    return this._value;
  }

  set value(val) {
    this._value = String(val ?? '');
    this._valueDirty = true;
    this.selectionStart = this._value.length;
    this.selectionEnd = this._value.length;
  }

  get elements() {
    const self = this;
    return {
      namedItem(targetName) {
        return self.querySelector(`[name="${CSS.escape(targetName)}"]`);
      },
    };
  }

  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  setPointerCapture(pointerId) {
    this._capturedPointers.add(pointerId);
  }

  releasePointerCapture(pointerId) {
    this._capturedPointers.delete(pointerId);
  }

  hasPointerCapture(pointerId) {
    return this._capturedPointers.has(pointerId);
  }

  select() {
    this.selectionStart = 0;
    this.selectionEnd = this.value.length;
  }

  setAttribute(name, value) {
    const lower = name.toLowerCase();
    const strVal = String(value);
    this.attributes.set(lower, strVal);
    if (lower.startsWith('data-')) {
      this.dataset[dataAttrToCamel(lower)] = strVal;
    }
    if (lower === 'value' && !this._valueDirty) {
      this._value = strVal;
      this.selectionStart = strVal.length;
      this.selectionEnd = strVal.length;
    }
    if (lower === 'checked') {
      this._checked = true;
    }
  }

  getAttribute(name) {
    const lower = name.toLowerCase();
    return this.attributes.has(lower) ? this.attributes.get(lower) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name.toLowerCase());
  }

  removeAttribute(name) {
    const lower = name.toLowerCase();
    this.attributes.delete(lower);
    if (lower.startsWith('data-')) {
      delete this.dataset[dataAttrToCamel(lower)];
    }
    if (lower === 'checked') {
      this._checked = false;
    }
  }

  appendChild(node) {
    if (node instanceof FakeElement) {
      node.parentElement = this;
    }
    this.childNodes.push(node);
    return node;
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.childNodes.indexOf(this);
    if (idx !== -1) {
      this.parentElement.childNodes.splice(idx, 1);
    }
    this.parentElement = null;
  }

  get textContent() {
    return this.childNodes
      .map((node) => (typeof node === 'string' ? node : node.textContent))
      .join('');
  }

  set textContent(val) {
    this.childNodes = val === '' || val === null || val === undefined ? [] : [String(val)];
  }

  get innerHTML() {
    return this.childNodes
      .map((node) =>
        typeof node === 'string'
          ? node
          : `<${node.tagName.toLowerCase()}>${node.innerHTML}</${node.tagName.toLowerCase()}>`
      )
      .join('');
  }

  set innerHTML(html) {
    this.childNodes = [];
    parseHtmlInto(this, String(html ?? ''));
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const results = [];
    const visit = (el) => {
      for (const child of el.children) {
        if (matchesSelector(child, selector)) {
          results.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(listener);
  }

  dispatchEvent(event) {
    if (!event.target) {
      event.target = this;
    }
    let cur = this;
    while (cur) {
      event.currentTarget = cur;
      const list = cur.listeners.get(event.type) ?? [];
      for (const fn of list) {
        fn.call(cur, event);
      }
      if (!event.bubbles || event.propagationStopped) break;
      cur = cur.parentElement;
    }
    if (event.bubbles && !event.propagationStopped && this.ownerDocument) {
      event.currentTarget = this.ownerDocument;
      const docListeners = this.ownerDocument.listeners.get(event.type) ?? [];
      for (const fn of docListeners) {
        fn.call(this.ownerDocument, event);
      }
    }
    return !event.defaultPrevented;
  }

  focus() {
    if (this.disabled) return;
    if (this.ownerDocument) {
      this.ownerDocument.activeElement = this;
    }
    this.dispatchEvent(new FakeEvent('focusin', { bubbles: true }));
  }

  click() {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && this.type === 'checkbox') {
      this._checked = !this._checked;
      this.dispatchEvent(new FakeEvent('change', { bubbles: true }));
      return;
    }
    this.dispatchEvent(new FakeEvent('click', { bubbles: true }));
  }
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function parseHtmlInto(rootEl, html) {
  const stack = [rootEl];
  const tokenRegex = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let match;
  while ((match = tokenRegex.exec(html)) !== null) {
    if (match[1]) {
      const closeTag = match[1].toUpperCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tagName === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (match[2]) {
      const tagName = match[2];
      const attrRaw = match[3] ?? '';
      const selfClose = match[4] === '/' || VOID_TAGS.has(tagName.toLowerCase());
      const el = new FakeElement(tagName, rootEl.ownerDocument);
      const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
      let am;
      while ((am = attrRegex.exec(attrRaw)) !== null) {
        const aName = am[1];
        const aVal = am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : am[4] ?? '';
        el.setAttribute(aName, decodeHtmlEntities(aVal));
      }
      stack[stack.length - 1].appendChild(el);
      if (!selfClose) {
        stack.push(el);
      }
    } else if (match[5]) {
      const decoded = decodeHtmlEntities(match[5]);
      stack[stack.length - 1].appendChild(decoded);
    }
  }
}

class FakeFormData {
  #entries = [];

  constructor(formEl) {
    const controls = formEl.querySelectorAll('input, select, textarea');
    for (const el of controls) {
      const name = el.name;
      if (!name || el.disabled) continue;
      if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
        if (!el.checked) continue;
      }
      this.#entries.push([name, el.value]);
    }
  }

  get(name) {
    const found = this.#entries.find(([k]) => k === name);
    return found ? found[1] : null;
  }

  getAll(name) {
    return this.#entries.filter(([k]) => k === name).map(([, v]) => v);
  }
}

class FakeDocument {
  constructor() {
    this.body = new FakeElement('body', this);
    this.listeners = new Map();
    this.activeElement = null;
    this.visibilityState = 'visible';
  }

  createElement(tag) {
    return new FakeElement(tag, this);
  }

  getElementById(id) {
    return this.body.querySelector(`#${CSS.escape(id)}`);
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(listener);
  }

  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const list = this.listeners.get(event.type) ?? [];
    for (const fn of list) {
      fn.call(this, event);
    }
    return !event.defaultPrevented;
  }
}

function createFakeDom(options = {}) {
  const doc = new FakeDocument();
  const root = doc.createElement('div');
  root.id = 'app';
  const modalRoot = doc.createElement('div');
  modalRoot.id = 'modal-root';
  const toastRoot = doc.createElement('div');
  toastRoot.id = 'toast-root';
  doc.body.appendChild(root);
  doc.body.appendChild(modalRoot);
  doc.body.appendChild(toastRoot);

  const windowListeners = new Map();
  let clipboardText = '';
  const fakeWindow = {
    scrollY: 0,
    scrollTo: () => {},
    location: options.location ?? {
      protocol: 'https:',
      origin: 'https://jantaku.app',
      pathname: '/',
      search: '',
      reload: () => {},
    },
    navigator: options.navigator ?? {
      onLine: true,
      clipboard: {
        writeText: async (text) => {
          clipboardText = String(text);
        },
      },
    },
    matchMedia: () => ({ matches: true }),
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: (cb) => {
      cb(Date.now());
      return 1;
    },
    cancelAnimationFrame: () => {},
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const list = windowListeners.get(event.type) ?? [];
      for (const fn of list) fn.call(fakeWindow, event);
      return true;
    },
  };

  globalThis.document = doc;
  globalThis.window = fakeWindow;
  globalThis.FormData = FakeFormData;
  globalThis.CSS = {
    escape: (str) => String(str).replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1'),
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: fakeWindow.navigator,
    configurable: true,
  });

  return {
    doc,
    root,
    modalRoot,
    toastRoot,
    window: fakeWindow,
    getClipboardText: () => clipboardText,
  };
}

function submitForm(formEl) {
  const evt = new FakeEvent('submit', { bubbles: true, cancelable: true });
  formEl.dispatchEvent(evt);
  return evt;
}

function mountTestApp(seedFn, appOptions = {}) {
  const storage = appOptions.storage ?? new MemoryStorage();
  if (typeof seedFn === 'function') {
    const preStore = new JanboStore({ storage });
    preStore.load();
    seedFn(preStore);
  }
  const dom = createFakeDom({
    location: appOptions.location,
    navigator: appOptions.navigator,
  });
  const exportedFiles = [];
  const fakeExporter = appOptions.backupExporter ?? {
    exportBackup: async (params) => {
      exportedFiles.push(params);
      return { mode: 'web-download', status: 'completed', fileName: params.fileName };
    },
  };
  const app = new JanboApp({
    root: dom.root,
    modalRoot: dom.modalRoot,
    toastRoot: dom.toastRoot,
    storage,
    backupExporter: fakeExporter,
    referenceDate: appOptions.referenceDate ?? '2026-08-15',
    cloudApiBaseUrl: appOptions.cloudApiBaseUrl ?? 'https://jantaku.app',
    fetch: appOptions.fetch ?? null,
    cloudTokenStorage: appOptions.cloudTokenStorage ?? new MemoryStorage(),
    cloudQueueStorage: appOptions.cloudQueueStorage ?? new MemoryStorage(),
    location: dom.window.location,
    navigator: dom.window.navigator,
    autoRefreshCooldownMs: appOptions.autoRefreshCooldownMs ?? 0,
    webSocketFactory: appOptions.webSocketFactory,
  });
  app.mount();
  return { ...dom, app, storage, exportedFiles };
}

function createWorkerHarness() {
  const db = new SqliteD1Database(':memory:');
  db.applyMigrationsDirectory();
  const clock = new FixedClock('2026-08-15T10:00:00.000Z');
  const emailSender = new RecordingEmailSender();
  const appleClient = new StubAppleIdentityClient();
  const rateLimiter = new InMemoryRateLimiter();
  const idempotencyStore = new InMemoryIdempotencyStore();
  let env;
  const roomNamespace = new SqliteDurableObjectNamespace(() => env, clock);
  env = {
    DB: db,
    GAME_SESSION_ROOM: roomNamespace,
    APP_PUBLIC_BASE_URL: 'https://jantaku.app',
    ALLOWED_CORS_ORIGINS: 'https://jantaku.app',
    APPLE_BUNDLE_ID: 'io.github.shogokatogh.tenbako',
    APPLE_SERVICE_ID: 'io.github.shogokatogh.tenbako.web',
    RESEND_FROM_ADDRESS: 'noreply@mail.jantaku.app',
    JWT_SIGNING_SECRET: 'jwt-signing-secret-must-be-at-least-32-bytes',
    TOKEN_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    RESEND_API_KEY: 're_test_key',
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_KEY_ID: 'KEY1234567',
    APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  };
  const router = new WorkerRouter(new WorkerConfig(env), {
    emailSender,
    appleIdentityClient: appleClient,
    rateLimiter,
    idempotencyStore,
    clock,
  });

  let ipSeq = 1;
  const createFetch = (options = {}) => {
    const clientIp = `203.0.113.${(ipSeq++ % 200) + 1}`;
    return async (url, init = {}) => {
      if (typeof options.offline === 'function' && options.offline()) {
        throw new TypeError('Failed to fetch (simulated offline)');
      }
      const headers = new Headers(init.headers ?? {});
      headers.set('CF-Connecting-IP', clientIp);
      const req = new Request(url, {
        method: init.method ?? 'GET',
        headers,
        body: init.body,
      });
      return router.handle(req);
    };
  };

  return {
    db,
    router,
    emailSender,
    createFetch,
    close: () => db.close(),
  };
}

async function loginAppViaOtp(env, email, displayName, emailSender) {
  env.root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00400"]').click();
  env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
  const reqForm = env.root.querySelector('form[data-form="account-otp-request"]');
  reqForm.querySelector('[name="email"]').value = email;
  submitForm(reqForm);
  await env.app.lastCloudActionResult();

  const sent = emailSender.lastSent();
  assert.ok(sent && /^\d{6}$/.test(sent.otpCode), 'OTP 6桁コードが送信されていること');

  const verifyForm = env.root.querySelector('form[data-form="account-otp-verify"]');
  verifyForm.querySelector('[name="code"]').value = sent.otpCode;
  const dispInput = verifyForm.querySelector('[name="displayName"]');
  if (dispInput) dispInput.value = displayName;
  submitForm(verifyForm);
  await env.app.lastCloudActionResult();
}

describe('UI検証: フリー雀荘モード 00400 フリー用ルール保守 (RULE-FREE-001 / RULE-FREE-002)', () => {
  it('計算ルールタブ3区分（4人用/3人用/フリー用）の切替・プリセット2種・新規先頭追加・編集・複製・参照中＆最後1件の削除保護を検証する', () => {
    const { root, modalRoot, toastRoot } = mountTestApp((store) => {
      store.addPlayer({ id: 'p1', name: '自分' });
      store.setSelfPlayer('p1');
    });

    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();

    const formatBtns = root.querySelectorAll('[data-ledger-rule-format-switch] [data-action="switch-ledger-rule-format"]');
    assert.deepEqual(
      formatBtns.map((b) => [b.dataset.gameFormat, b.textContent.trim()]),
      [
        ['FOUR_PLAYER', '4人用'],
        ['THREE_PLAYER', '3人用'],
        ['FREE', 'フリー用'],
      ]
    );

    // フリー用タブへ切替 → 初期プリセット2種が表示される
    root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="FREE"]').click();
    let rows = root.querySelectorAll('[data-ledger-free-rule-row]');
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((r) => r.querySelector('.flat-row-name').textContent.trim()),
      ['フリー4人', 'フリー3人']
    );

    // 新規フリー用ルール作成（先頭へ追加される）
    root.querySelector('[data-action="open-new-rule"]').click();
    const createForm = modalRoot.querySelector('form[data-modal-form="free-rule"]');
    assert.ok(createForm);
    createForm.querySelector('[name="name"]').value = '新宿マーチャオ 点5';
    createForm.querySelector('[name="tablePlayerCount"]').value = '4';
    createForm.querySelector('[name="rate"]').value = '50';
    createForm.querySelector('[name="chipPrice"]').value = '100';
    createForm.querySelector('[name="gameFee"]').value = '450';
    createForm.querySelector('[name="topPrizeFee"]').value = '200';
    submitForm(createForm);
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);

    rows = root.querySelectorAll('[data-ledger-free-rule-row]');
    assert.equal(rows.length, 3);
    assert.equal(rows[0].querySelector('.flat-row-name').textContent.trim(), '新宿マーチャオ 点5');
    const createdRuleId = rows[0].dataset.ledgerFreeRuleRow;

    // 編集（名前・ゲーム代変更）と不正値拒否
    rows[0].querySelector('[data-action="open-edit-free-rule"]').click();
    const editForm = modalRoot.querySelector('form[data-modal-form="free-rule"]');
    assert.ok(modalRoot.querySelector('[data-action="confirm-delete-free-rule"]'), '未参照かつ3件のため削除ボタンあり');
    editForm.querySelector('[name="name"]').value = '   ';
    submitForm(editForm);
    assert.ok(modalRoot.querySelector('[role="dialog"]'), '空ルール名は拒否される');
    assert.match(toastRoot.textContent, /必須/);

    editForm.querySelector('[name="name"]').value = '新宿マーチャオ 点ピン';
    editForm.querySelector('[name="rate"]').value = '100';
    editForm.querySelector('[name="gameFee"]').value = '600';
    submitForm(editForm);
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(
      root.querySelector(`[data-ledger-free-rule-row="${createdRuleId}"] .flat-row-name`).textContent.trim(),
      '新宿マーチャオ 点ピン'
    );

    // 複製（先頭へ追加される）
    root.querySelector(`[data-ledger-free-rule-row="${createdRuleId}"] [data-action="open-duplicate-free-rule"]`).click();
    const dupForm = modalRoot.querySelector('form[data-modal-form="free-rule"]');
    assert.equal(dupForm.querySelector('[name="name"]').value, '新宿マーチャオ 点ピン（複製）');
    submitForm(dupForm);
    rows = root.querySelectorAll('[data-ledger-free-rule-row]');
    assert.equal(rows.length, 4);
    assert.equal(rows[0].querySelector('.flat-row-name').textContent.trim(), '新宿マーチャオ 点ピン（複製）');

    // 未参照ルールを削除して残り1件まで削減し、最後の1件では削除ボタンが非表示になることを検証
    for (let i = 0; i < 3; i += 1) {
      const firstRow = root.querySelector('[data-ledger-free-rule-row]');
      firstRow.querySelector('[data-action="open-edit-free-rule"]').click();
      modalRoot.querySelector('[data-action="confirm-delete-free-rule"]').click();
      modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    }
    rows = root.querySelectorAll('[data-ledger-free-rule-row]');
    assert.equal(rows.length, 1);
    rows[0].querySelector('[data-action="open-edit-free-rule"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="confirm-delete-free-rule"]'),
      null,
      'フリー用ルール最後の1件は削除ボタン非表示'
    );
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 2件目を戻し、1件目をフリー対局から参照させると参照中ルールの削除ボタンが非表示になる
    root.querySelector('[data-action="open-new-rule"]').click();
    const extraForm = modalRoot.querySelector('form[data-modal-form="free-rule"]');
    extraForm.querySelector('[name="name"]').value = '予備ルール';
    submitForm(extraForm);
    const refRuleId = root.querySelectorAll('[data-ledger-free-rule-row]')[0].dataset.ledgerFreeRuleRow;

    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-new-session"]').click();
    modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FREE"]').click();
    modalRoot.querySelector('#session-free-rule-input').value = refRuleId;
    modalRoot.querySelector('#session-free-rule-input').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    submitForm(modalRoot.querySelector('form[data-modal-form="session"]'));

    // 00400 に戻って参照中ルールの編集モーダルを開くと削除ボタン非表示
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="FREE"]').click();
    root.querySelector(`[data-ledger-free-rule-row="${refRuleId}"] [data-action="open-edit-free-rule"]`).click();
    assert.equal(
      modalRoot.querySelector('[data-action="confirm-delete-free-rule"]'),
      null,
      'フリー対局から参照中のルールは削除ボタン非表示'
    );
  });
});

describe('UI検証: 00500 対局一覧（3択作成・混在降順・バッジ・フィルター・自分のみ・スワイプ削除）＆ 00100/00200 フリー対局一貫フロー (RULE-FREE-003〜006 / RULE-00100-016/017/019)', () => {
  it('4人フリー・3人フリー作成→00100スコア帳（換算/半荘/チップ/設定ロック/ガイド表示制御）→00200個人収支＆手動ゲーム代＆コピー→00500混在一覧＆フィルター＆スワイプ削除を検証する', async () => {
    const { root, modalRoot, toastRoot, getClipboardText } = mountTestApp(
      (store) => {
        store.addPlayer({ id: 'p1', name: '田中' });
        store.addPlayer({ id: 'p2', name: '佐藤' });
        store.addPlayer({ id: 'p3', name: '鈴木' });
        store.addPlayer({ id: 'p4', name: '高橋' });
        // 自分未設定状態でもフリー対局カードに個人成績が出ることを後で検証するため一旦未設定
        store.createSession({
          id: 'set-old',
          date: '2026-08-10',
          gameFormat: 'FOUR_PLAYER',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 100,
        });
      },
      { referenceDate: '2026-08-15' }
    );

    // 1. 新規対局作成モーダル（3択）→ フリー選択で入力方式・メンバー欄非表示、1行要約表示
    root.querySelector('[data-action="open-new-session"]').click();
    const formatBtns = modalRoot.querySelectorAll('[data-session-game-format-group] [data-action="select-session-game-format"]');
    assert.deepEqual(
      formatBtns.map((b) => [b.dataset.gameFormat, b.textContent.trim()]),
      [
        ['FOUR_PLAYER', '4人セット'],
        ['THREE_PLAYER', '3人セット'],
        ['FREE', 'フリー'],
      ]
    );
    modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FREE"]').click();
    assert.equal(modalRoot.querySelector('[data-session-input-mode-group]'), null, 'フリー時は入力方式非表示');
    assert.equal(modalRoot.querySelector('[data-session-selected-list]'), null, 'フリー時は参加メンバー非表示');
    assert.match(modalRoot.querySelector('[data-session-free-rule-summary]').textContent, /4人.*50P\/pt.*400P.*200P/);

    const createForm = modalRoot.querySelector('form[data-modal-form="session"]');
    createForm.querySelector('#session-date-input').value = '2026-08-15';
    createForm.querySelector('#session-memo-input').value = '土曜フリー';
    submitForm(createForm);

    // 2. 00100 フリー対局スコア帳（4人フリー）
    assert.ok(root.querySelector('[data-free-score-table]'));
    assert.ok(root.querySelector('[data-score-guide-actions]'), '4人フリー時はガイド欄表示');
    assert.ok(root.querySelector('[data-action="open-fu-guide"]'));
    assert.ok(root.querySelector('[data-action="open-yaku-guide"]'));

    // 換算キーパッド（50 → 100へ変更）
    root.querySelector('[data-unit-price-box="rate"]').click();
    assert.ok(root.querySelector('[data-unit-price-keypad]'));
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="1"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(root.querySelector('#rate-input').value, '100');

    // 換算を50へ戻す
    root.querySelector('[data-unit-price-box="rate"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="5"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(root.querySelector('#rate-input').value, '50');

    // 半荘追加（右下 ＋）: 着順未選択で確定すると拒否される
    root.querySelector('[data-action="open-new-game-modal"]').click();
    assert.equal(modalRoot.querySelectorAll('[data-action="select-free-game-rank"]').length, 4);
    assert.ok(modalRoot.querySelector('[data-keypad-key="."]', '0.1pt用小数点キーあり'));
    modalRoot.querySelector('[data-keypad-key="3"]').click();
    modalRoot.querySelector('[data-keypad-key="0"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.ok(modalRoot.querySelector('[role="dialog"]'), '着順未選択時は確定拒否');

    // 1戦目: 1着 +42.5pt
    modalRoot.querySelector('[data-action="select-free-game-rank"][data-finish-rank="1"]').click();
    modalRoot.querySelector('[data-keypad-key="clear"]').click();
    modalRoot.querySelector('[data-keypad-key="4"]').click();
    modalRoot.querySelector('[data-keypad-key="2"]').click();
    modalRoot.querySelector('[data-keypad-key="."]').click();
    modalRoot.querySelector('[data-keypad-key="5"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelectorAll('.free-game-row').length, 1);

    // 2戦目: 4着 -30.5pt
    root.querySelector('[data-action="open-new-game-modal"]').click();
    modalRoot.querySelector('[data-action="select-free-game-rank"][data-finish-rank="4"]').click();
    modalRoot.querySelector('[data-keypad-key="3"]').click();
    modalRoot.querySelector('[data-keypad-key="0"]').click();
    modalRoot.querySelector('[data-keypad-key="."]').click();
    modalRoot.querySelector('[data-keypad-key="5"]').click();
    modalRoot.querySelector('[data-keypad-key="sign"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();

    // 3戦目を追加後に削除して連番再採番を確認
    root.querySelector('[data-action="open-new-game-modal"]').click();
    modalRoot.querySelector('[data-action="select-free-game-rank"][data-finish-rank="2"]').click();
    modalRoot.querySelector('[data-keypad-key="1"]').click();
    modalRoot.querySelector('[data-keypad-key="0"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(root.querySelectorAll('.free-game-row').length, 3);
    root.querySelectorAll('.free-game-row')[1].click(); // 2戦目を編集→削除
    modalRoot.querySelector('[data-action="confirm-delete-free-game"]').click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    const remainingRows = root.querySelectorAll('.free-game-row');
    assert.equal(remainingRows.length, 2);
    assert.equal(remainingRows[0].querySelector('.game-row-trigger').textContent.trim(), '#1');
    assert.equal(remainingRows[1].querySelector('.game-row-trigger').textContent.trim(), '#2');
    // 合計pt = 42.5 + 10 = +52.5
    assert.equal(root.querySelector('[data-free-footer-points]').textContent.trim(), '+52.5');

    // フッター チップ行タップ → +3枚入力
    root.querySelector('[data-action="open-free-chip-modal"]').click();
    modalRoot.querySelector('[data-keypad-key="3"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(root.querySelector('[data-free-footer-chips]').textContent.trim(), '+3枚');

    // 対局設定モーダル: 共有URLセクション非表示・半荘登録済み時の3人ルール option disabled＆理由表示
    root.querySelector('[data-action="open-edit-session"]').click();
    assert.equal(modalRoot.querySelector('[data-action="open-public-share-modal"]'), null, 'フリー対局に共有URL導線なし');
    assert.ok(modalRoot.querySelector('[data-free-rule-lock-note]'));
    const threeRuleOpt = modalRoot.querySelector('#free-session-rule-input option[value="free-rule-3p"]');
    assert.equal(threeRuleOpt.disabled, true, '半荘登録済み時は卓人数不一致ルールが非活性');
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 3. 00200 対局集計画面（フリー個人収支サマリー）
    root.querySelector('.session-header-nav [data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-fee-settings-card]'), null, '割り勘セクション非表示');
    assert.equal(root.querySelector('[data-final-settlement-card]'), null, 'ポイント移動リスト非表示');
    assert.equal(root.querySelectorAll('.btn-primary').length, 1, 'プライマリボタンは集計テキストをコピーの1箇所のみ');

    // スコア換算 = round(52.5 * 50) = +2,625P, チップ = +3 * 100 = +300P, 自動ゲーム代 = 400*2 + 200*1 = 1,000P, 純収支 = +1,925P
    assert.equal(root.querySelector('[data-free-game-count]').textContent.trim(), '2戦');
    assert.equal(root.querySelector('[data-free-avg-rank]').textContent.trim(), '1.50');
    assert.equal(root.querySelector('[data-free-score-amount]').textContent.trim(), '+2,625P');
    assert.equal(root.querySelector('[data-free-chip-amount]').textContent.trim(), '+300P');
    assert.equal(root.querySelector('[data-free-auto-fee]').textContent.trim(), '1,000P');
    assert.equal(root.querySelector('[data-free-net-balance]').textContent.trim(), '+1,925P');

    // ゲーム代合計手動上書き（1200P → 純収支 +1,725P、空欄で自動計算 1,000P 復帰）
    const manualInput = root.querySelector('#free-manual-total-fee-input');
    manualInput.value = '1200';
    manualInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(root.querySelector('[data-free-net-balance]').textContent.trim(), '+1,725P');
    assert.match(root.querySelector('[data-free-applied-fee]').textContent, /1,200P.*手動上書き/);

    // 集計テキストコピー
    root.querySelector('[data-action="copy-free-settlement-text"]').click();
    await Promise.resolve();
    assert.match(getClipboardText(), /【雀卓 フリー集計】2026-08-15/);
    assert.match(getClipboardText(), /純収支: \+1,725P/);

    // 空欄復帰
    const manualInput2 = root.querySelector('#free-manual-total-fee-input');
    manualInput2.value = '';
    manualInput2.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(root.querySelector('[data-free-net-balance]').textContent.trim(), '+1,925P');

    // 4. 00500 へ戻り、3人フリー対局も作成（前回フリー作成直後のため初期選択が「フリー」になることも検証）
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FREE"]').getAttribute('aria-pressed'),
      'true',
      '直近がフリー対局のため初期形式がフリーになる'
    );
    const form3p = modalRoot.querySelector('form[data-modal-form="session"]');
    form3p.querySelector('#session-date-input').value = '2026-08-16';
    form3p.querySelector('#session-free-rule-input').value = 'free-rule-3p';
    form3p.querySelector('#session-free-rule-input').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    submitForm(form3p);

    // 3人フリー時はガイド欄非表示＆着順ボタンが3択（1着〜3着）
    assert.equal(root.querySelector('[data-score-guide-actions]'), null, '3人フリー時はガイド欄非表示 (RULE-00100-019)');
    root.querySelector('[data-action="open-new-game-modal"]').click();
    assert.equal(modalRoot.querySelectorAll('[data-action="select-free-game-rank"]').length, 3);
    modalRoot.querySelector('[data-action="select-free-game-rank"][data-finish-rank="2"]').click();
    modalRoot.querySelector('[data-keypad-key="1"]').click();
    modalRoot.querySelector('[data-keypad-key="0"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();

    // 5. 00500 混在降順一覧（自分未設定でもフリー対局の成績が表示される）
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    const cards = root.querySelectorAll('[data-session-card]');
    assert.equal(cards.length, 3);
    assert.deepEqual(
      cards.map((c) => [c.dataset.sessionKind, c.querySelector('[data-session-date]').textContent.trim()]),
      [
        ['free', '2026-08-16'],
        ['free', '2026-08-15'],
        ['set', '2026-08-10'],
      ]
    );
    assert.equal(cards[0].querySelector('[data-session-format-badge]').textContent.trim(), '三麻フリー');
    assert.equal(cards[0].querySelectorAll('[data-session-self-rank-row]').length, 3);
    assert.equal(cards[1].querySelector('[data-session-format-badge]').textContent.trim(), 'フリー');
    assert.equal(cards[1].querySelectorAll('[data-session-self-rank-row]').length, 4);
    assert.equal(cards[1].querySelector('[data-session-self-balance]').textContent.trim(), '+1,925P');

    // フィルターモーダル: メンバー検索語指定時はフリー対局が非一致となる (RULE-FREE-006)
    root.querySelector('[data-action="open-session-list-filter"]').click();
    const memberFilterForm = modalRoot.querySelector('form[data-modal-form="session-list-filter"]');
    memberFilterForm.querySelector('#session-filter-member-input').value = '田中';
    submitForm(memberFilterForm);
    assert.equal(root.querySelectorAll('[data-session-card]').length, 1);
    assert.equal(root.querySelectorAll('[data-session-card][data-session-kind="free"]').length, 0, 'メンバー検索語指定時はフリー対局非一致');
    assert.equal(root.querySelectorAll('[data-session-card][data-session-kind="set"]').length, 1);
    root.querySelector('[data-action="reset-session-list-filter"]').click();

    // フィルターモーダル: 形式「フリー」＆ルール絞り込み
    root.querySelector('[data-action="open-session-list-filter"]').click();
    const filterForm = modalRoot.querySelector('form[data-modal-form="session-list-filter"]');
    filterForm.querySelector('#session-filter-game-format-input').value = 'FREE';
    filterForm.querySelector('#session-filter-game-format-input').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    const updatedFilterForm = modalRoot.querySelector('form[data-modal-form="session-list-filter"]');
    updatedFilterForm.querySelector('#session-filter-rule-input').value = 'free-rule-3p';
    submitForm(updatedFilterForm);
    assert.equal(root.querySelectorAll('[data-session-card]').length, 1);
    assert.equal(root.querySelector('[data-session-format-badge]').textContent.trim(), '三麻フリー');
    root.querySelector('[data-action="reset-session-list-filter"]').click();

    // 「自分」設定後、「自分のみ」ON時にフリー対局が含まれることを検証
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="toggle-self-player"][data-player-id="p1"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('#session-list-self-only').click();
    assert.equal(root.querySelectorAll('[data-session-card]').length, 3, '自分のみON時は参加セット対局＋フリー対局をすべて含む');
    root.querySelector('#session-list-self-only').click();

    // 左スワイプ削除（3人フリーカードを削除）
    const free3pCard = root.querySelector('[data-session-card][data-free-table-size="3"]');
    const free3pBody = free3pCard.querySelector('.session-card-body');
    free3pBody.dispatchEvent(new FakeEvent('pointerdown', { bubbles: true, clientX: 240, clientY: 100, pointerId: 1 }));
    globalThis.document.dispatchEvent(new FakeEvent('pointermove', { bubbles: true, clientX: 120, clientY: 102, pointerId: 1 }));
    globalThis.document.dispatchEvent(new FakeEvent('pointerup', { bubbles: true, clientX: 120, clientY: 102, pointerId: 1 }));
    assert.equal(free3pCard.getAttribute('data-swipe-open'), 'true');
    free3pCard.querySelector('[data-action="confirm-delete-session"]').click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(root.querySelectorAll('[data-session-card]').length, 2);
    assert.match(toastRoot.textContent, /フリー対局を削除/);
  });

  it('フリー計算ルール名・フリー対局メモの HTML/属性特殊文字が全画面で XSS エスケープされ、00100 情報バーが div で h1 を包むことを検証する', () => {
    const xssRuleName = '<img src=x onerror="alert(1)">"点5\'&';
    const xssMemo = '<script>alert("xss")</script>"&\'メモ';
    const { root, modalRoot } = mountTestApp((store) => {
      store.addPlayer({ id: 'p1', name: '自分' });
      store.setSelfPlayer('p1');
      store.addFreeRule({
        id: 'fr-xss',
        name: xssRuleName,
        tablePlayerCount: 4,
        rate: 50,
        chipPrice: 100,
        gameFee: 400,
        topPrizeFee: 200,
      });
      store.createFreeSession({
        id: 'fs-xss',
        date: '2026-08-15',
        freeRuleId: 'fr-xss',
        memo: xssMemo,
      });
      store.addFreeGame('fs-xss', { id: 'fg-xss-1', finishRank: 1, point: 20 });
    });

    // 00500 対局カード一覧で XSS タグが生成されない
    assert.equal(root.querySelectorAll('img').length, 0);
    assert.equal(root.querySelectorAll('script').length, 0);
    assert.equal(root.querySelector('[data-session-card][data-session-kind="free"] [data-free-session-rule-name]').textContent.trim(), xssRuleName);

    // 00400 フリー用ルール一覧で XSS タグが生成されない
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="FREE"]').click();
    assert.equal(root.querySelectorAll('img').length, 0);
    assert.equal(root.querySelector('[data-ledger-free-rule-row="fr-xss"] .flat-row-name').textContent.trim(), xssRuleName);

    // 00100 スコア帳・対局設定モーダル・00200 集計画面でも XSS タグが生成されず、h1 が div 内にある
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-session"][data-session-kind="free"]').click();
    assert.equal(root.querySelectorAll('img').length, 0);
    assert.equal(root.querySelectorAll('script').length, 0);
    const infoBarGroup = root.querySelector('[data-free-session-info-bar] .session-card-date-group');
    assert.equal(infoBarGroup.tagName, 'DIV', 'h1 を包む要素は span ではなく div である');
    assert.ok(infoBarGroup.querySelector('h1'));

    root.querySelector('[data-action="open-edit-session"]').click();
    assert.equal(modalRoot.querySelectorAll('img').length, 0);
    assert.equal(modalRoot.querySelectorAll('script').length, 0);
    assert.equal(modalRoot.querySelector('#free-session-memo-input').value, xssMemo);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    root.querySelector('.session-header-nav [data-screen="00200"]').click();
    assert.equal(root.querySelectorAll('img').length, 0);
    assert.equal(root.querySelectorAll('script').length, 0);
  });
});

describe('UI検証: 00600 通算成績画面（フリー対応・4人/3人分離・総ゲーム代・純収支推移・非表示制御） (RULE-FREE-007)', () => {
  it('3区分切替・4人/3人サブ切替・総ゲーム代・ユーザ変更/飛び率/相手毎/同卓フィルター非表示・年別/月別純収支推移を検証する', () => {
    // 登録プレイヤー0人でもフリー通算成績を閲覧できることも同時に検証
    const { root, modalRoot } = mountTestApp(
      (store) => {
        store.createFreeSession({
          id: 'fs-2025-4p',
          date: '2025-11-10',
          freeRuleId: 'free-rule-4p', // rate 50, chip 100, fee 400, top 200
        });
        store.addFreeGame('fs-2025-4p', { id: 'fg-1', finishRank: 1, point: 40 }); // +2000 - 600 = +1400
        store.updateFreeSessionChipDelta('fs-2025-4p', 1); // +100 -> net +1500

        store.addFreeRule({
          id: 'fr-4p-pin',
          name: 'カスタム4人点ピン',
          tablePlayerCount: 4,
          rate: 100,
          chipPrice: 500,
          gameFee: 600,
          topPrizeFee: 200,
        });
        store.createFreeSession({
          id: 'fs-2026-4p',
          date: '2026-08-10',
          freeRuleId: 'fr-4p-pin', // rate 100, chip 500, fee 600, top 200
        });
        store.addFreeGame('fs-2026-4p', { id: 'fg-2', finishRank: 4, point: -30 }); // -3000 - 600 = -3600

        store.createFreeSession({
          id: 'fs-2026-3p',
          date: '2026-08-12',
          freeRuleId: 'free-rule-3p', // rate 50, chip 200, fee 300, top 200
        });
        store.addFreeGame('fs-2026-3p', { id: 'fg-3', finishRank: 1, point: 20 }); // +1000 - 500 = +500
      },
      { referenceDate: '2026-08-15' }
    );

    // 初回自分登録モーダルを閉じて 00600 へ遷移
    modalRoot.querySelector('[data-action="close-modal"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.ok(root.querySelector('[data-career-no-player]'), 'セット選択・0人時は未登録案内');

    // フリーへ切替
    root.querySelector('[data-action="set-stats-game-format"][data-game-format="FREE"]').click();
    assert.ok(root.querySelector('[data-stats-free-table-switch]'), '4人/3人サブ切替が表示される');
    assert.equal(root.querySelector('[data-action="open-career-user-modal"]'), null, 'ユーザ変更は非表示');
    assert.equal(root.querySelector('[data-action="open-opponent-stats"]'), null, '相手毎成績を表示は非表示');
    assert.equal(root.querySelector('[data-summary-field="tobiRate"]'), null, '飛び率は非表示');

    // 4人フリー成績カード（2戦: 1着1回・4着1回、総ゲーム代 600+600=1,200P、純収支 +1,500-3,600=-2,100P）
    assert.equal(root.querySelector('[data-career-stats-card-title]').textContent.trim(), '4人フリー成績');
    assert.equal(root.querySelectorAll('[data-career-rank-row]').length, 4);
    assert.equal(root.querySelector('[data-summary-field="gamesPlayed"]').textContent.trim(), '2回');
    assert.equal(root.querySelector('[data-summary-field="totalGameFee"]').textContent.trim(), '1,200P');
    // 2年分あるため初期粒度は年別、2025年 +1,500P / 2026年 -3,600P
    assert.equal(root.querySelector('[data-monthly-stats-card]').dataset.periodStatsGranularity, 'yearly');
    assert.equal(root.querySelector('[data-yearly-row="2025"] [data-yearly-balance]').textContent.trim(), '+1,500P');
    assert.equal(root.querySelector('[data-yearly-row="2025"] [data-yearly-avg]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-yearly-row="2026"] [data-yearly-balance]').textContent.trim(), '-3,600P');
    assert.equal(root.querySelector('[data-yearly-row="2026"] [data-yearly-avg]').classList.contains('tone-negative'), true);

    // フィルターモーダル: 同卓メンバー欄非表示、4人フリー用ルールのみ選択可
    root.querySelector('[data-action="open-stats-filter"]').click();
    assert.equal(modalRoot.querySelector('.stats-filter-member-box'), null, 'フリー時は同卓メンバー欄非表示');
    const ruleOpts = modalRoot.querySelectorAll('#stats-filter-rule option');
    assert.equal(ruleOpts.some((o) => o.value === 'free-rule-4p'), true);
    assert.equal(ruleOpts.some((o) => o.value === 'free-rule-3p'), false);
    modalRoot.querySelector('#stats-filter-rule').value = 'free-rule-4p';
    submitForm(modalRoot.querySelector('form[data-modal-form="stats-filter"]'));
    assert.equal(root.querySelector('[data-summary-field="gamesPlayed"]').textContent.trim(), '1回');
    assert.equal(root.querySelector('[data-summary-field="totalGameFee"]').textContent.trim(), '600P');

    // 3人サブ切替へ変更 → 不一致ルール自動解除＆3人フリー成績カードへ切替
    root.querySelector('[data-action="set-stats-free-table-size"][data-table-size="3"]').click();
    assert.equal(root.querySelector('[data-career-stats-card-title]').textContent.trim(), '3人フリー成績');
    assert.equal(root.querySelectorAll('[data-career-rank-row]').length, 3);
    assert.equal(root.querySelector('[data-summary-field="gamesPlayed"]').textContent.trim(), '1回');
    assert.equal(root.querySelector('[data-summary-field="totalGameFee"]').textContent.trim(), '500P');
    assert.equal(root.querySelector('[data-monthly-row="2026-08"] [data-monthly-balance]').textContent.trim(), '+500P');
  });
});

describe('UI検証: 単一フリー対局JSON入出力・10ストアバックアップ・複数JSON混在マージ (RULE-FREE-008)', () => {
  it('対局設定からの単一フリー対局JSON出力→00400自動判別取込＆衝突上書き/別対局追加→複数JSON混在マージを検証する', async () => {
    const srcEnv = mountTestApp((store) => {
      store.addPlayer({ id: 'p1', name: 'A' });
      store.addPlayer({ id: 'p2', name: 'B' });
      store.addPlayer({ id: 'p3', name: 'C' });
      store.addPlayer({ id: 'p4', name: 'D' });
      store.addFreeRule({
        id: 'fr-custom',
        name: '横浜フリー点5',
        tablePlayerCount: 4,
        rate: 50,
        chipPrice: 100,
        gameFee: 450,
        topPrizeFee: 200,
      });
      store.createFreeSession({
        id: 'fs-exp-1',
        date: '2026-08-14',
        freeRuleId: 'fr-custom',
        memo: '横浜遠征',
      });
      store.addFreeGame('fs-exp-1', { id: 'fg-exp-1', finishRank: 1, point: 35.5 });
      store.createSession({
        id: 'set-exp-1',
        date: '2026-08-13',
        gameFormat: 'FOUR_PLAYER',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 100,
      });
    });

    // 1. フリー対局を開いて対局設定から単一フリー対局JSON出力
    srcEnv.root.querySelector('[data-action="open-session"][data-session-kind="free"]').click();
    srcEnv.root.querySelector('[data-action="open-edit-session"]').click();
    srcEnv.modalRoot.querySelector('[data-action="export-free-session-json"]').click();
    await srcEnv.app.lastExportResult();
    assert.equal(srcEnv.exportedFiles.length, 1);
    const exportedFreeJson = srcEnv.exportedFiles[0].content;
    const parsedFree = JSON.parse(exportedFreeJson);
    assert.equal(parsedFree.exportType, 'free-session');
    assert.equal(parsedFree.freeSession.id, 'fs-exp-1');

    // 単一セット対局JSONも取得
    srcEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    srcEnv.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    srcEnv.root.querySelector('[data-action="open-session"][data-session-kind="set"]').click();
    srcEnv.root.querySelector('[data-action="open-edit-session"]').click();
    srcEnv.modalRoot.querySelector('[data-action="export-session-json"]').click();
    await srcEnv.app.lastExportResult();
    const exportedSetJson = srcEnv.exportedFiles[1].content;

    // 2. 別端末の初回自分登録モーダルから単一フリー対局JSONを取込（自動判別＋新規フリー用ルール追加）
    const destEnv = mountTestApp();
    const initImportInput = destEnv.modalRoot.querySelector('#initial-self-json-import');
    initImportInput.files = [{ name: 'free.json', text: async () => exportedFreeJson }];
    initImportInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));

    assert.ok(destEnv.modalRoot.querySelector('[data-free-session-import-summary]'));
    assert.match(destEnv.modalRoot.querySelector('[data-free-session-import-rule]').textContent, /横浜フリー点5.*新規フリー用ルールを追加/);
    destEnv.modalRoot.querySelector('[data-action="confirm-free-session-import"][data-conflict-mode="add"]').click();
    assert.equal(destEnv.root.querySelectorAll('[data-session-card][data-session-kind="free"]').length, 1);

    // 同じフリー対局JSONを00400から再取込 → 衝突検出→「別対局として追加」
    destEnv.root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00400"]').click();
    destEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    const ledgerImport = destEnv.root.querySelector('#ledger-json-import');
    ledgerImport.files = [{ name: 'free-dup.json', text: async () => exportedFreeJson }];
    ledgerImport.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(destEnv.modalRoot.querySelector('[data-free-session-import-conflict]'));
    destEnv.modalRoot.querySelector('[data-action="confirm-free-session-import"][data-conflict-mode="duplicate"]').click();

    // 3. セットJSON＋フリーJSONの複数混在同時選択マージ（フリーは既存衝突→スキップ選択でセット1件のみ追加）
    const ledgerImport2 = destEnv.root.querySelector('#ledger-json-import');
    ledgerImport2.files = [
      { name: 'set.json', text: async () => exportedSetJson },
      { name: 'free.json', text: async () => exportedFreeJson },
    ];
    ledgerImport2.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(destEnv.modalRoot.querySelector('[data-batch-import-conflict]'));
    destEnv.modalRoot.querySelector('[data-action="confirm-batch-merge"]').click();

    destEnv.root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(destEnv.root.querySelectorAll('[data-session-card][data-session-kind="free"]').length, 2);
    assert.equal(destEnv.root.querySelectorAll('[data-session-card][data-session-kind="set"]').length, 1);
  });
});

describe('UI検証: フリー雀荘モード クラウド同期・オフライン未送信キュー・409競合解決・手動再同期・DO不使用 (RULE-FREE-009)', () => {
  it('実Workerと結合し、フリー計算ルールAPI同期・フリー対局作成＆編集・オフラインキュー蓄積→復帰同期・409競合2択解決・手動再同期を検証する', async () => {
    const harness = createWorkerHarness();
    let isOffline = false;
    let wsConnectCount = 0;
    const onlineNav = {
      get onLine() {
        return !isOffline;
      },
      clipboard: { writeText: async () => {} },
    };
    try {
      const env = mountTestApp(undefined, {
        fetch: harness.createFetch({ offline: () => isOffline }),
        navigator: onlineNav,
        webSocketFactory: () => {
          wsConnectCount += 1;
          throw new Error('フリー対局では WebSocket (DO) に接続してはならない');
        },
      });
      // 初回自分登録モーダルを閉じて OTP ログイン
      env.modalRoot.querySelector('[data-action="close-modal"]').click();
      await loginAppViaOtp(env, 'free-ui@example.com', 'フリー太郎', harness.emailSender);
      assert.equal(env.app.cloudClient().isAuthenticated(), true);

      // 1. 00400 フリー用ルールをクラウド同期で新規作成（不正入力時のエラー処理＋編集＋複製＋削除まで検証）
      let unhandledRejections = 0;
      const onUnhandled = () => {
        unhandledRejections += 1;
      };
      process.on('unhandledRejection', onUnhandled);
      try {
        env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
        env.root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="FREE"]').click();
        env.root.querySelector('[data-action="open-new-rule"]').click();
        const ruleForm = env.modalRoot.querySelector('form[data-modal-form="free-rule"]');
        ruleForm.querySelector('[name="name"]').value = 'クラウド雀荘点5';
        ruleForm.querySelector('[name="tablePlayerCount"]').value = '4';
        ruleForm.querySelector('[name="rate"]').value = '-50';
        ruleForm.querySelector('[name="chipPrice"]').value = '100';
        ruleForm.querySelector('[name="gameFee"]').value = '400';
        ruleForm.querySelector('[name="topPrizeFee"]').value = '200';
        submitForm(ruleForm);
        const invalidRes = await env.app.lastCloudActionResult();
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(unhandledRejections, 0, 'ログイン時フリー計算ルールの不正入力で未処理 Promise Rejection が発生しないこと');
        assert.equal(invalidRes.ok, false);
        assert.match(env.toastRoot.textContent, /換算は0以上の安全な整数/);
        assert.ok(env.modalRoot.querySelector('[role="dialog"]'), '入力エラー時はモーダルを維持する');

        const validRuleForm = env.modalRoot.querySelector('form[data-modal-form="free-rule"]');
        validRuleForm.querySelector('[name="name"]').value = 'クラウド雀荘点5';
        validRuleForm.querySelector('[name="tablePlayerCount"]').value = '4';
        validRuleForm.querySelector('[name="rate"]').value = '50';
        validRuleForm.querySelector('[name="chipPrice"]').value = '100';
        validRuleForm.querySelector('[name="gameFee"]').value = '400';
        validRuleForm.querySelector('[name="topPrizeFee"]').value = '200';
        submitForm(validRuleForm);
        await env.app.lastCloudActionResult();
        const createdRuleMeta = env.app.cloudClient().freeRulesMeta().find((r) => r.ruleName === 'クラウド雀荘点5');
        assert.ok(createdRuleMeta, 'フリー計算ルールがクラウドAPI経由で作成されたこと');

        // 編集（PATCH /api/v1/free-rules/:id）
        env.root.querySelector(`[data-ledger-free-rule-row="${createdRuleMeta.freeRuleId}"] [data-action="open-edit-free-rule"]`).click();
        const editRuleForm = env.modalRoot.querySelector('form[data-modal-form="free-rule"]');
        editRuleForm.querySelector('[name="name"]').value = 'クラウド雀荘点5改';
        editRuleForm.querySelector('[name="gameFee"]').value = '450';
        submitForm(editRuleForm);
        await env.app.lastCloudActionResult();
        const editedRuleMeta = env.app.cloudClient().freeRuleMeta(createdRuleMeta.freeRuleId);
        assert.equal(editedRuleMeta.ruleName, 'クラウド雀荘点5改');
        assert.equal(editedRuleMeta.lockVersion, 2);

        // 複製（POST /api/v1/free-rules）→ 削除（DELETE /api/v1/free-rules/:id）
        env.root.querySelector(`[data-ledger-free-rule-row="${createdRuleMeta.freeRuleId}"] [data-action="open-duplicate-free-rule"]`).click();
        const dupRuleForm = env.modalRoot.querySelector('form[data-modal-form="free-rule"]');
        assert.equal(dupRuleForm.querySelector('[name="name"]').value, 'クラウド雀荘点5改（複製）');
        submitForm(dupRuleForm);
        await env.app.lastCloudActionResult();
        const dupRuleMeta = env.app.cloudClient().freeRulesMeta().find((r) => r.ruleName === 'クラウド雀荘点5改（複製）');
        assert.ok(dupRuleMeta, '複製したフリー計算ルールがクラウド保存されること');

        env.root.querySelector(`[data-ledger-free-rule-row="${dupRuleMeta.freeRuleId}"] [data-action="open-edit-free-rule"]`).click();
        env.modalRoot.querySelector('[data-action="confirm-delete-free-rule"]').click();
        env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
        await env.app.lastCloudActionResult();
        assert.equal(env.app.cloudClient().freeRuleMeta(dupRuleMeta.freeRuleId), null, 'クラウド側からも削除されたこと');

        // 2. 00500 からクラウドフリー対局を作成（DO WebSocket 不使用）
        env.root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]').click();
        env.root.querySelector('[data-action="open-new-session"]').click();
        env.modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FREE"]').click();
        const sessForm = env.modalRoot.querySelector('form[data-modal-form="session"]');
        sessForm.querySelector('#session-free-rule-input').value = createdRuleMeta.freeRuleId;
        sessForm.querySelector('#session-free-rule-input').dispatchEvent(new FakeEvent('change', { bubbles: true }));
        submitForm(sessForm);
        await env.app.lastCloudActionResult();
        assert.equal(wsConnectCount, 0, 'フリー対局表示中は WebSocket / DO を使用しない');
        const freeSessionId = env.app.cloudClient().freeSessionsMeta()[0].freeSessionId;
        assert.equal(env.app.cloudClient().freeSessionMeta(freeSessionId).lockVersion, 1);

        // 3. オフライン切替 → 半荘追加＋チップ更新が PendingMutationQueue(free-session) へ積まれ未同期バー表示
        isOffline = true;
        env.root.querySelector('[data-action="open-new-game-modal"]').click();
        env.modalRoot.querySelector('[data-action="select-free-game-rank"][data-finish-rank="1"]').click();
        env.modalRoot.querySelector('[data-keypad-key="2"]').click();
        env.modalRoot.querySelector('[data-keypad-key="5"]').click();
        env.modalRoot.querySelector('[data-keypad-key="submit"]').click();

        env.root.querySelector('[data-action="open-free-chip-modal"]').click();
        env.modalRoot.querySelector('[data-keypad-key="2"]').click();
        env.modalRoot.querySelector('[data-keypad-key="submit"]').click();

        assert.equal(env.app.pendingMutationQueue().countForFreeSession(freeSessionId), 2);
        assert.equal(env.root.querySelector('[data-sync-status="pending"]').textContent.includes('2'), true);

        // オンライン復帰 → 自動フラッシュで v1 -> v3 へ確定
        isOffline = false;
        env.window.dispatchEvent(new FakeEvent('online'));
        await env.app.lastSyncFlushResult();
        assert.equal(env.app.pendingMutationQueue().count(), 0);
        assert.equal(env.app.cloudClient().freeSessionMeta(freeSessionId).lockVersion, 3);

        // 4. 別端末更新（サーバー v3 -> v4）をシミュレートし、旧 v3 でオフライン編集 → 409 Conflict 検知＆競合解決モーダル
        const remoteRes = await env.app.cloudClient().mutateFreeSession(freeSessionId, {
          mutationId: 'remote-v4-fee',
          baseVersion: 3,
          commandType: 'UPDATE_MANUAL_TOTAL_FEE',
          payload: { manualTotalFeeAmount: 900 },
        });
        assert.equal(remoteRes.lockVersion, 4);
        env.app.pendingMutationQueue().enqueue({
          targetType: 'free-session',
          mutationId: 'local-stale-chip',
          freeSessionId,
          baseVersion: 3,
          commandType: 'UPDATE_CHIPS',
          payload: { chipDeltaCount: -4 },
        });
        const flushRes = await env.app.flushPendingMutations({ userInitiated: true });
        assert.equal(flushRes.status, 'conflict');
        assert.ok(env.modalRoot.querySelector('[data-sync-conflict-summary]'));
        assert.equal(env.modalRoot.querySelector('[data-conflict-server-version]').dataset.conflictServerVersion, '4');

        // 解決①: 「自分の変更で上書きする」で v4 -> v5 確定
        env.modalRoot.querySelector('[data-action="resolve-conflict-overwrite"]').click();
        await env.app.lastCloudActionResult();
        assert.equal(env.app.pendingMutationQueue().hasConflict(), false);
        assert.equal(env.app.cloudClient().freeSessionMeta(freeSessionId).lockVersion, 5);
        assert.equal(env.root.querySelector('[data-free-footer-chips]').textContent.trim(), '-4枚');

        // 解決②: 再び別端末更新 v5 -> v6 後、競合させて「最新を取り込む」でサーバー最新を反映
        await env.app.cloudClient().mutateFreeSession(freeSessionId, {
          mutationId: 'remote-v6-chips',
          baseVersion: 5,
          commandType: 'UPDATE_CHIPS',
          payload: { chipDeltaCount: 7 },
        });
        env.app.pendingMutationQueue().enqueue({
          targetType: 'free-session',
          mutationId: 'local-stale-chip-2',
          freeSessionId,
          baseVersion: 5,
          commandType: 'UPDATE_CHIPS',
          payload: { chipDeltaCount: -9 },
        });
        const flushRes2 = await env.app.flushPendingMutations({ userInitiated: true });
        assert.equal(flushRes2.status, 'conflict');
        env.modalRoot.querySelector('[data-action="resolve-conflict-accept-server"]').click();
        assert.equal(env.app.pendingMutationQueue().count(), 0);
        assert.equal(env.root.querySelector('[data-free-footer-chips]').textContent.trim(), '+7枚');

        // 5. 対局設定モーダルからルール変更・ゲーム代単価変更・メモ変更（UPDATE_SETTINGS 同期: v6 -> v7）＋手動「再同期」
        env.root.querySelector('[data-action="open-edit-session"]').click();
        assert.equal(env.modalRoot.querySelector('[data-action="open-public-share-modal"]'), null);
        const editSessForm = env.modalRoot.querySelector('form[data-modal-form="free-session-edit"]');
        editSessForm.querySelector('#free-session-rule-input').value = 'free-rule-4p';
        editSessForm.querySelector('#free-session-rule-input').dispatchEvent(new FakeEvent('change', { bubbles: true }));
        const updatedEditSessForm = env.modalRoot.querySelector('form[data-modal-form="free-session-edit"]');
        updatedEditSessForm.querySelector('#free-session-game-fee-input').value = '550';
        updatedEditSessForm.querySelector('#free-session-memo-input').value = 'クラウド更新メモ';
        submitForm(updatedEditSessForm);
        await env.app.lastSyncFlushResult();
        assert.equal(env.app.cloudClient().freeSessionMeta(freeSessionId).lockVersion, 7);
        assert.match(env.root.querySelector('[data-free-session-info-bar]').textContent, /フリー4人/);

        // 手動再同期後も設定変更がサーバーから維持されている
        env.root.querySelector('[data-action="open-edit-session"]').click();
        assert.equal(env.modalRoot.querySelector('#free-session-game-fee-input').value, '550');
        assert.equal(env.modalRoot.querySelector('#free-session-memo-input').value, 'クラウド更新メモ');
        env.modalRoot.querySelector('[data-action="manual-resync-free-session"]').click();
        await env.app.lastSyncFlushResult();
        assert.equal(env.app.cloudClient().freeSessionMeta(freeSessionId).lockVersion, 7);

        // 6. フリーデータのみローカルに持つ端末で初回ログイン統合 → 件数サマリー（ルール合算）と統合完了トースト（フリー対局合算）＋フリー専用クラウドアカウント復元
        const freeOnlyEnv = mountTestApp(
          (store) => {
            store.createFreeSession({
              id: 'fs-local-only',
              date: '2026-08-14',
              freeRuleId: 'free-rule-4p',
            });
            store.addFreeGame('fs-local-only', { id: 'fg-local-1', finishRank: 1, point: 30 });
          },
          { fetch: harness.createFetch() }
        );
        freeOnlyEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
        await loginAppViaOtp(freeOnlyEnv, 'free-only-sync@example.com', 'フリー専用太郎', harness.emailSender);
        assert.match(
          freeOnlyEnv.modalRoot.querySelector('[data-initial-sync-local-summary]').textContent,
          /対局 1件・プレイヤー 0人・計算ルール 10件/
        );
        freeOnlyEnv.modalRoot.querySelector('[data-action="cloud-initial-upload"]').click();
        await freeOnlyEnv.app.lastCloudActionResult();
        assert.match(freeOnlyEnv.toastRoot.textContent, /対局 1件/);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    } finally {
      harness.close();
    }
  });
});

describe('UI検証: 単一HTMLビルド内フリー雀荘モード動作およびCSS定量基準', () => {
  it('単一HTML（index.html）バンドル内でフリー対局の作成・半荘入力・個人収支集計が動作し、新規CSSがタップ領域・間隔・入力16px基準を満たす', () => {
    const builder = new SingleFileHtmlBuilder(rootDir);
    const html = builder.buildHtmlString();
    const scriptMatch = html.match(/<script id="janbo-app-bundle">([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'index.html 内にバンドルスクリプトが存在すること');

    const dom = createFakeDom({
      location: { protocol: 'file:', origin: 'null', pathname: '/index.html', search: '' },
    });
    const storage = new MemoryStorage();
    const ctx = vm.createContext({
      window: {
        ...dom.window,
        localStorage: storage,
      },
      document: {
        ...dom.doc,
        readyState: 'complete',
        getElementById: (id) => dom.doc.getElementById(id),
        addEventListener: (t, fn) => dom.doc.addEventListener(t, fn),
        createElement: (tag) => dom.doc.createElement(tag),
      },
      navigator: dom.window.navigator,
      FormData: FakeFormData,
      CSS: globalThis.CSS,
      console,
      setTimeout,
      clearTimeout,
      Promise,
    });
    vm.runInContext(scriptMatch[1], ctx);

    // 初回モーダルを閉じてフリー対局を作成・半荘入力・集計確認
    dom.modalRoot.querySelector('[data-action="close-modal"]').click();
    dom.root.querySelector('[data-action="open-new-session"]').click();
    dom.modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FREE"]').click();
    submitForm(dom.modalRoot.querySelector('form[data-modal-form="session"]'));
    assert.ok(dom.root.querySelector('[data-free-score-table]'));

    dom.root.querySelector('[data-action="open-new-game-modal"]').click();
    dom.modalRoot.querySelector('[data-action="select-free-game-rank"][data-finish-rank="1"]').click();
    dom.modalRoot.querySelector('[data-keypad-key="2"]').click();
    dom.modalRoot.querySelector('[data-keypad-key="0"]').click();
    dom.modalRoot.querySelector('[data-keypad-key="submit"]').click();
    dom.root.querySelector('.session-header-nav [data-screen="00200"]').click();
    // +20 * 50 = +1000, fee = 400 + 200 = 600 => net +400P
    assert.equal(dom.root.querySelector('[data-free-net-balance]').textContent.trim(), '+400P');

    // CSS 定量基準確認
    const css = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(css, /\.free-rank-choice-btn\s*\{[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;/);
    assert.match(css, /\.free-rank-choice-grid\s*\{[\s\S]*?gap:\s*8px;/);
    assert.match(css, /\.free-manual-fee-input\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?font-size:\s*16px;/);
    assert.match(css, /\.stats-free-sub-btn\s*\{[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;/);
  });
});
