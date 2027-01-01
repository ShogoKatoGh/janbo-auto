import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SingleFileHtmlBuilder } from '../scripts/build-index.mjs';
import { JanboStore } from '../src/domain/index.js';
import { JanboApp } from '../src/ui/JanboApp.js';

const currentDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(currentDir, '..');

/**
 * テスト用のインメモリストレージアダプタクラスである。
 */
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

/**
 * テスト用のフェイク WebSocket 実装である。
 * 送信済みフレーム記録・サーバーメッセージ注入・強制切断・送信失敗モードを提供する。
 */
class FakeWebSocket {
  constructor(url, options = {}) {
    this.url = url;
    this.readyState = 0; // CONNECTING
    this.sentFrames = [];
    this.failedSendFrames = [];
    this.closedWith = null;
    this.throwOnSend = Boolean(options.throwOnSend);
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(listener);
  }

  emit(type, event = {}) {
    const list = this.listeners.get(type) ?? [];
    for (const fn of list) {
      fn(event);
    }
  }

  open() {
    this.readyState = 1; // OPEN
    this.emit('open', {});
  }

  receiveJson(payload) {
    this.emit('message', { data: JSON.stringify(payload) });
  }

  send(raw) {
    const parsed = JSON.parse(raw);
    if (this.throwOnSend) {
      this.failedSendFrames.push(parsed);
      throw new Error('ソケット書込エラー');
    }
    this.sentFrames.push(parsed);
  }

  close(code = 1000, reason = '') {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    this.closedWith = { code, reason };
    this.emit('close', { code, reason });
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
      this.checked = !this.checked;
      this.dispatchEvent(new FakeEvent('click', { bubbles: true }));
      this.dispatchEvent(new FakeEvent('change', { bubbles: true }));
      return;
    }
    this.dispatchEvent(new FakeEvent('click', { bubbles: true }));
  }
}

function parseHtmlInto(rootElement, html) {
  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
  ]);
  const stack = [rootElement];
  const tokenRegex =
    /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[^\s"'=<>`/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/g;

  let match;
  while ((match = tokenRegex.exec(html)) !== null) {
    const [, closeTag, openTag, attrChunk, selfClosing, textChunk] = match;
    if (closeTag) {
      const lowerClose = closeTag.toLowerCase();
      while (stack.length > 1) {
        const popped = stack.pop();
        if (popped.tagName.toLowerCase() === lowerClose) break;
      }
    } else if (openTag) {
      const el = new FakeElement(openTag, rootElement.ownerDocument);
      if (attrChunk) {
        const attrRegex = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
        let attrMatch;
        while ((attrMatch = attrRegex.exec(attrChunk)) !== null) {
          const attrName = attrMatch[1];
          const rawVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
          el.setAttribute(attrName, decodeHtmlEntities(rawVal));
        }
      }
      stack[stack.length - 1].appendChild(el);
      if (!selfClosing && !voidTags.has(openTag.toLowerCase())) {
        stack.push(el);
      }
    } else if (textChunk !== undefined) {
      stack[stack.length - 1].appendChild(decodeHtmlEntities(textChunk));
    }
  }
}

class FakeDocument {
  constructor() {
    this.listeners = new Map();
    this.documentElement = new FakeElement('html', this);
    this.body = new FakeElement('body', this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
    this.visibilityState = 'visible';
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(listener);
  }

  dispatchEvent(event) {
    const handlers = this.listeners.get(event.type) ?? [];
    for (const handler of handlers) {
      handler(event);
    }
    return !event.defaultPrevented;
  }
}

function createJsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return payload === undefined ? '' : JSON.stringify(payload);
    },
  };
}

function createSampleRule(id = 'rule-one-three', name = '定番ワンスリー (10-30)', displayOrder = 0, lockVersion = 1) {
  return {
    scoringRuleId: id,
    ruleName: name,
    gameFormatType: 'FOUR_PLAYER',
    isPreset: id === 'rule-one-three',
    startScoreAmount: 25000,
    returnScoreAmount: 30000,
    uma1stTenth: 300,
    uma2ndTenth: 100,
    uma3rdTenth: -100,
    uma4thTenth: -300,
    roundingUnitAmount: 1000,
    roundingMethodType: 'goshya',
    tieRuleType: 'split',
    tobiEnabled: true,
    tobiBonusTenth: 100,
    hakoshita: true,
    yakitoriEnabled: false,
    yakitoriPenaltyTenth: 0,
    yakitoriModeType: 'top',
    displayOrder,
    lockVersion,
  };
}

function createAppliedRuleFromSpec(rule) {
  return {
    ruleName: rule.ruleName,
    startScoreAmount: rule.startScoreAmount,
    returnScoreAmount: rule.returnScoreAmount,
    uma1stTenth: rule.uma1stTenth,
    uma2ndTenth: rule.uma2ndTenth,
    uma3rdTenth: rule.uma3rdTenth,
    uma4thTenth: rule.uma4thTenth,
    roundingUnitAmount: rule.roundingUnitAmount,
    roundingMethodType: rule.roundingMethodType,
    tieRuleType: rule.tieRuleType,
    tobiEnabled: rule.tobiEnabled,
    tobiBonusTenth: rule.tobiBonusTenth,
    hakoshita: rule.hakoshita,
    yakitoriEnabled: rule.yakitoriEnabled,
    yakitoriPenaltyTenth: rule.yakitoriPenaltyTenth,
    yakitoriModeType: rule.yakitoriModeType,
  };
}

function createCloudSessionSnapshot(overrides = {}) {
  const baseRule = createSampleRule();
  return {
    gameSessionId: 'sess-shared-1',
    gameDate: '2026-07-10',
    gameFormatType: 'FOUR_PLAYER',
    memoText: '',
    inputModeType: 'raw',
    scoringRuleId: baseRule.scoringRuleId,
    appliedRule: createAppliedRuleFromSpec(baseRule),
    pointRateAmount: 50,
    chipRateAmount: 100,
    tableFeeSplitType: 'equal',
    shareScopeType: 'SHARED',
    sessionStatus: 'ACTIVE',
    createdUserId: 'u-self',
    lockVersion: 1,
    participants: [
      {
        slotNo: 1,
        participantType: 'USER',
        userId: 'u-self',
        ownerUserId: null,
        guestPlayerId: null,
        displayName: '自分',
        chipDeltaCount: 0,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      },
      {
        slotNo: 2,
        participantType: 'USER',
        userId: 'u-friend',
        ownerUserId: null,
        guestPlayerId: null,
        displayName: '花子',
        chipDeltaCount: 0,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      },
      {
        slotNo: 3,
        participantType: 'GUEST',
        userId: null,
        ownerUserId: 'u-self',
        guestPlayerId: 'g-jiro',
        displayName: '次郎',
        chipDeltaCount: 0,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      },
      {
        slotNo: 4,
        participantType: 'GUEST',
        userId: null,
        ownerUserId: 'u-self',
        guestPlayerId: 'g-saburo',
        displayName: '三郎',
        chipDeltaCount: 0,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      },
    ],
    halfGames: [],
    settledTransfers: [],
    publicShare: null,
    ...overrides,
  };
}

/**
 * テスト用の手動タイマー制御オブジェクトを生成する。
 */
function createManualTimers() {
  let seq = 1;
  const timeouts = new Map();
  const intervals = new Map();
  return {
    timeouts,
    intervals,
    setTimeoutFn(fn, ms) {
      const id = seq;
      seq += 1;
      timeouts.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn(id) {
      timeouts.delete(id);
    },
    setIntervalFn(fn, ms) {
      const id = seq;
      seq += 1;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearIntervalFn(id) {
      intervals.delete(id);
    },
    fireAllTimeouts() {
      const entries = [...timeouts.entries()];
      timeouts.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
    },
  };
}

function mountPhase3TestApp(seedFn, appOptions = {}) {
  const storage = new MemoryStorage();
  if (typeof seedFn === 'function') {
    const seedStore = new JanboStore({ storage });
    seedStore.load();
    seedFn(seedStore);
  }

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

  globalThis.document = doc;
  const windowListeners = new Map();
  const copiedTexts = [];
  const win = {
    scrollY: 0,
    scrollTo(x, y) {
      this.scrollY = y;
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) {
        windowListeners.set(type, []);
      }
      windowListeners.get(type).push(listener);
    },
    dispatchEvent(event) {
      const handlers = windowListeners.get(event.type) ?? [];
      for (const handler of handlers) {
        handler(event);
      }
      return true;
    },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (cb) => {
      cb(16);
      return 1;
    },
    cancelAnimationFrame: () => {},
    localStorage: storage,
  };
  globalThis.window = win;
  globalThis.CSS = {
    escape(val) {
      return String(val).replace(/([^\w-])/g, '\\$1');
    },
  };
  globalThis.FormData = class FakeFormData {
    constructor(form) {
      this._entries = new Map();
      for (const el of form.querySelectorAll('input, select, textarea')) {
        if (!el.name || el.disabled) continue;
        if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) continue;
        this._entries.set(el.name, el.value);
      }
    }
    get(name) {
      return this._entries.has(name) ? this._entries.get(name) : null;
    }
  };
  const fakeNav = appOptions.navigator ?? {
    onLine: true,
    clipboard: {
      async writeText(text) {
        copiedTexts.push(text);
      },
    },
  };
  if (!fakeNav.clipboard) {
    fakeNav.clipboard = {
      async writeText(text) {
        copiedTexts.push(text);
      },
    };
  }
  Object.defineProperty(globalThis, 'navigator', {
    value: fakeNav,
    configurable: true,
  });

  const sockets = [];
  const timers = appOptions.timers ?? createManualTimers();
  const webSocketFactory =
    appOptions.webSocketFactory ??
    ((url) => {
      const ws = new FakeWebSocket(url);
      sockets.push(ws);
      return ws;
    });

  const app = new JanboApp({
    root,
    modalRoot,
    toastRoot,
    storage,
    location: appOptions.location ?? {
      protocol: 'https:',
      origin: 'https://janbo.example.com',
      pathname: '/',
      search: '',
    },
    navigator: fakeNav,
    referenceDate: appOptions.referenceDate ?? '2026-07-10',
    webSocketFactory,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn,
    ...appOptions,
  });
  app.mount();

  return {
    app,
    root,
    modalRoot,
    toastRoot,
    storage,
    doc,
    win,
    navigator: fakeNav,
    copiedTexts,
    sockets,
    timers,
  };
}

function createBootstrapPayload({ guests = [], rules = [createSampleRule()], sessions = [], friends = [], guestClaims = [] } = {}) {
  return {
    account: {
      user: {
        userId: 'u-self',
        displayName: '自分',
        friendCode: 'SELF0001',
        userStatus: 'ACTIVE',
        registeredDatetime: '2026-06-01T00:00:00.000Z',
        lockVersion: 1,
      },
      authProviders: [
        {
          authProviderType: 'EMAIL_OTP',
          emailAddress: 'self@example.com',
          linkedDatetime: '2026-06-01T00:00:00.000Z',
        },
      ],
    },
    guests,
    rules,
    sessions,
    friends,
    guestClaims,
    pendingApprovalCount: 0,
  };
}

async function loginViaEmailOtp(env, email = 'self@example.com', code = '123456') {
  env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
  env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
  env.root.querySelector('#account-otp-email').value = email;
  env.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
    new FakeEvent('submit', { bubbles: true, cancelable: true })
  );
  await env.app.lastCloudActionResult();
  env.root.querySelector('#account-otp-code').value = code;
  env.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
    new FakeEvent('submit', { bubbles: true, cancelable: true })
  );
  await env.app.lastCloudActionResult();
}

describe('UI検証 Phase 3: 共有対局リアルタイム共同入力（SessionRoomConnection統合・無料枠制御・presence・session_updated・session_deleted・WS優先送信）', () => {
  it('無料枠接続制御（00100/00200×SHAREDのみ接続、PRIVATE/画面離脱/hidden/offline/ログアウト/退会で即切断・復帰時自動再接続）とオンライン人数表示を検証する', async () => {
    const sharedSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-shared-1',
      shareScopeType: 'SHARED',
      lockVersion: 2,
    });
    const privateSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-priv-1',
      gameDate: '2026-07-09',
      shareScopeType: 'PRIVATE',
      lockVersion: 1,
      participants: [
        {
          slotNo: 1,
          participantType: 'USER',
          userId: 'u-self',
          ownerUserId: null,
          guestPlayerId: null,
          displayName: '自分',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
        {
          slotNo: 2,
          participantType: 'GUEST',
          userId: null,
          ownerUserId: 'u-self',
          guestPlayerId: 'g-taro',
          displayName: '太郎',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
        {
          slotNo: 3,
          participantType: 'GUEST',
          userId: null,
          ownerUserId: 'u-self',
          guestPlayerId: 'g-jiro',
          displayName: '次郎',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
        {
          slotNo: 4,
          participantType: 'GUEST',
          userId: null,
          ownerUserId: 'u-self',
          guestPlayerId: 'g-saburo',
          displayName: '三郎',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
      ],
    });

    const baseRule = createSampleRule();
    const wsTicketCalls = [];
    let ticketSeq = 1;

    const env = mountPhase3TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        if (url === '/api/v1/auth/otp/request' && method === 'POST') {
          return createJsonResponse(202, {
            challengeId: 'ch-p3-1',
            expiresAt: '2026-07-10T12:10:00.000Z',
          });
        }
        if (url === '/api/v1/auth/otp/verify' && method === 'POST') {
          return createJsonResponse(200, {
            accessToken: 'at-p3',
            accessTokenExpiresAt: '2026-07-10T12:15:00.000Z',
            refreshToken: 'rt-p3',
            refreshTokenExpiresAt: '2026-08-09T12:00:00.000Z',
            user: {
              userId: 'u-self',
              displayName: '自分',
              friendCode: 'SELF0001',
              userStatus: 'ACTIVE',
              lockVersion: 1,
            },
          });
        }
        if (url === '/api/v1/sync/bootstrap' && method === 'GET') {
          return createJsonResponse(
            200,
            createBootstrapPayload({
              guests: [
                { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [baseRule],
              sessions: [sharedSession, privateSession],
            })
          );
        }
        if (url.endsWith('/ws-ticket') && method === 'POST') {
          const sid = decodeURIComponent(url.slice('/api/v1/sessions/'.length, -'/ws-ticket'.length));
          wsTicketCalls.push(sid);
          const ticket = `wst-${ticketSeq++}`;
          return createJsonResponse(200, {
            ticket,
            expiresAt: '2026-07-10T12:01:00.000Z',
            gameSessionId: sid,
          });
        }
        if (url === '/api/v1/auth/logout' && method === 'POST') {
          return createJsonResponse(200, { loggedOut: true });
        }
        if (url === '/api/v1/account' && method === 'DELETE') {
          return createJsonResponse(200, { deleted: true, deletedAt: '2026-07-10T12:30:00.000Z' });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    // 初回ログイン前: WebSocket 未接続
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(env.sockets.length, 0);
    assert.equal(wsTicketCalls.length, 0);

    await loginViaEmailOtp(env);
    // 00400 アカウントタブ滞在中も未接続
    assert.equal(env.sockets.length, 0);
    assert.equal(wsTicketCalls.length, 0);

    // 00500 対局一覧へ移動 → PRIVATE 対局を 00100 で開いても接続されない
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-priv-1"]').click();
    assert.equal(wsTicketCalls.length, 0);
    assert.equal(env.sockets.length, 0);
    assert.equal(env.root.querySelector('[data-room-online-count]'), null);

    // SHARED 対局を 00100 で開く → ws-ticket 発行＆WebSocket 接続開始
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-shared-1"]').click();
    await env.app.lastRoomConnectResult();
    assert.deepEqual(wsTicketCalls, ['sess-shared-1']);
    assert.equal(env.sockets.length, 1);
    assert.equal(
      env.sockets[0].url,
      'wss://janbo.example.com/api/v1/sessions/sess-shared-1/ws?ticket=wst-1'
    );
    // 初回接続中（connecting）は未同期・エラー・他者オンラインなしのため上部同期状態バーを表示しない（チラつき防止）
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'connecting');
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null, 'connecting 中は上部同期状態バーを非表示にすること');

    // open + snapshot 受信 → 00100 共有バーに「オンライン 2人」表示
    env.sockets[0].open();
    env.sockets[0].receiveJson({
      type: 'snapshot',
      session: sharedSession,
      lockVersion: 2,
      onlineCount: 2,
    });
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);
    const presence00100 = env.root.querySelector('[data-room-online-count]');
    assert.ok(presence00100);
    assert.equal(presence00100.getAttribute('data-room-online-count'), '2');
    assert.match(presence00100.textContent, /オンライン 2人/);

    // 00100 → 00200 へ切替: 既存 WebSocket を維持（再接続しない）し 00200 でも人数表示＋presence 更新
    env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(env.sockets.length, 1);
    assert.equal(wsTicketCalls.length, 1);
    assert.match(env.root.querySelector('[data-room-online-count]').textContent, /オンライン 2人/);

    env.sockets[0].receiveJson({ type: 'presence', onlineCount: 1 });
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null, '他者オンライン接続なし（onlineCount < 2）かつ同期済み時は共有バー非表示');

    env.sockets[0].receiveJson({ type: 'presence', onlineCount: 3 });
    assert.equal(
      env.root.querySelector('[data-room-online-count]').getAttribute('data-room-online-count'),
      '3'
    );
    assert.match(env.root.querySelector('[data-room-online-count]').textContent, /オンライン 3人/);

    // visibilitychange(hidden) → 即 disconnect()、visible 復帰で自動再接続
    env.doc.visibilityState = 'hidden';
    env.doc.dispatchEvent(new FakeEvent('visibilitychange', { bubbles: false }));
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.equal(env.sockets[0].readyState, 3);

    env.doc.visibilityState = 'visible';
    env.doc.dispatchEvent(new FakeEvent('visibilitychange', { bubbles: false }));
    await env.app.lastRoomConnectResult();
    assert.equal(env.sockets.length, 2);
    assert.equal(wsTicketCalls.length, 2);
    env.sockets[1].open();
    env.sockets[1].receiveJson({
      type: 'snapshot',
      session: sharedSession,
      lockVersion: 2,
      onlineCount: 2,
    });
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);

    // offline → 即 disconnect()、online 復帰で自動再接続
    env.navigator.onLine = false;
    env.win.dispatchEvent(new FakeEvent('offline', { bubbles: false }));
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.equal(env.sockets[1].readyState, 3);

    env.navigator.onLine = true;
    env.win.dispatchEvent(new FakeEvent('online', { bubbles: false }));
    await env.app.lastRoomConnectResult();
    assert.equal(env.sockets.length, 3);
    env.sockets[2].open();
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);

    // 異常切断後の reconnecting 中も未同期・エラー等がない限り上部同期状態バーを非表示にする（チラつき防止）
    env.sockets[2].close(1006, 'network-drop');
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'reconnecting');
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null, 'reconnecting 中も上部同期状態バーを非表示にすること');

    // 00500 へ画面離脱 → 即 disconnect()
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.equal(env.sockets[2].readyState, 3);

    // ログアウト時の切断維持および resetPhase2CloudUiState による防御的切断を検証
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-shared-1"]').click();
    await env.app.lastRoomConnectResult();
    env.sockets[3].open();
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);

    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    // 00400 画面で万一接続が残存していてもログアウト（resetPhase2CloudUiState）が防御的に切断する
    await env.app.sessionRoomConnection().connect('sess-shared-1');
    env.sockets[4].open();
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);
    env.root.querySelector('[data-action="account-logout"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.equal(env.sockets[4].readyState, 3);

    // 再ログインして 00400 で接続が残存していても退会（アカウント削除）が防御的に切断する
    env.root.querySelector('#account-otp-email').value = 'self@example.com';
    env.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    env.root.querySelector('#account-otp-code').value = '123456';
    env.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    if (env.modalRoot.querySelector('[data-action="cloud-initial-download-confirm"]')) {
      env.modalRoot.querySelector('[data-action="cloud-initial-download-confirm"]').click();
      env.modalRoot.querySelector('[data-action="cloud-initial-download-execute"]').click();
      await env.app.lastCloudActionResult();
    }
    await env.app.sessionRoomConnection().connect('sess-shared-1');
    env.sockets[5].open();
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);
    env.root.querySelector('[data-action="open-delete-account-modal"]').click();
    const agreeEl = env.modalRoot.querySelector('#delete-account-confirm-check');
    agreeEl.checked = true;
    agreeEl.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    env.modalRoot.querySelector('[data-action="execute-delete-account"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.equal(env.sockets[5].readyState, 3);
  });

  it('session_updated 即時反映・閲覧共有モーダル追従・未送信キュー存在時のローカル変更保護を検証する', async () => {
    const baseRule = createSampleRule();
    const initialShared = createCloudSessionSnapshot({
      gameSessionId: 'sess-shared-1',
      shareScopeType: 'SHARED',
      lockVersion: 1,
      pointRateAmount: 50,
      chipRateAmount: 100,
      publicShare: null,
    });

    const env = mountPhase3TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        if (url === '/api/v1/auth/otp/request' && method === 'POST') {
          return createJsonResponse(202, { challengeId: 'ch-u', expiresAt: '2026-07-10T12:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify' && method === 'POST') {
          return createJsonResponse(200, {
            accessToken: 'at-u',
            accessTokenExpiresAt: '2026-07-10T12:15:00.000Z',
            refreshToken: 'rt-u',
            refreshTokenExpiresAt: '2026-08-09T12:00:00.000Z',
            user: { userId: 'u-self', displayName: '自分', friendCode: 'SELF0001', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url === '/api/v1/sync/bootstrap' && method === 'GET') {
          return createJsonResponse(
            200,
            createBootstrapPayload({
              guests: [
                { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [baseRule],
              sessions: [initialShared],
            })
          );
        }
        if (url === '/api/v1/sessions/sess-shared-1/ws-ticket' && method === 'POST') {
          return createJsonResponse(200, {
            ticket: 'wst-upd',
            expiresAt: '2026-07-10T12:01:00.000Z',
            gameSessionId: 'sess-shared-1',
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-shared-1"]').click();
    await env.app.lastRoomConnectResult();
    const ws = env.sockets[0];
    ws.open();
    ws.receiveJson({
      type: 'snapshot',
      session: initialShared,
      lockVersion: 1,
      onlineCount: 2,
    });

    // 対局設定モーダルから対局共有モーダルを開いた状態で、他端末からの session_updated（半荘追加＋publicShare ON）を受信
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();
    assert.equal(env.modalRoot.querySelector('[data-public-share-status]').getAttribute('data-public-share-status'), 'off');

    const remoteUpdatedV2 = createCloudSessionSnapshot({
      gameSessionId: 'sess-shared-1',
      shareScopeType: 'SHARED',
      lockVersion: 2,
      pointRateAmount: 50,
      chipRateAmount: 100,
      halfGames: [
        {
          halfGameNo: 1,
          halfGameId: 'hg-remote-1',
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 15000, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 10000, tobiTargetSlotNo: null, yakitori: false },
          ],
        },
      ],
      publicShare: {
        publicToken: 'tok-remote-live-0001',
        publicEnabled: true,
        guestJoinEnabled: false,
        tokenRotatedDatetime: '2026-07-10T12:05:00.000Z',
        expiresDatetime: null,
        lockVersion: 1,
      },
    });

    ws.receiveJson({
      type: 'session_updated',
      session: remoteUpdatedV2,
      lockVersion: 2,
    });

    // スコア帳へ半荘が即時反映され、ローカルストレージへ永続化されている
    assert.equal(env.root.querySelectorAll('.game-row').length, 1);
    const persisted = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(persisted.halfGames.length, 1);
    assert.equal(persisted.halfGames[0].id, 'hg-remote-1');

    // 開いていた対局共有モーダルも最新 publicShare（ON・URL・QR）へ即時追従する
    assert.equal(env.modalRoot.querySelector('[data-public-share-status]').getAttribute('data-public-share-status'), 'on');
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-url]').textContent,
      'https://janbo.example.com/s/tok-remote-live-0001'
    );
    assert.ok(env.modalRoot.querySelector('[data-public-share-qr] svg'));

    // confirmRotate 中に他端末から URL 再発行（publicToken/lockVersion 変化）を受信すると confirmRotate が自動解除される
    env.modalRoot.querySelector('[data-action="confirm-rotate-public-share"]').click();
    assert.ok(env.modalRoot.querySelector('[data-public-share-rotate-confirm]'));
    const remoteRotatedV2b = createCloudSessionSnapshot({
      ...remoteUpdatedV2,
      lockVersion: 3,
      publicShare: {
        publicToken: 'tok-remote-rotated-0002',
        publicEnabled: true,
        guestJoinEnabled: false,
        tokenRotatedDatetime: '2026-07-10T12:06:00.000Z',
        expiresDatetime: null,
        lockVersion: 2,
      },
    });
    ws.receiveJson({
      type: 'session_updated',
      session: remoteRotatedV2b,
      lockVersion: 3,
    });
    assert.equal(env.modalRoot.querySelector('[data-public-share-rotate-confirm]'), null);
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-url]').textContent,
      'https://janbo.example.com/s/tok-remote-rotated-0002'
    );

    // confirmRotate 中に他端末から公開 ON → OFF を受信した場合も confirmRotate が自動解除される
    env.modalRoot.querySelector('[data-action="confirm-rotate-public-share"]').click();
    assert.ok(env.modalRoot.querySelector('[data-public-share-rotate-confirm]'));
    const remoteDisabledV4 = createCloudSessionSnapshot({
      ...remoteRotatedV2b,
      lockVersion: 4,
      publicShare: {
        publicToken: 'tok-remote-rotated-0002',
        publicEnabled: false,
        tokenRotatedDatetime: '2026-07-10T12:06:00.000Z',
        expiresDatetime: null,
        lockVersion: 3,
      },
    });
    ws.receiveJson({
      type: 'session_updated',
      session: remoteDisabledV4,
      lockVersion: 4,
    });
    assert.equal(env.modalRoot.querySelector('[data-public-share-rotate-confirm]'), null);
    assert.equal(env.modalRoot.querySelector('[data-public-share-status]').getAttribute('data-public-share-status'), 'off');
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 未送信キューがある場合はローカル変更を保護し JanboStore を上書きしない
    env.app.pendingMutationQueue().enqueue({
      mutationId: 'mut-local-protect-1',
      sessionId: 'sess-shared-1',
      baseVersion: 4,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 200, chipRateAmount: 300 },
    });
    const remoteUpdatedV5 = createCloudSessionSnapshot({
      ...remoteDisabledV4,
      lockVersion: 5,
      pointRateAmount: 999,
      halfGames: [
        ...remoteUpdatedV2.halfGames,
        {
          halfGameNo: 2,
          halfGameId: 'hg-remote-2',
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 25000, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 25000, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 25000, tobiTargetSlotNo: null, yakitori: false },
          ],
        },
      ],
    });
    ws.receiveJson({
      type: 'session_updated',
      session: remoteUpdatedV5,
      lockVersion: 5,
    });
    // ローカルストアは保護されて v2 のまま（1半荘・rate=50）、未送信キューも保持されている
    const persistedProtected = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(persistedProtected.halfGames.length, 1);
    assert.equal(persistedProtected.sessions[0].rate, 50);
    assert.equal(env.app.pendingMutationQueue().countForSession('sess-shared-1'), 1);
  });

  it('flushPendingMutations の WebSocket 優先送信・409 競合モーダル合流・WS失敗時 REST フォールバック・session_deleted 強制遷移を検証する', async () => {
    const baseRule = createSampleRule();
    let serverSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-shared-1',
      shareScopeType: 'SHARED',
      lockVersion: 1,
      pointRateAmount: 50,
      chipRateAmount: 100,
    });
    const restMutations = [];

    const env = mountPhase3TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        if (url === '/api/v1/auth/otp/request' && method === 'POST') {
          return createJsonResponse(202, { challengeId: 'ch-m', expiresAt: '2026-07-10T12:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify' && method === 'POST') {
          return createJsonResponse(200, {
            accessToken: 'at-m',
            accessTokenExpiresAt: '2026-07-10T12:15:00.000Z',
            refreshToken: 'rt-m',
            refreshTokenExpiresAt: '2026-08-09T12:00:00.000Z',
            user: { userId: 'u-self', displayName: '自分', friendCode: 'SELF0001', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url === '/api/v1/sync/bootstrap' && method === 'GET') {
          return createJsonResponse(
            200,
            createBootstrapPayload({
              guests: [
                { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [baseRule],
              sessions: [serverSession],
            })
          );
        }
        if (url === '/api/v1/sessions/sess-shared-1/ws-ticket' && method === 'POST') {
          return createJsonResponse(200, {
            ticket: 'wst-mut',
            expiresAt: '2026-07-10T12:01:00.000Z',
            gameSessionId: 'sess-shared-1',
          });
        }
        if (url === '/api/v1/sessions/sess-shared-1/mutations' && method === 'POST') {
          restMutations.push(body);
          serverSession = {
            ...serverSession,
            lockVersion: body.baseVersion + 1,
            pointRateAmount: body.payload?.pointRateAmount ?? serverSession.pointRateAmount,
            chipRateAmount: body.payload?.chipRateAmount ?? serverSession.chipRateAmount,
          };
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            commandType: body.commandType,
            lockVersion: serverSession.lockVersion,
            session: serverSession,
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-shared-1"]').click();
    await env.app.lastRoomConnectResult();
    const ws = env.sockets[0];
    ws.open();
    ws.receiveJson({
      type: 'snapshot',
      session: serverSession,
      lockVersion: 1,
      onlineCount: 2,
    });

    // 1. WS 接続中に換算更新 → REST ではなく WebSocket sendMutation が送信される
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="1"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();

    assert.equal(restMutations.length, 0);
    assert.equal(ws.sentFrames.length, 1);
    assert.equal(ws.sentFrames[0].type, 'mutate');
    assert.equal(ws.sentFrames[0].commandType, 'UPDATE_RATES');
    assert.equal(ws.sentFrames[0].baseVersion, 1);

    // サーバーから ack 返却 → キュー消化・v2 同期
    serverSession = { ...serverSession, lockVersion: 2, pointRateAmount: 100 };
    ws.receiveJson({
      type: 'ack',
      mutationId: ws.sentFrames[0].mutationId,
      commandType: 'UPDATE_RATES',
      lockVersion: 2,
      session: serverSession,
    });
    await env.app.lastSyncFlushResult();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(restMutations.length, 0);

    // 2. WS 経由の 409 conflict → REST フォールバックせず既存 409 競合解決モーダルへ合流
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="2"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();

    assert.equal(ws.sentFrames.length, 2);
    const conflictMutId = ws.sentFrames[1].mutationId;
    const serverLatestV4 = { ...serverSession, lockVersion: 4, pointRateAmount: 150 };
    ws.receiveJson({
      type: 'conflict',
      mutationId: conflictMutId,
      serverVersion: 4,
      latestSnapshot: serverLatestV4,
      error: {
        code: 'VERSION_CONFLICT',
        message: '他の端末で更新されているため競合しました。',
      },
    });
    await env.app.lastSyncFlushResult();
    assert.equal(restMutations.length, 0);
    assert.equal(env.app.pendingMutationQueue().hasConflict(), true);
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '同期の競合が発生しました');
    assert.equal(
      env.modalRoot.querySelector('[data-conflict-server-version]').getAttribute('data-conflict-server-version'),
      '4'
    );

    // 「最新を取り込む」で解決
    env.modalRoot.querySelector('[data-action="resolve-conflict-accept-server"]').click();
    assert.equal(env.app.pendingMutationQueue().hasConflict(), false);
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(env.root.querySelector('#rate-input').value, '150');
    serverSession = serverLatestV4;

    // 3. WS 送信失敗（throwOnSend）→ 失敗した WS 送信と同一 mutationId で既存 REST mutateSession へフォールバック
    ws.throwOnSend = true;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="3"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();
    assert.equal(ws.failedSendFrames.length, 1);
    assert.equal(restMutations.length, 1);
    assert.equal(restMutations[0].mutationId, ws.failedSendFrames[0].mutationId);
    assert.equal(restMutations[0].commandType, 'UPDATE_RATES');
    assert.equal(restMutations[0].payload.pointRateAmount, 300);
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    ws.throwOnSend = false;

    // 4. session_deleted 受信: 未送信キュー除去・ローカル削除永続化・モーダル閉鎖・00500 遷移・確認通知表示
    env.app.pendingMutationQueue().enqueue({
      mutationId: 'mut-before-remote-delete',
      sessionId: 'sess-shared-1',
      baseVersion: serverSession.lockVersion,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 400, chipRateAmount: 100 },
    });
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '閲覧・参加用URL（QR）');

    ws.receiveJson({
      type: 'session_deleted',
      gameSessionId: 'sess-shared-1',
      lockVersion: serverSession.lockVersion + 1,
      deletedDatetime: '2026-07-10T12:20:00.000Z',
    });

    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.equal(env.app.pendingMutationQueue().countForSession('sess-shared-1'), 0);
    assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(env.root.querySelector('[data-session-card="sess-shared-1"]'), null);
    const persistedAfterDelete = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(persistedAfterDelete.sessions.length, 0);
    const noticeBanner = env.root.querySelector('[data-cloud-notice]');
    assert.ok(noticeBanner);
    assert.match(noticeBanner.textContent, /他の参加メンバーによってこの共有対局が削除されました/);
    assert.match(env.toastRoot.textContent, /削除されました/);

    // 確認通知の閉じるボタンでバナー解除
    noticeBanner.querySelector('[data-action="clear-notice"]').click();
    assert.equal(env.root.querySelector('[data-cloud-notice]'), null);
  });

  it('WS接続中の共有対局自己削除（二重送信防止・REST 1回完了・URLキャッシュ破棄）と handleRoomError（400送信中委譲・401/403再接続抑止・500接続中通知・410削除遷移）を検証する', async () => {
    const baseRule = createSampleRule();
    const sharedSession1 = createCloudSessionSnapshot({
      gameSessionId: 'sess-self-del',
      shareScopeType: 'SHARED',
      lockVersion: 1,
      publicShare: null,
    });
    const sharedSession2 = createCloudSessionSnapshot({
      gameSessionId: 'sess-err-room',
      gameDate: '2026-07-08',
      shareScopeType: 'SHARED',
      lockVersion: 1,
      publicShare: null,
    });
    const restMutations = [];
    const wsTicketCalls = [];
    let ticketSeq = 1;

    const env = mountPhase3TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        if (url === '/api/v1/auth/otp/request' && method === 'POST') {
          return createJsonResponse(202, { challengeId: 'ch-e', expiresAt: '2026-07-10T12:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify' && method === 'POST') {
          return createJsonResponse(200, {
            accessToken: 'at-e',
            accessTokenExpiresAt: '2026-07-10T12:15:00.000Z',
            refreshToken: 'rt-e',
            refreshTokenExpiresAt: '2026-08-09T12:00:00.000Z',
            user: { userId: 'u-self', displayName: '自分', friendCode: 'SELF0001', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url === '/api/v1/sync/bootstrap' && method === 'GET') {
          return createJsonResponse(
            200,
            createBootstrapPayload({
              guests: [
                { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [baseRule],
              sessions: [sharedSession1, sharedSession2],
            })
          );
        }
        if (url.endsWith('/ws-ticket') && method === 'POST') {
          const sid = decodeURIComponent(url.slice('/api/v1/sessions/'.length, -'/ws-ticket'.length));
          wsTicketCalls.push(sid);
          return createJsonResponse(200, {
            ticket: `wst-err-${ticketSeq++}`,
            expiresAt: '2026-07-10T12:01:00.000Z',
            gameSessionId: sid,
          });
        }
        if (url === '/api/v1/sessions/sess-self-del/public-share' && method === 'PUT') {
          return createJsonResponse(200, {
            publicShare: {
              publicToken: 'tok-cached-before-del',
              publicEnabled: true,
              guestJoinEnabled: false,
              tokenRotatedDatetime: '2026-07-10T12:00:00.000Z',
              expiresDatetime: null,
              lockVersion: 1,
            },
            shareUrl: 'https://custom-share.example.com/s/tok-cached-before-del',
          });
        }
        if (url.endsWith('/mutations') && method === 'POST') {
          const sid = decodeURIComponent(url.slice('/api/v1/sessions/'.length, -'/mutations'.length));
          restMutations.push({ sessionId: sid, ...body });
          if (body.commandType === 'DELETE_SESSION') {
            return createJsonResponse(200, {
              mutationId: body.mutationId,
              commandType: 'DELETE_SESSION',
              deleted: true,
              gameSessionId: sid,
              sessionStatus: 'DELETED',
              lockVersion: body.baseVersion + 1,
              deletedDatetime: '2026-07-10T12:25:00.000Z',
            });
          }
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // ① WS 接続中の共有対局自己削除: URL キャッシュ保存 → 対局設定から削除 → WS へ DELETE_SESSION を送らず REST 1回のみ送信
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-self-del"]').click();
    await env.app.lastRoomConnectResult();
    const ws1 = env.sockets[0];
    ws1.open();
    ws1.receiveJson({
      type: 'snapshot',
      session: sharedSession1,
      lockVersion: 1,
      onlineCount: 2,
    });

    // 公開 ON でカスタム shareUrl をキャッシュに積む（対局設定モーダル → 対局を共有）
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();
    env.modalRoot.querySelector('[data-action="toggle-public-share"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(
      env.app.resolvePublicShareUrl('sess-self-del', { publicToken: 'tok-cached-before-del' }),
      'https://custom-share.example.com/s/tok-cached-before-del'
    );
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 対局設定モーダル → 共有対局を削除
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastSyncFlushResult();

    // WebSocket に DELETE_SESSION フレームは送信されず、REST 1回のみで完了する
    assert.equal(ws1.sentFrames.filter((f) => f.commandType === 'DELETE_SESSION').length, 0);
    assert.equal(ws1.failedSendFrames.length, 0);
    assert.equal(restMutations.length, 1);
    assert.equal(restMutations[0].sessionId, 'sess-self-del');
    assert.equal(restMutations[0].commandType, 'DELETE_SESSION');
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    // URL キャッシュが破棄されている（custom-share.example.com ではなく既定オリジンへ戻る）
    assert.equal(
      env.app.resolvePublicShareUrl('sess-self-del', { publicToken: 'tok-cached-before-del' }),
      'https://janbo.example.com/s/tok-cached-before-del'
    );

    // ② handleRoomError の各分岐検証（sess-err-room を開いて接続）
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-err-room"]').click();
    await env.app.lastRoomConnectResult();
    const ws2 = env.sockets[1];
    ws2.open();
    ws2.receiveJson({
      type: 'snapshot',
      session: sharedSession2,
      lockVersion: 1,
      onlineCount: 2,
    });

    // (a) 接続維持中の status >= 500 はエラーバナー＆トーストで明示通知される（接続自体は維持）
    ws2.receiveJson({
      type: 'error',
      status: 503,
      code: 'STORAGE_UNAVAILABLE',
      message: '一時的にサーバーへ保存できませんでした。',
    });
    assert.match(env.root.querySelector('.banner-error').textContent, /一時的にサーバーへ保存できませんでした/);
    assert.match(env.toastRoot.textContent, /一時的にサーバーへ保存できませんでした/);
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);
    env.root.querySelector('[data-action="clear-error"]').click();

    // (b) キュー送信中（isFlushing）に status === 400 を受信してもキュー側エラー処理へ委譲され #roomConnectBlockedSessionId は設定されない
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="9"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(ws2.sentFrames.length, 1);
    ws2.receiveJson({
      type: 'error',
      mutationId: ws2.sentFrames[0].mutationId,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: '入力値が不正です。',
    });
    await env.app.lastSyncFlushResult();
    assert.equal(env.app.pendingMutationQueue().hasPermanentError(), true);
    assert.match(env.root.querySelector('.banner-error').textContent, /クラウド同期エラー: 入力値が不正です/);
    assert.equal(env.app.sessionRoomConnection().isConnected(), true);

    // 未送信を破棄（handleDiscardSessionSyncError）で正常復帰
    env.root.querySelector('[data-action="discard-session-sync-error"]').click();
    assert.equal(env.app.pendingMutationQueue().hasPermanentError(), false);

    // (c) 403 Forbidden（非リトライ権限エラー）: 切断＋エラー明示通知＋再描画時の無限再接続を抑止
    const ticketCountBefore403 = wsTicketCalls.length;
    ws2.receiveJson({
      type: 'error',
      status: 403,
      code: 'FORBIDDEN',
      message: 'この共有対局へのアクセス権限がありません。',
    });
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.match(env.root.querySelector('.banner-error').textContent, /アクセス権限がありません/);
    assert.equal(wsTicketCalls.length, ticketCountBefore403);
    // 再描画してもブロック中は自動再接続しない
    env.app.render();
    assert.equal(wsTicketCalls.length, ticketCountBefore403);

    // 画面離脱→再入室でブロック解除され再接続できる → 401 Unauthorized で切断・エラー明示・再接続抑止
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-err-room"]').click();
    await env.app.lastRoomConnectResult();
    assert.equal(wsTicketCalls.length, ticketCountBefore403 + 1);
    const ws3 = env.sockets[2];
    ws3.open();
    ws3.receiveJson({
      type: 'error',
      status: 401,
      code: 'UNAUTHORIZED',
      message: '認証セッションが期限切れです。',
    });
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.match(env.root.querySelector('.banner-error').textContent, /認証セッションが期限切れ/);
    env.app.render();
    assert.equal(wsTicketCalls.length, ticketCountBefore403 + 1);

    // 再度画面離脱→再入室で再接続 → 410 Gone 受信で削除＆00500 遷移
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-err-room"]').click();
    await env.app.lastRoomConnectResult();
    assert.equal(wsTicketCalls.length, ticketCountBefore403 + 2);
    const ws4 = env.sockets[3];
    ws4.open();
    ws4.receiveJson({
      type: 'error',
      status: 410,
      code: 'SESSION_DELETED',
      message: 'この対局は既に削除されています。',
    });
    assert.equal(env.app.sessionRoomConnection().connectionState(), 'disconnected');
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.length, 0);
    assert.match(env.root.querySelector('[data-cloud-notice]').textContent, /既に削除/);
  });
});

describe('UI検証 Phase 3: 閲覧共有モーダル（00100・00200×PRIVATE/SHARED・ON/OFF・URLコピー・QrCodeSvg・確認付き再発行・409/410・360px・単一HTMLビルド）', () => {
  it('未ログイン・file:・クラウド未登録対局では閲覧共有ボタンを非表示にし、ログイン済み PRIVATE/SHARED の 00100/00200 で ON/OFF・二重送信抑止・コピー・QR・確認付き再発行を検証する', async () => {
    // 1. 未ログイン時（ローカル対局）: 00100・00200 で閲覧共有ボタン非表示
    const unauthEnv = mountPhase3TestApp((store) => {
      const p1 = store.addPlayer({ id: 'p1', name: 'A' });
      const p2 = store.addPlayer({ id: 'p2', name: 'B' });
      const p3 = store.addPlayer({ id: 'p3', name: 'C' });
      const p4 = store.addPlayer({ id: 'p4', name: 'D' });
      store.createSession({
        id: 'local-only-1',
        date: '2026-07-10',
        ruleId: store.rules().first().id(),
        playerIds: [p1.id(), p2.id(), p3.id(), p4.id()],
        rate: 50,
        chipPrice: 100,
      });
    });
    unauthEnv.root.querySelector('[data-action="open-session"][data-session-id="local-only-1"]').click();
    assert.equal(unauthEnv.root.querySelector('[data-action="open-public-share-modal"]'), null);
    unauthEnv.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(unauthEnv.root.querySelector('[data-action="open-public-share-modal"]'), null);

    // 2. file: 環境: 閲覧共有ボタン非表示かつ外部通信・WebSocket生成なし
    let fileFetchCalled = false;
    const fileEnv = mountPhase3TestApp(
      (store) => {
        const p1 = store.addPlayer({ id: 'p1', name: 'A' });
        const p2 = store.addPlayer({ id: 'p2', name: 'B' });
        const p3 = store.addPlayer({ id: 'p3', name: 'C' });
        const p4 = store.addPlayer({ id: 'p4', name: 'D' });
        store.createSession({
          id: 'file-only-1',
          date: '2026-07-10',
          ruleId: store.rules().first().id(),
          playerIds: [p1.id(), p2.id(), p3.id(), p4.id()],
          rate: 50,
          chipPrice: 100,
        });
      },
      {
        location: { protocol: 'file:', pathname: '/index.html', search: '' },
        fetch: async () => {
          fileFetchCalled = true;
          return createJsonResponse(200, {});
        },
      }
    );
    fileEnv.root.querySelector('[data-action="open-session"][data-session-id="file-only-1"]').click();
    assert.equal(fileEnv.root.querySelector('[data-action="open-public-share-modal"]'), null);
    assert.equal(fileFetchCalled, false);
    assert.equal(fileEnv.sockets.length, 0);

    // 3. ログイン済み PRIVATE / SHARED 双方・00100 / 00200 双方での完全フロー
    const baseRule = createSampleRule();
    const privateSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-priv-share',
      gameDate: '2026-07-10',
      shareScopeType: 'PRIVATE',
      lockVersion: 1,
      publicShare: null,
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-taro', displayName: '太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-jiro', displayName: '次郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-saburo', displayName: '三郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
    });
    const sharedSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-shared-share',
      gameDate: '2026-07-09',
      shareScopeType: 'SHARED',
      lockVersion: 1,
      publicShare: null,
    });

    const apiCalls = [];
    let releaseFirstToggle = null;
    let publicShareState = null;

    const env = mountPhase3TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        if (url === '/api/v1/auth/otp/request' && method === 'POST') {
          return createJsonResponse(202, { challengeId: 'ch-ps', expiresAt: '2026-07-10T12:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify' && method === 'POST') {
          return createJsonResponse(200, {
            accessToken: 'at-ps',
            accessTokenExpiresAt: '2026-07-10T12:15:00.000Z',
            refreshToken: 'rt-ps',
            refreshTokenExpiresAt: '2026-08-09T12:00:00.000Z',
            user: { userId: 'u-self', displayName: '自分', friendCode: 'SELF0001', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url === '/api/v1/sync/bootstrap' && method === 'GET') {
          return createJsonResponse(
            200,
            createBootstrapPayload({
              guests: [
                { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [baseRule],
              sessions: [privateSession, sharedSession],
            })
          );
        }
        if (url.endsWith('/ws-ticket') && method === 'POST') {
          return createJsonResponse(200, {
            ticket: 'wst-ps',
            expiresAt: '2026-07-10T12:01:00.000Z',
            gameSessionId: 'sess-shared-share',
          });
        }
        if (url === '/api/v1/sessions/sess-priv-share/public-share' && method === 'PUT') {
          apiCalls.push({ kind: 'update', body });
          if (apiCalls.length === 1) {
            await new Promise((resolvePromise) => {
              releaseFirstToggle = resolvePromise;
            });
          }
          const nextGuestJoin =
            body.publicEnabled === false
              ? false
              : body.guestJoinEnabled !== undefined
                ? Boolean(body.guestJoinEnabled)
                : Boolean(publicShareState?.guestJoinEnabled ?? false);
          publicShareState = {
            publicToken: publicShareState ? publicShareState.publicToken : 'tok-pub-initial-1111',
            publicEnabled: body.publicEnabled,
            guestJoinEnabled: nextGuestJoin,
            tokenRotatedDatetime: '2026-07-10T12:00:00.000Z',
            expiresDatetime: null,
            lockVersion: publicShareState ? publicShareState.lockVersion + 1 : 1,
          };
          return createJsonResponse(200, {
            publicShare: publicShareState,
            shareUrl: `https://janbo.example.com/s/${publicShareState.publicToken}`,
          });
        }
        if (url === '/api/v1/sessions/sess-priv-share/public-share/rotate' && method === 'POST') {
          apiCalls.push({ kind: 'rotate', body });
          publicShareState = {
            ...publicShareState,
            publicToken: 'tok-pub-rotated-2222',
            tokenRotatedDatetime: '2026-07-10T12:05:00.000Z',
            lockVersion: publicShareState.lockVersion + 1,
          };
          return createJsonResponse(200, {
            publicShare: publicShareState,
            shareUrl: `https://janbo.example.com/s/${publicShareState.publicToken}`,
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // まず PRIVATE 対局を 00100 と 00200 で確認（上部バー非表示・対局設定モーダル内に集約）
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-priv-share"]').click();
    assert.equal(env.root.querySelector('[data-action="open-public-share-modal"]'), null, '00100 上部バーには常時ボタンを置かない');
    env.root.querySelector('[data-action="open-edit-session"]').click();
    assert.ok(env.modalRoot.querySelector('[data-action="open-public-share-modal"]'));
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(env.root.querySelector('[data-action="open-public-share-modal"]'), null, '00200 上部バーには常時ボタンを置かない');

    // 00200 の対局設定モーダルから対局共有モーダルを起動
    env.root.querySelector('[data-action="open-edit-session"]').click();
    const shareModalTriggerBtn = env.modalRoot.querySelector('[data-action="open-public-share-modal"]');
    assert.equal(shareModalTriggerBtn.textContent.trim(), '閲覧・参加用URL（QR）');
    shareModalTriggerBtn.click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '閲覧・参加用URL（QR）');
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-audience-note]').textContent,
      '参加中のフレンドの対局一覧には自動共有されます。URL・QRは未フレンドの同卓者やアプリ未導入の方・観戦者向けです。'
    );
    assert.equal(env.modalRoot.querySelector('[data-public-share-status]').getAttribute('data-public-share-status'), 'off');
    assert.equal(env.modalRoot.querySelector('[data-public-share-url]'), null);

    // 公開 ON クリック → 処理中は disabled & aria-busy="true" で二重送信・閉鎖抑止
    const toggleOnBtn = env.modalRoot.querySelector('[data-action="toggle-public-share"]');
    toggleOnBtn.click();
    const pendingTogglePromise = env.app.lastCloudActionResult();
    const busyToggleBtn = env.modalRoot.querySelector('[data-action="toggle-public-share"]');
    assert.equal(busyToggleBtn.disabled, true);
    assert.equal(busyToggleBtn.getAttribute('aria-busy'), 'true');
    // 二重クリックしてもAPI呼び出しは増えず、Escapeでも閉じられない
    busyToggleBtn.click();
    env.doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '閲覧・参加用URL（QR）');
    assert.equal(apiCalls.length, 1);
    assert.deepEqual(apiCalls[0], { kind: 'update', body: { publicEnabled: true } });

    // 完了後に公開 ON・案内文継続表示・ゲスト枠参加許可（初期 OFF）・URL・QRコード表示・コピー動作
    releaseFirstToggle();
    await pendingTogglePromise;
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-audience-note]').textContent,
      '参加中のフレンドの対局一覧には自動共有されます。URL・QRは未フレンドの同卓者やアプリ未導入の方・観戦者向けです。'
    );
    assert.equal(env.modalRoot.querySelector('[data-public-share-status]').getAttribute('data-public-share-status'), 'on');
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-guest-join-status]').getAttribute('data-public-share-guest-join-status'),
      'off'
    );
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-url]').textContent,
      'https://janbo.example.com/s/tok-pub-initial-1111'
    );
    assert.ok(env.modalRoot.querySelector('[data-public-share-qr] svg'));

    // 未引き継ぎゲスト枠があるため「ゲスト枠の参加（引き継ぎ）を許可」ON/OFF 切替が可能
    env.modalRoot.querySelector('[data-action="toggle-public-share-guest-join"]').click();
    await env.app.lastCloudActionResult();
    assert.deepEqual(apiCalls[1], {
      kind: 'update',
      body: { publicEnabled: true, guestJoinEnabled: true, baseVersion: 1 },
    });
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-guest-join-status]').getAttribute('data-public-share-guest-join-status'),
      'on'
    );

    env.modalRoot.querySelector('[data-action="copy-public-share-url"]').click();
    assert.equal(
      env.copiedTexts[env.copiedTexts.length - 1],
      'https://janbo.example.com/s/tok-pub-initial-1111'
    );

    // URLを再発行: 確認ステップあり（キャンセル時は API 非呼出、確定時に rotatePublicShare 実行）
    env.modalRoot.querySelector('[data-action="confirm-rotate-public-share"]').click();
    const confirmBox = env.modalRoot.querySelector('[data-public-share-rotate-confirm]');
    assert.ok(confirmBox);
    assert.match(confirmBox.textContent, /旧URLは即時に無効/);
    assert.equal(apiCalls.length, 2);

    env.modalRoot.querySelector('[data-action="cancel-rotate-public-share"]').click();
    assert.equal(env.modalRoot.querySelector('[data-public-share-rotate-confirm]'), null);
    assert.equal(apiCalls.length, 2);

    env.modalRoot.querySelector('[data-action="confirm-rotate-public-share"]').click();
    env.modalRoot.querySelector('[data-action="execute-rotate-public-share"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(apiCalls.length, 3);
    assert.deepEqual(apiCalls[2], { kind: 'rotate', body: { baseVersion: 2 } });
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-url]').textContent,
      'https://janbo.example.com/s/tok-pub-rotated-2222'
    );
    assert.ok(env.modalRoot.querySelector('[data-public-share-qr] svg'));
    assert.match(env.modalRoot.querySelector('[data-public-share-notice]').textContent, /旧URLは即時に無効/);

    // 確認ステップを開く際に前回の再発行完了通知（noticeMessage）がクリアされる
    env.modalRoot.querySelector('[data-action="confirm-rotate-public-share"]').click();
    assert.equal(env.modalRoot.querySelector('[data-public-share-notice]'), null);
    env.modalRoot.querySelector('[data-action="cancel-rotate-public-share"]').click();

    // 公開 OFF 切替（既存設定ありのため baseVersion: 3・guestJoinEnabled: false を送信）
    env.modalRoot.querySelector('[data-action="toggle-public-share"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(apiCalls.length, 4);
    assert.deepEqual(apiCalls[3], {
      kind: 'update',
      body: { publicEnabled: false, guestJoinEnabled: false, baseVersion: 3 },
    });
    assert.equal(env.modalRoot.querySelector('[data-public-share-status]').getAttribute('data-public-share-status'), 'off');
    assert.equal(env.modalRoot.querySelector('[data-public-share-url]'), null);
    assert.equal(env.modalRoot.querySelector('[data-public-share-qr]'), null);
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // SHARED 対局でも 00100・00200 双方の対局設定モーダルから対局共有モーダルを起動可能
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-shared-share"]').click();
    env.root.querySelector('[data-action="open-edit-session"]').click();
    assert.ok(env.modalRoot.querySelector('[data-action="open-public-share-modal"]'));
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '閲覧・参加用URL（QR）');
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    env.root.querySelector('[data-action="open-edit-session"]').click();
    assert.ok(env.modalRoot.querySelector('[data-action="open-public-share-modal"]'));
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    env.app.sessionRoomConnection().disconnect();
  });

  it('閲覧共有モーダルの 409 競合最新反映通知・410 削除済遷移・CSS定量基準（360px/44px）・単一HTMLビルド互換を検証する', async () => {
    const baseRule = createSampleRule();
    const sessionA = createCloudSessionSnapshot({
      gameSessionId: 'sess-conflict-410',
      shareScopeType: 'PRIVATE',
      lockVersion: 1,
      publicShare: {
        publicToken: 'tok-v1-stale',
        publicEnabled: true,
        guestJoinEnabled: false,
        tokenRotatedDatetime: '2026-07-10T11:00:00.000Z',
        expiresDatetime: null,
        lockVersion: 1,
      },
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-taro', displayName: '太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-jiro', displayName: '次郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-saburo', displayName: '三郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
    });

    const sessionB = createCloudSessionSnapshot({
      gameSessionId: 'sess-toggle-410',
      gameDate: '2026-07-09',
      shareScopeType: 'PRIVATE',
      lockVersion: 1,
      publicShare: null,
      participants: sessionA.participants,
    });

    const updateCalls = [];
    const rotateVersions = [];
    let nextCallIs410 = false;
    let nextToggleIs410 = false;

    const env = mountPhase3TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        if (url === '/api/v1/auth/otp/request' && method === 'POST') {
          return createJsonResponse(202, { challengeId: 'ch-err', expiresAt: '2026-07-10T12:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify' && method === 'POST') {
          return createJsonResponse(200, {
            accessToken: 'at-err',
            accessTokenExpiresAt: '2026-07-10T12:15:00.000Z',
            refreshToken: 'rt-err',
            refreshTokenExpiresAt: '2026-08-09T12:00:00.000Z',
            user: { userId: 'u-self', displayName: '自分', friendCode: 'SELF0001', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url === '/api/v1/sync/bootstrap' && method === 'GET') {
          return createJsonResponse(
            200,
            createBootstrapPayload({
              guests: [
                { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
                { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [baseRule],
              sessions: [sessionA, sessionB],
            })
          );
        }
        if (url === '/api/v1/sessions/sess-conflict-410/public-share' && method === 'PUT') {
          updateCalls.push(body);
          if (body.baseVersion === 1) {
            return createJsonResponse(409, {
              error: {
                code: 'VERSION_CONFLICT',
                message: '他端末で公開状態が変更されています。',
                details: {
                  publicShare: {
                    publicToken: 'tok-v2-from-toggle-409',
                    publicEnabled: true,
                    guestJoinEnabled: false,
                    tokenRotatedDatetime: '2026-07-10T11:20:00.000Z',
                    expiresDatetime: null,
                    lockVersion: 2,
                  },
                },
              },
            });
          }
          if (nextToggleIs410) {
            return createJsonResponse(410, {
              error: {
                code: 'SESSION_DELETED',
                message: 'この対局は既に削除されています。',
              },
            });
          }
        }
        if (url === '/api/v1/sessions/sess-conflict-410/public-share/rotate' && method === 'POST') {
          rotateVersions.push(body.baseVersion);
          if (body.baseVersion === 2) {
            return createJsonResponse(409, {
              error: {
                code: 'VERSION_CONFLICT',
                message: '他の端末で閲覧共有設定が更新されています。',
                details: {
                  publicShare: {
                    publicToken: 'tok-v3-latest-from-server',
                    publicEnabled: true,
                    guestJoinEnabled: false,
                    tokenRotatedDatetime: '2026-07-10T11:30:00.000Z',
                    expiresDatetime: null,
                    lockVersion: 3,
                  },
                },
              },
            });
          }
          if (nextCallIs410) {
            return createJsonResponse(410, {
              error: {
                code: 'SESSION_DELETED',
                message: 'この対局は既に削除されています。',
              },
            });
          }
        }
        if (url === '/api/v1/sessions/sess-toggle-410/public-share' && method === 'PUT') {
          updateCalls.push(body);
          return createJsonResponse(410, {
            error: {
              code: 'SESSION_DELETED',
              message: 'この対局は既に削除されています。',
            },
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-conflict-410"]').click();
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();

    // 初期 URL（v1）が表示されている
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-url]').textContent,
      'https://janbo.example.com/s/tok-v1-stale'
    );

    // 1a. updatePublicShare（公開 OFF）での 409 競合: 最新 publicShare（v2）反映＆通知
    env.modalRoot.querySelector('[data-action="toggle-public-share"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(updateCalls.length, 1);
    assert.deepEqual(updateCalls[0], { publicEnabled: false, guestJoinEnabled: false, baseVersion: 1 });
    assert.match(env.modalRoot.querySelector('[data-public-share-error]').textContent, /他端末で公開状態が変更/);
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-url]').textContent,
      'https://janbo.example.com/s/tok-v2-from-toggle-409'
    );

    // 1b. rotatePublicShare での 409 競合: 新 baseVersion: 2 が送信され、最新 publicShare（v3）反映＆通知
    env.modalRoot.querySelector('[data-action="confirm-rotate-public-share"]').click();
    env.modalRoot.querySelector('[data-action="execute-rotate-public-share"]').click();
    await env.app.lastCloudActionResult();

    assert.deepEqual(rotateVersions, [2]);
    assert.match(env.modalRoot.querySelector('[data-public-share-error]').textContent, /他の端末で閲覧共有設定が更新/);
    assert.equal(
      env.modalRoot.querySelector('[data-public-share-url]').textContent,
      'https://janbo.example.com/s/tok-v3-latest-from-server'
    );
    assert.equal(env.modalRoot.querySelector('[data-public-share-rotate-confirm]'), null);

    // 2a. rotatePublicShare での 410 削除済: 新 baseVersion: 3 が送信され、削除処理＆00500 遷移
    nextCallIs410 = true;
    env.modalRoot.querySelector('[data-action="confirm-rotate-public-share"]').click();
    env.modalRoot.querySelector('[data-action="execute-rotate-public-share"]').click();
    await env.app.lastCloudActionResult();

    assert.deepEqual(rotateVersions, [2, 3]);
    assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.length, 1);
    assert.ok(env.root.querySelector('[data-cloud-notice]'));
    assert.match(env.root.querySelector('[data-cloud-notice]').textContent, /既に削除/);

    // 2b. updatePublicShare（公開 ON/OFF）での 410 削除済: 削除処理＆00500 遷移
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-toggle-410"]').click();
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();
    env.modalRoot.querySelector('[data-action="toggle-public-share"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.length, 0);
    assert.match(env.root.querySelector('[data-cloud-notice]').textContent, /既に削除/);

    // 3. CSS 定量基準確認（360px 横はみ出し抑止・タップ領域 44×44px 以上・URL 折り返し・3人麻雀切替ボタン）
    const css = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(css, /\.sync-bar-btn\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/s);
    assert.match(css, /\.public-share-actions\s+\.btn\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/s);
    assert.match(css, /\.public-share-url-box\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/s);
    assert.match(css, /\.public-share-rotate-confirm\s*\{[^}]*max-width:\s*100%/s);
    assert.match(css, /\.rule-format-btn,\s*\.stats-format-btn\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/s);
    assert.match(css, /\.session-format-badge\s*\{/s);

    // 4. 単一HTMLビルド検証: GameFormat・SessionRoomConnection・閲覧共有モーダルが含まれ file: 環境でエラー・外部通信ゼロで動作
    const builder = new SingleFileHtmlBuilder(rootDir);
    const html = builder.buildHtmlString();
    assert.doesNotMatch(html, /<script[^>]+src\s*=/i);
    assert.match(html, /class GameFormat/);
    assert.match(html, /class SessionRoomConnection/);
    assert.match(html, /renderPublicShareModalContent/);
    assert.match(html, /syncSessionRoomConnection/);

    const bundle = builder.buildBundleScript();
    const sandbox = {
      document: { readyState: 'loading', addEventListener() {}, getElementById: () => null },
      window: { location: { protocol: 'file:' }, navigator: {}, addEventListener() {} },
      navigator: {},
      TextEncoder,
      URLSearchParams,
      console,
    };
    vm.runInNewContext(bundle, sandbox);
  });

  it('3人麻雀セット (THREE_PLAYER) の共有対局でリアルタイム session_updated スナップショット反映と閲覧共有公開ONが整合動作する (SCN-MJA-021 / SCN-MJA-022)', async () => {
    const sanmaRule = {
      scoringRuleId: 'rule-sanma-0-20',
      ruleName: '三麻定番 (0-20)',
      gameFormatType: 'THREE_PLAYER',
      isPreset: true,
      startScoreAmount: 35000,
      returnScoreAmount: 40000,
      uma1stTenth: 200,
      uma2ndTenth: 0,
      uma3rdTenth: -200,
      uma4thTenth: null,
      roundingUnitAmount: 1000,
      roundingMethodType: 'goshya',
      tieRuleType: 'split',
      tobiEnabled: true,
      tobiBonusTenth: 100,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenaltyTenth: 0,
      yakitoriModeType: 'top',
      displayOrder: 0,
      lockVersion: 1,
    };
    const initialSanmaSession = {
      gameSessionId: 'sess-sanma-rt',
      gameDate: '2026-08-12',
      gameFormatType: 'THREE_PLAYER',
      memoText: '三麻リアルタイム',
      inputModeType: 'raw',
      scoringRuleId: sanmaRule.scoringRuleId,
      appliedRule: createAppliedRuleFromSpec(sanmaRule),
      pointRateAmount: 50,
      chipRateAmount: 100,
      tableFeeSplitType: 'equal',
      shareScopeType: 'SHARED',
      sessionStatus: 'ACTIVE',
      createdUserId: 'u-self',
      lockVersion: 1,
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'USER', userId: 'u-friend', ownerUserId: null, guestPlayerId: null, displayName: '花子', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-taro', displayName: '太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [],
      settledTransfers: [],
      publicShare: null,
    };

    const sockets = [];
    const env = mountPhase3TestApp(undefined, {
      webSocketFactory: (url) => {
        const ws = new FakeWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        if (url === '/api/v1/auth/otp/request' && method === 'POST') {
          return createJsonResponse(202, { challengeId: 'ch-3p', expiresAt: '2026-08-12T12:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify' && method === 'POST') {
          return createJsonResponse(200, {
            accessToken: 'at-3p-rt',
            accessTokenExpiresAt: '2026-08-12T12:15:00.000Z',
            refreshToken: 'rt-3p-rt',
            refreshTokenExpiresAt: '2026-09-11T12:00:00.000Z',
            user: { userId: 'u-self', displayName: '自分', friendCode: 'SELF0001', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url === '/api/v1/sync/bootstrap' && method === 'GET') {
          return createJsonResponse(
            200,
            createBootstrapPayload({
              guests: [
                { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [createSampleRule(), sanmaRule],
              sessions: [initialSanmaSession],
            })
          );
        }
        if (url === '/api/v1/sessions/sess-sanma-rt/ws-ticket' && method === 'POST') {
          return createJsonResponse(200, {
            ticket: 'tk-sanma-rt',
            expiresAt: '2026-08-12T12:01:00.000Z',
            gameSessionId: 'sess-sanma-rt',
          });
        }
        if (url === '/api/v1/sessions/sess-sanma-rt/public-share' && method === 'PUT') {
          return createJsonResponse(200, {
            publicShare: {
              publicToken: 'tok-sanma-pub',
              publicEnabled: true,
              guestJoinEnabled: false,
              tokenRotatedDatetime: '2026-08-12T12:00:00.000Z',
              expiresDatetime: null,
              lockVersion: 1,
            },
            shareUrl: 'https://jantaku.app/s/tok-sanma-pub',
          });
        }
        throw new Error(`Unexpected fetch: ${method} ${url}`);
      },
    });

    // ログインして 3人セット共有対局を開く
    await loginViaEmailOtp(env);

    env.root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(
      env.root.querySelector('[data-session-card="sess-sanma-rt"] [data-session-format-badge="THREE_PLAYER"]').textContent,
      '三麻'
    );
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-sanma-rt"]').click();
    await env.app.lastRoomConnectResult();
    assert.equal(sockets.length, 1);
    sockets[0].open();

    // 他端末から 3人半荘1戦が追加された session_updated を受信
    const updatedSanmaSession = {
      ...initialSanmaSession,
      lockVersion: 2,
      halfGames: [
        {
          halfGameId: 'hg-sanma-rt-1',
          halfGameNo: 1,
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 35000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 25000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
          ],
        },
      ],
    };
    sockets[0].receiveJson({
      type: 'session_updated',
      gameSessionId: 'sess-sanma-rt',
      lockVersion: 2,
      session: updatedSanmaSession,
    });
    assert.equal(env.root.querySelectorAll('.game-row').length, 1);
    assert.equal(env.root.querySelector('[data-score-footer-points="u-self"]').textContent, '+40');

    // 対局設定モーダルから閲覧共有公開 ON が動作すること
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();
    env.modalRoot.querySelector('[data-action="toggle-public-share"]').click();
    await env.app.lastCloudActionResult();
    assert.match(env.modalRoot.textContent, /https:\/\/jantaku\.app\/s\/tok-sanma-pub/);
    env.app.sessionRoomConnection().disconnect();
  });
});
