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
    if (init.timeStamp !== undefined) {
      this.timeStamp = init.timeStamp;
    }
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
    gameSessionId: 'sess-cloud-1',
    gameDate: '2026-07-01',
    gameFormatType: 'FOUR_PLAYER',
    memoText: '',
    inputModeType: 'raw',
    scoringRuleId: baseRule.scoringRuleId,
    appliedRule: createAppliedRuleFromSpec(baseRule),
    pointRateAmount: 50,
    chipRateAmount: 100,
    tableFeeSplitType: 'equal',
    shareScopeType: 'PRIVATE',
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
    halfGames: [],
    settledTransfers: [],
    publicShare: null,
    ...overrides,
  };
}

function mountPhase2TestApp(seedFn, appOptions = {}) {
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

  const app = new JanboApp({
    root,
    modalRoot,
    toastRoot,
    storage,
    location: appOptions.location ?? { protocol: 'https:', pathname: '/', search: '' },
    navigator: fakeNav,
    referenceDate: appOptions.referenceDate ?? '2026-07-01',
    ...appOptions,
  });
  app.mount();

  return {
    app,
    storage,
    doc,
    win,
    root,
    modalRoot,
    toastRoot,
    navigator: fakeNav,
    copiedTexts,
  };
}

async function loginViaEmailOtp(env, email = 'self@example.com') {
  env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
  env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
  env.root.querySelector('#account-otp-email').value = email;
  env.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
    new FakeEvent('submit', { bubbles: true, cancelable: true })
  );
  await env.app.lastCloudActionResult();
  env.root.querySelector('#account-otp-code').value = '123456';
  env.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
    new FakeEvent('submit', { bubbles: true, cancelable: true })
  );
  await env.app.lastCloudActionResult();
}

describe('UI検証 Phase 2: 00400アカウントタブ（フレンド・QR・ブロック・過去ゲスト引き継ぎ・台帳CRUD同期・承認待ちバッジ） (SCN-MJA-018 / SCN-MJA-019 / RULE-CLD-005 / 010)', () => {
  it('フレンドコード表示/コピー/QRモーダル・検索/申請/取消・受信承認/拒否・フレンド解除/ブロック/ブロック解除と第1階層承認待ちバッジ即時反映を検証する', async () => {
    const friendsState = [
      {
        requesterUserId: 'u-alice',
        addresseeUserId: 'u-self',
        friendStatus: 'PENDING',
        blockedByUserId: null,
        requestedDatetime: '2026-06-30T10:00:00.000Z',
        respondedDatetime: null,
        lockVersion: 1,
        counterpartUser: {
          userId: 'u-alice',
          friendCode: 'ALIC1234',
          displayName: 'アリス',
          userStatus: 'ACTIVE',
        },
      },
      {
        requesterUserId: 'u-bob',
        addresseeUserId: 'u-self',
        friendStatus: 'PENDING',
        blockedByUserId: null,
        requestedDatetime: '2026-06-30T11:00:00.000Z',
        respondedDatetime: null,
        lockVersion: 1,
        counterpartUser: {
          userId: 'u-bob',
          friendCode: 'BOB12345',
          displayName: 'ボブ',
          userStatus: 'ACTIVE',
        },
      },
    ];

    const calls = [];
    const env = mountPhase2TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({ method: init.method ?? 'GET', url, body });
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-f1', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-f1',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-f1',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF8888', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'SELF8888',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            },
            guests: [],
            rules: [createSampleRule()],
            sessions: [],
            friends: friendsState,
            guestClaims: [],
            pendingApprovalCount: 2,
          });
        }
        if (url === '/api/v1/friends?friendCode=CARL9999' && init.method === 'GET') {
          return createJsonResponse(200, {
            user: { userId: 'u-carl', friendCode: 'CARL9999', displayName: 'カール', userStatus: 'ACTIVE' },
            isSelf: false,
            relationStatus: null,
            relation: null,
          });
        }
        if (url === '/api/v1/friends/requests' && init.method === 'POST') {
          assert.equal(body.friendCode, 'CARL9999');
          return createJsonResponse(201, {
            friend: {
              requesterUserId: 'u-self',
              addresseeUserId: 'u-carl',
              friendStatus: 'PENDING',
              blockedByUserId: null,
              requestedDatetime: '2026-07-01T00:00:00.000Z',
              respondedDatetime: null,
              lockVersion: 1,
              counterpartUser: { userId: 'u-carl', friendCode: 'CARL9999', displayName: 'カール', userStatus: 'ACTIVE' },
            },
          });
        }
        if (url === '/api/v1/friends/u-carl' && init.method === 'DELETE') {
          return createJsonResponse(200, { deleted: true, counterpartUserId: 'u-carl' });
        }
        if (url === '/api/v1/friends/requests/u-alice/respond' && init.method === 'POST') {
          assert.equal(body.action, 'APPROVE');
          assert.equal(body.baseVersion, 1);
          return createJsonResponse(200, {
            friend: {
              requesterUserId: 'u-alice',
              addresseeUserId: 'u-self',
              friendStatus: 'ACCEPTED',
              blockedByUserId: null,
              requestedDatetime: '2026-06-30T10:00:00.000Z',
              respondedDatetime: '2026-07-01T00:01:00.000Z',
              lockVersion: 2,
              counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1234', displayName: 'アリス', userStatus: 'ACTIVE' },
            },
          });
        }
        if (url === '/api/v1/friends/requests/u-bob/respond' && init.method === 'POST') {
          assert.equal(body.action, 'REJECT');
          assert.equal(body.baseVersion, 1);
          return createJsonResponse(200, {
            friend: {
              requesterUserId: 'u-bob',
              addresseeUserId: 'u-self',
              friendStatus: 'REJECTED',
              blockedByUserId: null,
              requestedDatetime: '2026-06-30T11:00:00.000Z',
              respondedDatetime: '2026-07-01T00:02:00.000Z',
              lockVersion: 2,
              counterpartUser: { userId: 'u-bob', friendCode: 'BOB12345', displayName: 'ボブ', userStatus: 'ACTIVE' },
            },
          });
        }
        if (url === '/api/v1/friends/u-alice/block' && init.method === 'POST') {
          assert.equal(body.baseVersion, 2);
          return createJsonResponse(200, {
            friend: {
              requesterUserId: 'u-alice',
              addresseeUserId: 'u-self',
              friendStatus: 'BLOCKED',
              blockedByUserId: 'u-self',
              requestedDatetime: '2026-06-30T10:00:00.000Z',
              respondedDatetime: '2026-07-01T00:03:00.000Z',
              lockVersion: 3,
              counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1234', displayName: 'アリス', userStatus: 'ACTIVE' },
            },
            cancelledGuestClaimCount: 0,
          });
        }
        if (url === '/api/v1/friends/u-alice/block' && init.method === 'DELETE') {
          return createJsonResponse(200, {
            friend: {
              requesterUserId: 'u-alice',
              addresseeUserId: 'u-self',
              friendStatus: 'REJECTED',
              blockedByUserId: null,
              requestedDatetime: '2026-06-30T10:00:00.000Z',
              respondedDatetime: '2026-07-01T00:04:00.000Z',
              lockVersion: 4,
              counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1234', displayName: 'アリス', userStatus: 'ACTIVE' },
            },
          });
        }
        throw new Error(`未想定API: ${init.method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // 1. フレンドコード表示・コピー・QRコードモーダル（QrCodeSvg）
    assert.equal(env.root.querySelector('[data-account-friend-code]').textContent, 'SELF8888');
    env.root.querySelector('[data-action="copy-friend-code"]').click();
    assert.equal(env.copiedTexts[0], 'SELF8888');
    env.root.querySelector('[data-action="open-friend-code-qr"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, 'フレンドコード QR');
    assert.ok(env.modalRoot.querySelector('[data-friend-code-qr-body] svg'));
    assert.equal(env.modalRoot.querySelector('[data-qr-friend-code]').textContent, 'SELF8888');
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 2. 承認待ち2件が 00500・00600 ヘッダーの設定ボタンバッジへ表示される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(env.root.querySelector('[data-pending-approval-badge]').textContent, '2');
    env.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(env.root.querySelector('[data-pending-approval-badge]').textContent, '2');

    // 00400 アカウントタブへ戻る
    env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();

    // 3. フレンドコード検索 → 申請送信 → 送信中申請の取消
    env.root.querySelector('#friend-search-code').value = 'carl9999';
    env.root.querySelector('form[data-form="account-friend-search"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.ok(env.root.querySelector('[data-friend-search-result]'));
    assert.match(env.root.querySelector('[data-friend-search-result]').textContent, /カール/);

    env.root.querySelector('[data-action="send-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(env.root.querySelector('[data-friend-outgoing-row="u-carl"]'));

    env.root.querySelector('[data-friend-outgoing-row="u-carl"] [data-action="cancel-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-friend-outgoing-row="u-carl"]'), null);

    // 4. 受信承認待ち申請の承認（アリス）→ アカウントタブには成立済フレンド一覧を重複表示せず、プレイヤー台帳へ即時反映・承認待ちバッジが 2 → 1 へ即減算
    env.root.querySelector('[data-friend-incoming-row="u-alice"] [data-action="approve-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-friend-accepted-list]'), null, 'アカウントタブに成立済フレンド一覧を重複表示しないこと');
    assert.equal(env.app.cloudClient().pendingApprovalCount(), 1);

    // 5. 受信承認待ち申請の拒否（ボブ）→ 承認待ちバッジ 0 → 第1階層ヘッダーで非表示
    env.root.querySelector('[data-friend-incoming-row="u-bob"] [data-action="reject-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.cloudClient().pendingApprovalCount(), 0);
    env.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(env.root.querySelector('[data-pending-approval-badge]'), null);

    // 6. プレイヤー台帳のフレンド行タップ → フレンド詳細モーダルからブロック（確認モーダル承認）→ アカウントタブのブロック中一覧へ表示 → ブロック解除
    env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    const aliceLedgerBtn = env.root.querySelector('[data-ledger-player-row="u-alice"][data-action="open-friend-detail-modal"]');
    assert.ok(aliceLedgerBtn, 'プレイヤー台帳にタップ可能なフレンド行が表示されること');
    aliceLedgerBtn.click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, 'フレンド詳細');
    env.modalRoot.querySelector('[data-action="friend-detail-block"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, 'ユーザーをブロック');
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastCloudActionResult();
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    assert.ok(env.root.querySelector('[data-friend-blocked-row="u-alice"]'));

    env.root.querySelector('[data-friend-blocked-row="u-alice"] [data-action="unblock-friend-user"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-friend-blocked-row="u-alice"]'), null);
  });

  it('過去ゲスト一括引き継ぎ（2段階確認モーダル・送信中二重送信防止/閉鎖抑止・申請作成/失敗保護/取消・承認409重複参加明示停止・承認成功＋bootstrap反映・拒否）とログイン時台帳CRUD同期を検証する', async () => {
    let claimCreateFailOnce = true;
    let claimCreateCallCount = 0;
    let resolvePendingClaimCreate = null;
    let claimApproveConflictOnce = true;
    let bootstrapCount = 0;
    const apiLog = [];
    const rule1 = createSampleRule('rule-one-three', '定番ワンスリー (10-30)', 0, 1);
    const rule2 = createSampleRule('rule-one-two', '定番ワンツー (10-20)', 1, 1);

    const env = mountPhase2TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        apiLog.push({ method, url, body });

        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-c1', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-c1',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-c1',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF1111', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          bootstrapCount += 1;
          const transferredSession =
            bootstrapCount >= 2
              ? [
                  createCloudSessionSnapshot({
                    gameSessionId: 'sess-claimed-past',
                    gameDate: '2026-06-20',
                    shareScopeType: 'SHARED',
                    createdUserId: 'u-owner',
                  }),
                ]
              : [];
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'SELF1111',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            },
            guests: [
              { guestPlayerId: 'g-unclaimed', playerName: '未引継ゲスト', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [rule1, rule2],
            sessions: transferredSession,
            friends: [
              {
                requesterUserId: 'u-self',
                addresseeUserId: 'u-owner',
                friendStatus: 'ACCEPTED',
                blockedByUserId: null,
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: '2026-06-01T01:00:00.000Z',
                lockVersion: 2,
                counterpartUser: { userId: 'u-owner', friendCode: 'OWNR2222', displayName: '記録者A', userStatus: 'ACTIVE' },
              },
            ],
            guestClaims:
              bootstrapCount === 1
                ? [
                    {
                      claimRequestId: 'cl-in-1',
                      ownerUserId: 'u-owner',
                      guestPlayerId: 'g-past-1',
                      targetUserId: 'u-self',
                      claimStatus: 'PENDING',
                      requestedDatetime: '2026-06-30T10:00:00.000Z',
                      respondedDatetime: null,
                      lockVersion: 1,
                      guestPlayerName: '過去自分',
                      ownerDisplayName: '記録者A',
                      targetDisplayName: '自分',
                    },
                    {
                      claimRequestId: 'cl-in-2',
                      ownerUserId: 'u-owner',
                      guestPlayerId: 'g-past-2',
                      targetUserId: 'u-self',
                      claimStatus: 'PENDING',
                      requestedDatetime: '2026-06-30T11:00:00.000Z',
                      respondedDatetime: null,
                      lockVersion: 1,
                      guestPlayerName: '別ゲスト',
                      ownerDisplayName: '記録者A',
                      targetDisplayName: '自分',
                    },
                  ]
                : [
                    {
                      claimRequestId: 'cl-in-2',
                      ownerUserId: 'u-owner',
                      guestPlayerId: 'g-past-2',
                      targetUserId: 'u-self',
                      claimStatus: 'PENDING',
                      requestedDatetime: '2026-06-30T11:00:00.000Z',
                      respondedDatetime: null,
                      lockVersion: 1,
                      guestPlayerName: '別ゲスト',
                      ownerDisplayName: '記録者A',
                      targetDisplayName: '自分',
                    },
                  ],
            pendingApprovalCount: bootstrapCount === 1 ? 2 : 1,
          });
        }
        if (url === '/api/v1/guest-claims' && method === 'POST') {
          assert.equal(body.guestPlayerId, 'g-unclaimed');
          assert.equal(body.targetUserId, 'u-owner');
          claimCreateCallCount += 1;
          if (claimCreateFailOnce) {
            claimCreateFailOnce = false;
            return createJsonResponse(409, {
              error: {
                code: 'GUEST_CLAIM_ALREADY_PENDING',
                message: '同一ゲストに対する引き継ぎ申請が既に進行中です。',
              },
            });
          }
          return await new Promise((resolve) => {
            resolvePendingClaimCreate = () =>
              resolve(
                createJsonResponse(201, {
                  mutationId: body.mutationId,
                  claim: {
                    claimRequestId: 'cl-out-1',
                    ownerUserId: 'u-self',
                    guestPlayerId: 'g-unclaimed',
                    targetUserId: 'u-owner',
                    claimStatus: 'PENDING',
                    requestedDatetime: '2026-07-01T00:00:00.000Z',
                    respondedDatetime: null,
                    lockVersion: 1,
                    guestPlayerName: '未引継ゲスト',
                    ownerDisplayName: '自分',
                    targetDisplayName: '記録者A',
                  },
                })
              );
          });
        }
        if (url === '/api/v1/guest-claims/cl-out-1/cancel' && method === 'POST') {
          assert.equal(body.baseVersion, 1);
          return createJsonResponse(200, {
            claim: {
              claimRequestId: 'cl-out-1',
              ownerUserId: 'u-self',
              guestPlayerId: 'g-unclaimed',
              targetUserId: 'u-owner',
              claimStatus: 'CANCELLED',
              requestedDatetime: '2026-07-01T00:00:00.000Z',
              respondedDatetime: '2026-07-01T00:05:00.000Z',
              lockVersion: 2,
              guestPlayerName: '未引継ゲスト',
              ownerDisplayName: '自分',
              targetDisplayName: '記録者A',
            },
          });
        }
        if (url === '/api/v1/guest-claims/cl-in-1/approve' && method === 'POST') {
          if (claimApproveConflictOnce) {
            claimApproveConflictOnce = false;
            return createJsonResponse(409, {
              error: {
                code: 'GUEST_CLAIM_DUPLICATE_PARTICIPANT',
                message: '引き継ぎ対象の対局に既に別枠で参加しているため一括引き継ぎを実行できません。',
                details: {
                  conflictSessions: [
                    { gameSessionId: 'sess-dup-1', gameDate: '2026-06-15', guestSlotNo: 2, existingUserSlotNo: 1 },
                    { gameSessionId: 'sess-dup-2', gameDate: '2026-06-18', guestSlotNo: 4, existingUserSlotNo: 3 },
                  ],
                },
              },
            });
          }
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            claim: {
              claimRequestId: 'cl-in-1',
              ownerUserId: 'u-owner',
              guestPlayerId: 'g-past-1',
              targetUserId: 'u-self',
              claimStatus: 'APPROVED',
              requestedDatetime: '2026-06-30T10:00:00.000Z',
              respondedDatetime: '2026-07-01T00:06:00.000Z',
              lockVersion: 2,
              guestPlayerName: '過去自分',
              ownerDisplayName: '記録者A',
              targetDisplayName: '自分',
            },
            transferredSlotCount: 1,
            updatedSessionCount: 1,
            revokedInviteCount: 0,
            cancelledOtherClaimCount: 0,
          });
        }
        if (url === '/api/v1/guest-claims/cl-in-2/reject' && method === 'POST') {
          return createJsonResponse(200, {
            claim: {
              claimRequestId: 'cl-in-2',
              ownerUserId: 'u-owner',
              guestPlayerId: 'g-past-2',
              targetUserId: 'u-self',
              claimStatus: 'REJECTED',
              requestedDatetime: '2026-06-30T11:00:00.000Z',
              respondedDatetime: '2026-07-01T00:07:00.000Z',
              lockVersion: 2,
              guestPlayerName: '別ゲスト',
              ownerDisplayName: '記録者A',
              targetDisplayName: '自分',
            },
          });
        }
        if (url === '/api/v1/guests' && method === 'POST') {
          return createJsonResponse(201, {
            guest: {
              guestPlayerId: body.guestPlayerId,
              playerName: body.playerName,
              linkedUserId: null,
              linkedDatetime: null,
              lockVersion: 1,
            },
          });
        }
        if (url.startsWith('/api/v1/guests/') && method === 'PATCH') {
          const gid = decodeURIComponent(url.slice('/api/v1/guests/'.length));
          return createJsonResponse(200, {
            guest: {
              guestPlayerId: gid,
              playerName: body.playerName,
              linkedUserId: null,
              linkedDatetime: null,
              lockVersion: body.baseVersion + 1,
            },
          });
        }
        if (url.startsWith('/api/v1/guests/') && method === 'DELETE') {
          const gid = decodeURIComponent(url.slice('/api/v1/guests/'.length));
          return createJsonResponse(200, { deleted: true, guestPlayerId: gid });
        }
        if (url === '/api/v1/rules' && method === 'POST') {
          return createJsonResponse(201, {
            rule: createSampleRule(body.scoringRuleId, body.name, 0, 1),
          });
        }
        if (url.startsWith('/api/v1/rules/') && method === 'PATCH') {
          const rid = decodeURIComponent(url.slice('/api/v1/rules/'.length));
          return createJsonResponse(200, {
            rule: createSampleRule(rid, body.name, 0, body.baseVersion + 1),
          });
        }
        if (url.startsWith('/api/v1/rules/') && method === 'DELETE') {
          const rid = decodeURIComponent(url.slice('/api/v1/rules/'.length));
          return createJsonResponse(200, { deleted: true, scoringRuleId: rid });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // 1. 未引き継ぎゲスト × フレンドの申請作成（常時露出selectなし → 2段階確認モーダル → 失敗時モーダル維持 → 成功時閉鎖反映）→ 送信中申請の取消
    const guestClaimsCard = env.root.querySelector('[data-account-guest-claims-card]');
    assert.ok(guestClaimsCard);
    assert.equal(guestClaimsCard.querySelector('form[data-form="account-create-guest-claim"]'), null, 'アカウントタブに常時露出の引き継ぎフォームを置かないこと');
    assert.equal(guestClaimsCard.querySelector('select'), null, 'アカウントタブに常時露出の<select>を置かないこと');
    const openGuestClaimBtn = guestClaimsCard.querySelector('[data-action="open-guest-claim-modal"]');
    assert.ok(openGuestClaimBtn, '未引き継ぎゲストと成立済フレンド双方存在時は「過去ゲストを引き継ぐ」ボタンを表示すること');
    assert.equal(openGuestClaimBtn.textContent.trim(), '過去ゲストを引き継ぐ');

    // step: 'select' 表示確認
    openGuestClaimBtn.click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '過去ゲストを引き継ぐ');
    const guestSelect = env.modalRoot.querySelector('#guest-claim-guest-select');
    const friendSelect = env.modalRoot.querySelector('#guest-claim-friend-select');
    assert.ok(guestSelect && friendSelect, 'select ステップにゲスト・フレンド選択<select>が表示されること');
    assert.equal(guestSelect.value, 'g-unclaimed');
    assert.equal(friendSelect.value, 'u-owner');
    assert.ok(env.modalRoot.querySelector('[data-action="close-modal"]'));

    // step: 'select' → 'confirm' 遷移確認
    env.modalRoot.querySelector('form[data-modal-form="guest-claim-select"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const confirmMsgEl = env.modalRoot.querySelector('[data-guest-claim-confirm-message]');
    assert.ok(confirmMsgEl, 'confirm ステップに確認メッセージが表示されること');
    assert.equal(
      confirmMsgEl.textContent,
      'ゲスト『未引継ゲスト』が参加している過去の対局実績を、フレンド『記録者A』へ一括引き継ぎ申請します。よろしいですか？'
    );
    const backBtn = env.modalRoot.querySelector('[data-action="guest-claim-back"]');
    const submitBtn = env.modalRoot.querySelector('[data-action="guest-claim-submit"]');
    assert.ok(backBtn && submitBtn);
    assert.equal(submitBtn.classList.contains('btn-primary'), true);

    // 「戻る」で選択値を保持したまま select ステップへ戻る
    backBtn.click();
    assert.equal(env.modalRoot.querySelector('#guest-claim-guest-select').value, 'g-unclaimed');
    assert.equal(env.modalRoot.querySelector('#guest-claim-friend-select').value, 'u-owner');

    // 再度 confirm へ進み送信: 1回目409エラー時はモーダルを閉じずエラー表示
    env.modalRoot.querySelector('form[data-modal-form="guest-claim-select"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    env.modalRoot.querySelector('[data-action="guest-claim-submit"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(env.modalRoot.querySelector('[data-guest-claim-modal-error]'), '送信失敗時はモーダルを閉じずにエラーを表示すること');

    // 2回目送信: 応答保留中の二重送信防止（disabled/aria-busy/送信1回限定）とバックドロップ・Escape閉鎖抑止を検証
    const callsBeforeSubmit = claimCreateCallCount;
    env.modalRoot.querySelector('[data-action="guest-claim-submit"]').click();
    const busySubmitBtn = env.modalRoot.querySelector('[data-action="guest-claim-submit"]');
    const busyBackBtn = env.modalRoot.querySelector('[data-action="guest-claim-back"]');
    const busyCloseBtn = env.modalRoot.querySelector('.modal-header [data-action="close-modal"]');
    assert.equal(busySubmitBtn.disabled, true, '送信中は送信ボタンが disabled になること');
    assert.equal(busySubmitBtn.getAttribute('aria-busy'), 'true', '送信中は送信ボタンに aria-busy="true" が付与されること');
    assert.equal(busyBackBtn.disabled, true, '送信中は戻るボタンが disabled になること');
    assert.equal(busyBackBtn.getAttribute('aria-busy'), 'true');
    assert.equal(busyCloseBtn.disabled, true, '送信中は閉じるボタンが disabled になること');
    assert.equal(busyCloseBtn.getAttribute('aria-busy'), 'true');
    // 連打しても二重送信されない
    busySubmitBtn.click();
    busySubmitBtn.click();
    assert.equal(claimCreateCallCount, callsBeforeSubmit + 1, '送信中の連打で二重送信されないこと');
    // バックドロップクリック・閉じるボタン・Escape キー押下のいずれでも通信中はモーダルを閉じない
    env.modalRoot.querySelector('[data-action="modal-backdrop"]').click();
    busyCloseBtn.click();
    busyBackBtn.click();
    env.doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(env.modalRoot.querySelector('[role="dialog"]'), '送信中はバックドロップ・Escapeでモーダルが閉じないこと');
    assert.ok(env.modalRoot.querySelector('[data-action="guest-claim-submit"]'), '送信中は confirm ステップを維持すること');

    // 応答解決後: モーダルが閉じてアカウントタブへ反映される
    assert.equal(typeof resolvePendingClaimCreate, 'function');
    resolvePendingClaimCreate();
    await env.app.lastCloudActionResult();
    assert.equal(env.modalRoot.innerHTML.trim(), '', '送信成功時はモーダルを閉じること');
    assert.ok(env.root.querySelector('[data-guest-claim-outgoing-row="cl-out-1"]'));

    env.root.querySelector('[data-guest-claim-outgoing-row="cl-out-1"] [data-action="cancel-guest-claim"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-guest-claim-outgoing-row="cl-out-1"]'), null);

    // 2. 受信申請承認 → 1回目重複参加409で該当対局2件が明示表示されて停止
    env.root.querySelector('[data-guest-claim-incoming-row="cl-in-1"] [data-action="approve-guest-claim"]').click();
    await env.app.lastCloudActionResult();
    const conflictBox = env.root.querySelector('[data-guest-claim-conflict-box]');
    assert.ok(conflictBox, '重複参加409時の該当対局一覧ボックスが表示されること');
    assert.ok(conflictBox.querySelector('[data-conflict-session-id="sess-dup-1"]'));
    assert.ok(conflictBox.querySelector('[data-conflict-session-id="sess-dup-2"]'));
    assert.equal(bootstrapCount, 1, '409停止時は bootstrap を再取得しない');

    // 3. 2回目承認成功 → bootstrap 再取得でローカルに引き継ぎ対局が反映され承認待ち件数 2 → 1
    env.root.querySelector('[data-guest-claim-incoming-row="cl-in-1"] [data-action="approve-guest-claim"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-guest-claim-conflict-box]'), null);
    assert.equal(bootstrapCount, 2);
    const savedState = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.ok(savedState.sessions.some((s) => s.id === 'sess-claimed-past'));
    assert.equal(env.app.cloudClient().pendingApprovalCount(), 1);

    // 4. 残り1件を拒否 → 承認待ち0件になり第1階層ヘッダーバッジ非表示
    env.root.querySelector('[data-guest-claim-incoming-row="cl-in-2"] [data-action="reject-guest-claim"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.cloudClient().pendingApprovalCount(), 0);

    // 5. プレイヤー（ゲスト）台帳 CRUD 同期（追加・改名・削除）
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').click();
    env.root.querySelector('#new-player-name').value = '新規ゲストX';
    env.root.querySelector('form[data-form="add-player"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    const createdGuestCall = apiLog.find((c) => c.method === 'POST' && c.url === '/api/v1/guests');
    assert.ok(createdGuestCall);
    const newGuestId = createdGuestCall.body.guestPlayerId;

    env.root.querySelector(`[data-ledger-player-row="${newGuestId}"] [data-action="open-edit-player"]`).click();
    env.modalRoot.querySelector('#edit-player-name-input').value = '改名ゲストX';
    env.modalRoot.querySelector('form[data-modal-form="edit-player"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.ok(
      apiLog.some((c) => c.method === 'PATCH' && c.url === `/api/v1/guests/${newGuestId}` && c.body.playerName === '改名ゲストX')
    );

    env.root.querySelector(`[data-ledger-player-row="${newGuestId}"] [data-action="open-edit-player"]`).click();
    env.modalRoot.querySelector('[data-action="confirm-delete-player"]').click();
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(apiLog.some((c) => c.method === 'DELETE' && c.url === `/api/v1/guests/${newGuestId}`));

    // 6. 計算ルール台帳 CRUD 同期（新規作成・複製・編集・削除）
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    env.root.querySelector('[data-action="open-new-rule"]').click();
    env.modalRoot.querySelector('input[name="name"]').value = 'カスタム同期ルール';
    env.modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    const createdRuleCall = apiLog.find((c) => c.method === 'POST' && c.url === '/api/v1/rules');
    assert.ok(createdRuleCall);
    const createdRuleId = createdRuleCall.body.scoringRuleId;

    env.root.querySelector(`[data-ledger-rule-row="${createdRuleId}"] [data-action="open-edit-rule"]`).click();
    env.modalRoot.querySelector('input[name="name"]').value = 'カスタム同期ルール改';
    env.modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.ok(
      apiLog.some((c) => c.method === 'PATCH' && c.url === `/api/v1/rules/${createdRuleId}` && c.body.name === 'カスタム同期ルール改')
    );

    env.root.querySelector(`[data-ledger-rule-row="${createdRuleId}"] [data-action="open-duplicate-rule"]`).click();
    env.modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(apiLog.filter((c) => c.method === 'POST' && c.url === '/api/v1/rules').length, 2);

    env.root.querySelector(`[data-ledger-rule-row="${createdRuleId}"] [data-action="open-edit-rule"]`).click();
    env.modalRoot.querySelector('[data-action="confirm-delete-rule"]').click();
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(apiLog.some((c) => c.method === 'DELETE' && c.url === `/api/v1/rules/${createdRuleId}`));
  });
});

describe('UI検証 Phase 2: 00100・00200・00500 同期・オフラインキュー・409競合解決2択・共有対局削除警告・ログアウトクリア (SCN-MJA-020 / RULE-CLD-006〜009)', () => {
  it('未ログイン時非表示・新規クラウド対局作成・全9コマンド同期・オフラインキュー積載＆online再接続同期・409競合解決2択・共有対局削除赤色警告・ログアウト時キュークリアを検証する', async () => {
    // 0. 未ログイン時は 00100・00200 に共有状態バーが非表示であることを独立確認
    const offlineUnauthEnv = mountPhase2TestApp((store) => {
      store.addPlayer({ id: 'p1', name: '自分' });
      store.addPlayer({ id: 'p2', name: 'B' });
      store.addPlayer({ id: 'p3', name: 'C' });
      store.addPlayer({ id: 'p4', name: 'D' });
      store.createSession({
        id: 'local-only-s1',
        date: '2026-07-01',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 100,
      });
    });
    offlineUnauthEnv.root.querySelector('[data-action="open-session"][data-session-id="local-only-s1"]').click();
    assert.equal(offlineUnauthEnv.root.querySelector('[data-cloud-sync-bar]'), null);
    offlineUnauthEnv.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(offlineUnauthEnv.root.querySelector('[data-cloud-sync-bar]'), null);

    let serverSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-shared-1',
      shareScopeType: 'SHARED',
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
          displayName: 'フレンドB',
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

    const recordedMutations = [];
    let forceConflictOnNextMutation = false;

    const env = mountPhase2TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;

        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-s1', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-s1',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-s1',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF9999', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'SELF9999',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            },
            guests: [
              { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [createSampleRule()],
            sessions: [serverSession],
            friends: [
              {
                requesterUserId: 'u-self',
                addresseeUserId: 'u-friend',
                friendStatus: 'ACCEPTED',
                blockedByUserId: null,
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: '2026-06-01T01:00:00.000Z',
                lockVersion: 2,
                counterpartUser: { userId: 'u-friend', friendCode: 'FRND2222', displayName: 'フレンドB', userStatus: 'ACTIVE' },
              },
            ],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/sessions' && method === 'GET') {
          return createJsonResponse(200, { sessions: [] });
        }
        if (url === '/api/v1/sessions' && method === 'POST') {
          const created = createCloudSessionSnapshot({
            gameSessionId: body.gameSessionId,
            gameDate: body.gameDate,
            memoText: body.memoText,
            pointRateAmount: body.pointRateAmount,
            chipRateAmount: body.chipRateAmount,
            shareScopeType: 'SHARED',
            lockVersion: 1,
            participants: serverSession.participants,
          });
          return createJsonResponse(201, { mutationId: body.mutationId, session: created });
        }
        if (url.startsWith('/api/v1/sessions/') && url.endsWith('/mutations') && method === 'POST') {
          const sid = decodeURIComponent(
            url.slice('/api/v1/sessions/'.length, -'/mutations'.length)
          );
          recordedMutations.push({ sessionId: sid, ...body });

          if (forceConflictOnNextMutation) {
            forceConflictOnNextMutation = false;
            serverSession = {
              ...serverSession,
              lockVersion: serverSession.lockVersion + 2,
              memoText: 'サーバー側最新メモ',
            };
            return createJsonResponse(409, {
              error: {
                code: 'VERSION_CONFLICT',
                message: '対局データが他の端末で更新されています。',
                details: {
                  currentVersion: serverSession.lockVersion,
                  session: serverSession,
                },
              },
            });
          }

          if (body.commandType === 'DELETE_SESSION') {
            return createJsonResponse(200, {
              mutationId: body.mutationId,
              commandType: 'DELETE_SESSION',
              deleted: true,
              gameSessionId: sid,
              sessionStatus: 'DELETED',
              lockVersion: body.baseVersion + 1,
              deletedDatetime: '2026-07-01T12:00:00.000Z',
            });
          }

          // コマンドをサーバー模擬状態へ反映
          const next = JSON.parse(JSON.stringify(serverSession));
          next.lockVersion = body.baseVersion + 1;
          if (body.commandType === 'UPDATE_RATES') {
            next.pointRateAmount = body.payload.pointRateAmount;
            next.chipRateAmount = body.payload.chipRateAmount;
          } else if (body.commandType === 'UPDATE_SETTINGS') {
            next.gameDate = body.payload.gameDate;
            next.memoText = body.payload.memoText;
          } else if (body.commandType === 'ADD_HALF_GAME') {
            next.halfGames.push({
              halfGameNo: next.halfGames.length + 1,
              halfGameId: body.payload.halfGameId,
              lockVersion: 1,
              entries: body.payload.entries,
            });
          } else if (body.commandType === 'UPDATE_HALF_GAME') {
            const target = next.halfGames.find((g) => g.halfGameId === body.payload.halfGameId);
            if (target) {
              target.entries = body.payload.entries;
              target.lockVersion += 1;
            }
          } else if (body.commandType === 'DELETE_HALF_GAME') {
            next.halfGames = next.halfGames
              .filter((g) => g.halfGameId !== body.payload.halfGameId)
              .map((g, idx) => ({ ...g, halfGameNo: idx + 1 }));
          } else if (body.commandType === 'UPDATE_CHIPS') {
            for (const p of body.payload.participants) {
              const target = next.participants.find((tp) => tp.slotNo === p.slotNo);
              if (target) target.chipDeltaCount = p.chipDeltaCount;
            }
          } else if (body.commandType === 'UPDATE_TABLE_FEES') {
            if (body.payload.tableFeeSplitType) {
              next.tableFeeSplitType = body.payload.tableFeeSplitType;
            }
            if (Array.isArray(body.payload.participants)) {
              for (const p of body.payload.participants) {
                const target = next.participants.find((tp) => tp.slotNo === p.slotNo);
                if (target) {
                  if (p.tableFeePaidAmount !== undefined) target.tableFeePaidAmount = p.tableFeePaidAmount;
                  if (p.manualTableFeeAmount !== undefined) target.manualTableFeeAmount = p.manualTableFeeAmount;
                }
              }
            }
          } else if (body.commandType === 'TOGGLE_SETTLED_TRANSFER') {
            const idx = next.settledTransfers.findIndex(
              (tr) =>
                tr.fromSlotNo === body.payload.fromSlotNo && tr.toSlotNo === body.payload.toSlotNo
            );
            if (idx >= 0) {
              next.settledTransfers.splice(idx, 1);
            } else {
              next.settledTransfers.push({
                fromSlotNo: body.payload.fromSlotNo,
                toSlotNo: body.payload.toSlotNo,
                transferAmount: 1000,
              });
            }
          }
          serverSession = next;
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            commandType: body.commandType,
            lockVersion: next.lockVersion,
            session: next,
          });
        }
        if (url === '/api/v1/auth/logout' && method === 'POST') {
          return createJsonResponse(200, { loggedOut: true });
        }
        if (url === '/api/v1/account' && method === 'DELETE') {
          return createJsonResponse(200, { deleted: true, deletedAt: '2026-07-01T12:30:00.000Z' });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    // ここからログイン済み共有対局フローを検証する
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // 1. 00500 から共有対局を開く → 通常同期済み・他者オンラインなしのため上部共有バーは非表示（RULE-CLD-008）、対局設定モーダル内に共有＆手動再同期が集約される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-shared-1"]').click();
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null, '通常同期済み時は上部同期状態バーを非表示にすること');
    assert.equal(env.root.querySelector('[data-action="open-session-invite-modal"]'), null, '旧ゲスト枠招待ボタンが存在しないこと');
    env.root.querySelector('[data-action="open-edit-session"]').click();
    assert.ok(env.modalRoot.querySelector('[data-session-cloud-actions] [data-action="open-public-share-modal"]'));
    assert.ok(env.modalRoot.querySelector('[data-session-cloud-actions] [data-action="manual-resync-session"]'));
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 2. オフライン状態で UPDATE_RATES・ADD_HALF_GAME・UPDATE_CHIPS を実行 → 未同期3件表示
    env.navigator.onLine = false;

    // (a) UPDATE_RATES
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="1"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 1);
    assert.match(env.root.querySelector('[data-sync-status="pending"]').textContent, /未同期 1件/);

    // (b) ADD_HALF_GAME
    env.root.querySelector('[data-action="open-new-game-modal"]').click();
    const scoreInputs = env.modalRoot.querySelectorAll('[data-inline-score]');
    scoreInputs[0].value = '400';
    scoreInputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    scoreInputs[1].value = '300';
    scoreInputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    scoreInputs[2].value = '200';
    scoreInputs[2].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    env.modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 2);

    // (c) UPDATE_CHIPS
    env.root.querySelector('[data-action="open-chip-modal"]').click();
    const chipInputs = env.modalRoot.querySelectorAll('[data-chip-input]');
    chipInputs[0].value = '2';
    chipInputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    chipInputs[1].value = '-2';
    chipInputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    env.modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 3);
    assert.match(env.root.querySelector('[data-sync-status="pending"]').textContent, /未同期 3件/);

    // 3. online イベント発火で FIFO 自動同期完了 → 同期済みになり上部バー非表示へ戻る
    env.navigator.onLine = true;
    env.win.dispatchEvent(new FakeEvent('online'));
    await env.app.lastSyncFlushResult();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null, '同期完了後は通常状態のため上部バー非表示へ戻ること');
    assert.deepEqual(
      recordedMutations.map((m) => m.commandType),
      ['UPDATE_RATES', 'ADD_HALF_GAME', 'UPDATE_CHIPS']
    );
    // 全9コマンド契約厳密一致検証（前半3コマンド）
    assert.deepEqual(recordedMutations[0].payload, { pointRateAmount: 100, chipRateAmount: 100 });
    assert.equal(recordedMutations[0].baseVersion, 1);
    assert.ok(typeof recordedMutations[0].mutationId === 'string' && recordedMutations[0].mutationId.length > 0);
    assert.equal(recordedMutations[1].baseVersion, 2);
    assert.equal(typeof recordedMutations[1].payload.halfGameId, 'string');
    assert.deepEqual(recordedMutations[1].payload.entries, [
      { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 40000, tobiTargetSlotNo: null, yakitori: false },
      { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000, tobiTargetSlotNo: null, yakitori: false },
      { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, tobiTargetSlotNo: null, yakitori: false },
      { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 10000, tobiTargetSlotNo: null, yakitori: false },
    ]);
    assert.equal(recordedMutations[2].baseVersion, 3);
    assert.deepEqual(recordedMutations[2].payload, {
      participants: [
        { slotNo: 1, chipDeltaCount: 2 },
        { slotNo: 2, chipDeltaCount: -2 },
        { slotNo: 3, chipDeltaCount: 0 },
        { slotNo: 4, chipDeltaCount: 0 },
      ],
    });

    // 4. UPDATE_HALF_GAME → 00200 で UPDATE_TABLE_FEES (立替・割勘・手動)・TOGGLE_SETTLED_TRANSFER・UPDATE_SETTINGS・DELETE_HALF_GAME をオンライン同期
    env.root.querySelector('[data-action="edit-game"]').click();
    const editScores = env.modalRoot.querySelectorAll('[data-inline-score]');
    editScores[0].value = '450';
    editScores[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    editScores[3].value = '50';
    editScores[3].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    env.modalRoot.querySelector('[data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();
    const updateHgMut = recordedMutations[recordedMutations.length - 1];
    assert.equal(updateHgMut.commandType, 'UPDATE_HALF_GAME');
    assert.equal(updateHgMut.payload.halfGameId, recordedMutations[1].payload.halfGameId);
    assert.deepEqual(updateHgMut.payload.entries, [
      { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 45000, tobiTargetSlotNo: null, yakitori: false },
      { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000, tobiTargetSlotNo: null, yakitori: false },
      { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, tobiTargetSlotNo: null, yakitori: false },
      { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 5000, tobiTargetSlotNo: null, yakitori: false },
    ]);

    // 00200 集計画面でも通常同期済み時は上部バー非表示、場代立替・割勘・移動完了が同期される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null);

    // 場代立替入力 (UPDATE_TABLE_FEES)
    env.root.querySelector('[data-fee-paid-row="u-self"]').click();
    env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="4"]').click();
    env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();
    assert.equal(recordedMutations[recordedMutations.length - 1].commandType, 'UPDATE_TABLE_FEES');
    assert.deepEqual(recordedMutations[recordedMutations.length - 1].payload, {
      participants: [
        { slotNo: 1, tableFeePaidAmount: 4000 },
        { slotNo: 2, tableFeePaidAmount: 0 },
        { slotNo: 3, tableFeePaidAmount: 0 },
        { slotNo: 4, tableFeePaidAmount: 0 },
      ],
    });

    // 移動完了トグル (TOGGLE_SETTLED_TRANSFER)
    const transferBtn = env.root.querySelector('[data-action="toggle-transfer-settled"]');
    assert.ok(transferBtn);
    transferBtn.click();
    await env.app.lastSyncFlushResult();
    const toggleMut = recordedMutations[recordedMutations.length - 1];
    assert.equal(toggleMut.commandType, 'TOGGLE_SETTLED_TRANSFER');
    assert.equal(Number.isSafeInteger(toggleMut.payload.fromSlotNo), true);
    assert.equal(Number.isSafeInteger(toggleMut.payload.toSlotNo), true);
    assert.notEqual(toggleMut.payload.fromSlotNo, toggleMut.payload.toSlotNo);
    assert.deepEqual(Object.keys(toggleMut.payload).sort(), ['fromSlotNo', 'toSlotNo']);

    // 割勘方式変更 (UPDATE_TABLE_FEES)
    const splitSelect = env.root.querySelector('#fee-split-select');
    splitSelect.value = 'manual';
    splitSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await env.app.lastSyncFlushResult();
    assert.equal(recordedMutations[recordedMutations.length - 1].commandType, 'UPDATE_TABLE_FEES');
    assert.deepEqual(recordedMutations[recordedMutations.length - 1].payload, {
      tableFeeSplitType: 'manual',
    });

    // 手動負担額変更 (UPDATE_TABLE_FEES)
    const manualInput = env.root.querySelector('[data-action="change-manual-fee"]');
    manualInput.value = '1000';
    manualInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await env.app.lastSyncFlushResult();
    assert.equal(recordedMutations[recordedMutations.length - 1].commandType, 'UPDATE_TABLE_FEES');
    assert.deepEqual(recordedMutations[recordedMutations.length - 1].payload, {
      participants: [{ slotNo: 1, manualTableFeeAmount: 1000 }],
    });

    // 対局設定変更 (UPDATE_SETTINGS)
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('#session-memo-input').value = '更新メモ';
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastSyncFlushResult();
    const settingsMut = recordedMutations[recordedMutations.length - 1];
    assert.equal(settingsMut.commandType, 'UPDATE_SETTINGS');
    assert.deepEqual(settingsMut.payload, {
      gameDate: '2026-07-01',
      gameFormatType: 'FOUR_PLAYER',
      memoText: '更新メモ',
      inputModeType: 'raw',
      scoringRuleId: 'rule-one-three',
      participants: [
        { participantType: 'USER', userId: 'u-self' },
        { participantType: 'USER', userId: 'u-friend' },
        { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-jiro' },
        { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-saburo' },
      ],
    });

    // 5. 409 Conflict 検知 → 競合確認モーダルが開き①「最新を取り込む」を検証
    env.root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    forceConflictOnNextMutation = true;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="2"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();

    assert.equal(env.app.pendingMutationQueue().hasConflict(), true);
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '同期の競合が発生しました');
    assert.equal(env.root.querySelector('[data-sync-status]').getAttribute('data-sync-status'), 'conflict');

    // ①「最新を取り込む」
    env.modalRoot.querySelector('[data-action="resolve-conflict-accept-server"]').click();
    assert.equal(env.app.pendingMutationQueue().hasConflict(), false);
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(
      JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.find((s) => s.id === 'sess-shared-1').memo,
      'サーバー側最新メモ'
    );

    // 6. 409 Conflict 検知 → ②「自分の変更で上書き」で最新 serverVersion・新規 mutationId 再送信成功
    forceConflictOnNextMutation = true;
    const prevMutCount = recordedMutations.length;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="3"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();
    assert.equal(env.app.pendingMutationQueue().hasConflict(), true);
    const failedMutationId = recordedMutations[prevMutCount].mutationId;

    env.modalRoot.querySelector('[data-action="resolve-conflict-overwrite"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.pendingMutationQueue().hasConflict(), false);
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    const overwriteMut = recordedMutations[recordedMutations.length - 1];
    assert.notEqual(overwriteMut.mutationId, failedMutationId);
    assert.equal(overwriteMut.payload.pointRateAmount, 300);

    // 半荘削除 (DELETE_HALF_GAME)
    env.root.querySelector('[data-action="edit-game"]').click();
    env.modalRoot.querySelector('[data-action="confirm-delete-game"]').click();
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastSyncFlushResult();
    const deleteHgMut = recordedMutations[recordedMutations.length - 1];
    assert.equal(deleteHgMut.commandType, 'DELETE_HALF_GAME');
    assert.deepEqual(deleteHgMut.payload, { halfGameId: recordedMutations[1].payload.halfGameId });

    // 7. 共有対局削除確認モーダル（00100 対局設定＆00500 左スワイプ双方）の赤色警告文言＋論理削除実行
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    assert.ok(env.modalRoot.querySelector('[data-shared-delete-warning]'));
    assert.match(
      env.modalRoot.querySelector('[data-shared-delete-warning]').textContent,
      /全参加メンバーの対局一覧・通算成績から削除/
    );
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 00500 左スワイプからも同一赤色警告を確認し、削除確定 → ローカル削除＋DELETE_SESSION 送信
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    const swipeCard = env.root.querySelector('[data-session-card="sess-shared-1"] .session-card-body');
    swipeCard.dispatchEvent(new FakeEvent('pointerdown', { pointerId: 1, clientX: 280, clientY: 120, timeStamp: 100 }));
    env.doc.dispatchEvent(new FakeEvent('pointermove', { pointerId: 1, clientX: 160, clientY: 120, timeStamp: 120 }));
    env.doc.dispatchEvent(new FakeEvent('pointerup', { pointerId: 1, clientX: 160, clientY: 120, timeStamp: 140 }));
    env.root.querySelector('[data-action="confirm-delete-session"][data-session-id="sess-shared-1"]').click();
    assert.ok(env.modalRoot.querySelector('[data-shared-delete-warning]'));
    assert.match(
      env.modalRoot.querySelector('[data-shared-delete-warning]').textContent,
      /全参加メンバーの対局一覧・通算成績から削除/
    );
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastSyncFlushResult();
    const deleteSessMut = recordedMutations[recordedMutations.length - 1];
    assert.equal(deleteSessMut.commandType, 'DELETE_SESSION');
    assert.equal(deleteSessMut.payload, undefined);
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.length, 0);

    // 8. 新規クラウド対局作成（POST /api/v1/sessions）＋対局設定モーダル内の手動再同期ボタン＋オフライン残キュー積載後にログアウトで queue.clear()
    env.root.querySelector('[data-action="open-new-session"]').click();
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null);

    // オフラインにして未送信1件積載 → 未同期バー表示 → オンライン復帰後に対局設定モーダル内の手動「再同期」ボタンで flush 完了
    env.navigator.onLine = false;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="8"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 1);
    assert.ok(env.root.querySelector('[data-cloud-sync-bar] [data-sync-status="pending"]'));
    env.navigator.onLine = true;
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="manual-resync-session"]').click();
    await env.app.lastSyncFlushResult();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(env.root.querySelector('[data-cloud-sync-bar]'), null);

    // 再度オフラインで1件積載 → ログアウトでキューがクリアされることを確認
    env.navigator.onLine = false;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="9"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 1);

    env.navigator.onLine = true;
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    env.root.querySelector('[data-action="account-logout"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(env.storage.getItem('janbo_auto_cloud_pending_mutations_v1'), '[]');

    // 再ログインしてアカウント削除時にも queue.clear() が実行されることを確認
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
    // 初回統合モーダルが開いた場合はクラウド読込を選択
    if (env.modalRoot.querySelector('[data-action="cloud-initial-download-confirm"]')) {
      env.modalRoot.querySelector('[data-action="cloud-initial-download-confirm"]').click();
      env.modalRoot.querySelector('[data-action="cloud-initial-download-execute"]').click();
      await env.app.lastCloudActionResult();
    }
    env.app.pendingMutationQueue().enqueue({
      mutationId: 'mut-before-delete-account',
      sessionId: 'sess-shared-1',
      baseVersion: 1,
      commandType: 'UPDATE_RATES',
      payload: { pointRateAmount: 50, chipRateAmount: 100 },
    });
    assert.equal(env.app.pendingMutationQueue().count(), 1);
    env.root.querySelector('[data-action="open-delete-account-modal"]').click();
    const agreeEl = env.modalRoot.querySelector('#delete-account-confirm-check');
    agreeEl.checked = true;
    agreeEl.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    env.modalRoot.querySelector('[data-action="execute-delete-account"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(env.storage.getItem('janbo_auto_cloud_pending_mutations_v1'), '[]');
  });
});

describe('UI検証 Phase 2: 対局共有URL一本化・アプリ内閲覧専用表示・ゲスト枠参加・自動再取得 (RULE-00900-001 / RULE-CLD-008 / RULE-CLD-011 / RULE-CLD-012)', () => {
  const buildPublicShareInspectData = (options = {}) => {
    const guestJoinEnabled = options.guestJoinEnabled ?? true;
    const isParticipant = options.isParticipant ?? false;
    const gameSessionId = options.gameSessionId ?? 'sess-share-target';
    return {
      publicShare: {
        publicEnabled: true,
        guestJoinEnabled,
        expiresDatetime: null,
      },
      session: {
        gameSessionId,
        gameDate: options.gameDate ?? '2026-07-02',
        gameFormatType: 'FOUR_PLAYER',
        venueName: null,
        inputModeType: 'raw',
        appliedRule: {
          ruleName: '定番ワンスリー (10-30)',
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
        },
        pointRateAmount: 50,
        chipRateAmount: 100,
        tableFeeSplitType: 'equal',
        memoText: '',
        shareScopeType: isParticipant ? 'SHARED' : 'PRIVATE',
        lockVersion: 1,
        participants: [
          { slotNo: 1, participantType: 'USER', displayName: '共有作成者', chipDeltaCount: 2, tableFeePaidAmount: 4000, manualTableFeeAmount: 0 },
          { slotNo: 2, participantType: 'GUEST', displayName: 'ゲスト太郎', chipDeltaCount: -2, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          { slotNo: 3, participantType: 'GUEST', displayName: 'ゲスト3', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          { slotNo: 4, participantType: 'GUEST', displayName: 'ゲスト4', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        ],
        halfGames: [
          {
            halfGameId: 'hg-pub-1',
            halfGameNo: 1,
            lockVersion: 1,
            entries: [
              { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 40000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
              { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 30000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
              { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
              { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 10000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            ],
          },
        ],
        settledTransfers: [],
      },
      claimableGuestSlots: guestJoinEnabled && !isParticipant
        ? [
            { slotNo: 2, displayName: 'ゲスト太郎' },
            { slotNo: 3, displayName: 'ゲスト3' },
            { slotNo: 4, displayName: 'ゲスト4' },
          ]
        : [],
      isParticipant,
      alreadyParticipating: isParticipant,
      participantSlotNo: isParticipant ? 2 : null,
    };
  };

  it('未ログインで /s/<token> をアプリ内閲覧専用表示（ローカル非汚染・全編集無効・集計コピー有効）→ ログインして参加 → 自動復帰＆枠選択 → claimPublicShare → フレンド申請・過去引き継ぎ案内・既参加対局通常開局を一貫検証する', async () => {
    const privateSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-priv-1',
      shareScopeType: 'PRIVATE',
      lockVersion: 1,
    });
    const claimedSharedSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-share-target',
      gameDate: '2026-07-02',
      shareScopeType: 'SHARED',
      createdUserId: 'u-issuer',
      lockVersion: 2,
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-issuer', ownerUserId: null, guestPlayerId: null, displayName: '共有作成者', chipDeltaCount: 2, tableFeePaidAmount: 4000, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: -2, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-issuer', guestPlayerId: 'g-3', displayName: 'ゲスト3', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-issuer', guestPlayerId: 'g-4', displayName: 'ゲスト4', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
    });

    let friendReqSentToIssuer = false;
    let isClaimedOnServer = false;
    let bootstrapCallCount = 0;

    const env = mountPhase2TestApp(undefined, {
      location: { protocol: 'https:', pathname: '/s/tok-boot-123', search: '' },
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;

        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-share', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-share',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-share',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF7777', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          bootstrapCallCount += 1;
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'SELF7777',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            },
            guests: [
              { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [createSampleRule()],
            sessions: isClaimedOnServer
              ? [
                  privateSession,
                  claimedSharedSession,
                  createCloudSessionSnapshot({
                    gameSessionId: 'sess-remote-participant',
                    gameDate: '2026-07-03',
                    shareScopeType: 'SHARED',
                    lockVersion: 1,
                  }),
                ]
              : [privateSession],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/public-shares/tok-already-remote' && method === 'GET') {
          return createJsonResponse(
            200,
            buildPublicShareInspectData({
              gameSessionId: 'sess-remote-participant',
              gameDate: '2026-07-03',
              guestJoinEnabled: false,
              isParticipant: true,
            })
          );
        }
        if (url === '/api/v1/public-shares/tok-boot-123' && method === 'GET') {
          return createJsonResponse(
            200,
            buildPublicShareInspectData({
              gameSessionId: 'sess-share-target',
              guestJoinEnabled: true,
              isParticipant: isClaimedOnServer && Boolean(init.headers?.Authorization),
            })
          );
        }
        if (url === '/api/v1/public-shares/tok-boot-123/claim' && method === 'POST') {
          assert.equal(body.slotNo, 2);
          assert.ok(typeof body.mutationId === 'string' && body.mutationId.length > 0);
          isClaimedOnServer = true;
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            claimedSlotNo: 2,
            claimedDatetime: '2026-07-02T12:00:00.000Z',
            session: claimedSharedSession,
            issuedUser: { userId: 'u-issuer', friendCode: 'ISSU5555', displayName: '共有作成者' },
            friendStatus: 'NONE',
            unclaimedPastSessionCount: 3,
          });
        }
        if (url === '/api/v1/friends/requests' && method === 'POST') {
          assert.equal(body.friendCode, 'ISSU5555');
          friendReqSentToIssuer = true;
          return createJsonResponse(201, {
            friend: {
              requesterUserId: 'u-self',
              addresseeUserId: 'u-issuer',
              friendStatus: 'PENDING',
              blockedByUserId: null,
              requestedDatetime: '2026-07-02T12:01:00.000Z',
              respondedDatetime: null,
              lockVersion: 1,
              counterpartUser: { userId: 'u-issuer', friendCode: 'ISSU5555', displayName: '共有作成者', userStatus: 'ACTIVE' },
            },
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    // 1. 未ログインで /s/tok-boot-123 を開くとアプリ内閲覧専用スコア帳（00100）が表示され、ローカルストアは汚染されない
    await env.app.lastCloudActionResult();
    assert.equal(env.app.isReadOnlyShareMode(), true);
    assert.ok(env.root.querySelector('[data-readonly-share-header]'));
    assert.ok(env.root.querySelector('[data-action="close-readonly-share"]'));
    assert.equal(env.root.querySelector('[data-action="open-edit-session"]'), null, '閲覧専用時は対局設定ボタンなし');
    assert.equal(env.root.querySelector('[data-action="open-new-game-modal"]'), null, '閲覧専用時は＋FABなし');
    assert.equal(env.root.querySelector('[data-action="edit-game"]'), null, '閲覧専用時は半荘編集不可');
    assert.equal(env.root.querySelector('[data-action="open-chip-modal"]'), null, '閲覧専用時はチップ編集不可');
    assert.equal(env.root.querySelector('[data-unit-price-box]'), null, '閲覧専用時は換算キーパッド不可');
    assert.equal(env.root.querySelector('.session-header-title').textContent, '2026-07-02');
    assert.ok(env.root.querySelector('[data-readonly-share-bar]'));
    assert.ok(env.root.querySelector('[data-action="login-to-join-public-share"]'));
    // ローカル保存データは0件のまま（通算成績も汚染されない）
    const localBeforeJoin = JSON.parse(env.storage.getItem('janbo_auto_state_v1') ?? '{"sessions":[],"players":[]}');
    assert.equal(localBeforeJoin.sessions.length, 0);
    assert.equal(localBeforeJoin.players.length, 0);

    // 閲覧専用モードの集計タブ（00200）: 全編集・完了チェック無効、集計テキストをコピーのみ有効
    env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(env.root.querySelector('[data-fee-paid-row]'), null, '閲覧専用時は場代立替キーパッド不可');
    assert.equal(env.root.querySelector('#fee-split-select'), null, '閲覧専用時は割り勘変更不可');
    assert.equal(env.root.querySelector('[data-action="toggle-transfer-settled"]'), null, '閲覧専用時は完了チェック不可');
    assert.ok(env.root.querySelector('[data-readonly-transfer-row]'));
    const copyBtn = env.root.querySelector('[data-action="copy-settlement-text"]');
    assert.ok(copyBtn && !copyBtn.disabled, '閲覧専用時も集計テキストをコピーは有効');
    copyBtn.click();
    assert.match(env.copiedTexts[env.copiedTexts.length - 1], /【雀卓 集計】/);
    assert.match(env.copiedTexts[env.copiedTexts.length - 1], /共有作成者/);

    // 2. 閲覧専用バーの「ログインして参加」→ アカウントタブでログイン完了 → 自動復帰してゲスト枠選択モーダルが開く
    env.root.querySelector('[data-action="login-to-join-public-share"]').click();
    assert.equal(env.app.isReadOnlyShareMode(), false);
    assert.ok(env.root.querySelector('[data-ledger-panel="account"]'));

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

    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '自分の枠として参加');
    assert.ok(env.modalRoot.querySelector('[data-public-share-slot-option="2"]'));

    // 3. ゲスト枠 #2 を選択して参加確定 → 通常対局へ取り込み → ワンタップフレンド申請＆過去一括引き継ぎ案内（3件）
    env.modalRoot.querySelector('form[data-modal-form="public-share-join"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(env.app.isReadOnlyShareMode(), false);
    assert.ok(env.modalRoot.querySelector('[data-public-share-claimed-panel]'));
    assert.ok(env.modalRoot.querySelector('[data-public-share-friend-followup]'));
    assert.match(env.modalRoot.querySelector('[data-public-share-past-sessions-guide]').textContent, /3件/);
    const localAfterClaim = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.ok(localAfterClaim.sessions.some((s) => s.id === 'sess-share-target'));

    // ワンタップフレンド申請実行
    env.modalRoot.querySelector('[data-action="public-share-send-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(friendReqSentToIssuer, true);
    assert.ok(env.modalRoot.querySelector('[data-public-share-friend-sent]'));

    // 参加した対局を開く（通常編集モード）
    env.modalRoot.querySelector('[data-action="open-claimed-public-share-session"]').click();
    assert.equal(env.app.isReadOnlyShareMode(), false);
    assert.equal(env.root.querySelector('.session-header-title').textContent, '2026-07-02');
    assert.ok(env.root.querySelector('[data-action="open-edit-session"]'));

    // 4. 既参加済みかつローカル未反映の共有トークンを 00500「共有URLを開く」から開くと bootstrap 後に通常編集対局として開く
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    const prevBootstrapCount = bootstrapCallCount;
    env.root.querySelector('[data-action="open-public-share-input-modal"]').click();
    env.modalRoot.querySelector('#modal-public-share-input').value = 'https://jantaku.app/s/tok-already-remote';
    env.modalRoot.querySelector('form[data-modal-form="public-share-open"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(env.app.isReadOnlyShareMode(), false);
    assert.ok(bootstrapCallCount > prevBootstrapCount, 'ローカル未反映時は bootstrap 後に開くこと');
    assert.equal(env.root.querySelector('.session-header-title').textContent, '2026-07-03');
    assert.ok(env.root.querySelector('[data-action="open-edit-session"]'));
  });

  it('クエリ?share=<token>・平文トークン・旧/invite/拒否・file:環境遮断・単一HTMLビルド・CSS定量基準・クールダウン付き自動再取得を検証する', async () => {
    // 1. ?share=<token> で未ログインのまま閲覧専用表示を開き、「← 閉じる」で元画面へ戻る
    const queryEnv = mountPhase2TestApp(undefined, {
      location: { protocol: 'https:', pathname: '/', search: '?share=tok-query-456' },
      fetch: async (url) => {
        if (url === '/api/v1/public-shares/tok-query-456') {
          return createJsonResponse(200, buildPublicShareInspectData({ guestJoinEnabled: false }));
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    await queryEnv.app.lastCloudActionResult();
    assert.equal(queryEnv.app.isReadOnlyShareMode(), true);
    assert.equal(queryEnv.root.querySelector('[data-action="login-to-join-public-share"]'), null);
    queryEnv.root.querySelector('[data-action="close-readonly-share"]').click();
    assert.equal(queryEnv.app.isReadOnlyShareMode(), false);

    // 2. 00500 の「共有URL」（aria-label="共有URLを開く"）は未ログインでも表示され、旧 /invite/ URL はエラー拒否・平文トークンは受け付ける
    queryEnv.modalRoot.querySelector('[data-action="close-modal"]')?.click();
    const openShareBtn = queryEnv.root.querySelector('[data-action="open-public-share-input-modal"]');
    assert.ok(openShareBtn, '未ログインでも00500に「共有URL」が表示されること');
    assert.equal(openShareBtn.textContent.trim(), '共有URL');
    assert.equal(openShareBtn.getAttribute('aria-label'), '共有URLを開く');
    openShareBtn.click();
    const openShareGuideEl = queryEnv.modalRoot.querySelector('[data-public-share-open-guide]');
    assert.ok(openShareGuideEl, '共有URLを開くモーダル内にフレンド自動共有案内が表示されること');
    assert.equal(
      openShareGuideEl.textContent,
      '参加済みのフレンド対局は自動で一覧に表示されます。未フレンドの対局や閲覧用URLを開くときに入力してください。'
    );
    queryEnv.modalRoot.querySelector('#modal-public-share-input').value = 'https://jantaku.app/invite/old-token';
    queryEnv.modalRoot.querySelector('form[data-modal-form="public-share-open"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await queryEnv.app.lastCloudActionResult();
    assert.ok(queryEnv.modalRoot.querySelector('[data-public-share-open-error]'));

    queryEnv.modalRoot.querySelector('#modal-public-share-input').value = 'tok-query-456';
    queryEnv.modalRoot.querySelector('form[data-modal-form="public-share-open"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await queryEnv.app.lastCloudActionResult();
    assert.equal(queryEnv.app.isReadOnlyShareMode(), true);

    // 3. file: 環境ではオフライン専用・「共有URLを開く」非表示・外部通信なし
    let fileFetchCalled = false;
    const fileEnv = mountPhase2TestApp(undefined, {
      location: { protocol: 'file:', pathname: '/s/ignored-on-file', search: '' },
      fetch: async () => {
        fileFetchCalled = true;
        return createJsonResponse(200, {});
      },
    });
    assert.equal(fileEnv.app.isReadOnlyShareMode(), false);
    assert.equal(fileEnv.root.querySelector('[data-action="open-public-share-input-modal"]'), null);
    assert.equal(fileFetchCalled, false);

    // 4. クールダウン付きイベント駆動自動再取得（RULE-CLD-008）
    let autoBootstrapCount = 0;
    let autoBootstrapMode = 'ok';
    let holdBootstrapResolve = null;
    const autoEnv = mountPhase2TestApp(undefined, {
      autoRefreshCooldownMs: 60_000,
      fetch: async (url) => {
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-auto', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-auto',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-auto',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'AUTO1234', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          autoBootstrapCount += 1;
          if (autoBootstrapMode === 'network') {
            throw new Error('temporary network drop');
          }
          if (autoBootstrapMode === '503') {
            return createJsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE', message: '一時障害' } });
          }
          if (autoBootstrapMode === 'invalid') {
            return createJsonResponse(200, { invalid: true });
          }
          if (autoBootstrapMode === '401') {
            return createJsonResponse(401, { error: { code: 'UNAUTHORIZED', message: '失効済み' } });
          }
          if (autoBootstrapMode === 'hold') {
            return await new Promise((resolve) => {
              holdBootstrapResolve = () =>
                resolve(
                  createJsonResponse(200, {
                    account: {
                      user: { userId: 'u-self', friendCode: 'AUTO1234', displayName: '遅れて到着', userStatus: 'ACTIVE', registeredDatetime: '2026-06-01T00:00:00.000Z', lockVersion: 2 },
                      authProviders: [],
                    },
                    guests: [],
                    rules: [],
                    sessions: [],
                    friends: [],
                    guestClaims: [],
                    pendingApprovalCount: 9,
                  })
                );
            });
          }
          return createJsonResponse(200, {
            account: {
              user: { userId: 'u-self', friendCode: 'AUTO1234', displayName: '自分', userStatus: 'ACTIVE', registeredDatetime: '2026-06-01T00:00:00.000Z', lockVersion: 1 },
              authProviders: [],
            },
            guests: [],
            rules: [],
            sessions: [],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: autoBootstrapCount,
          });
        }
        if (url === '/api/v1/auth/refresh') {
          return createJsonResponse(401, { error: { code: 'REFRESH_TOKEN_EXPIRED', message: 'リフレッシュ失効' } });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    autoEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(autoEnv);
    assert.equal(autoBootstrapCount, 1);

    // クールダウン60秒以内の画面遷移・visibilitychange はスキップされる
    autoEnv.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    const cooledRes = await autoEnv.app.lastAutoRefreshResult();
    assert.equal(cooledRes.status, 'skipped-cooldown');
    assert.equal(autoBootstrapCount, 1);

    // force: true で即実行される
    const forcedRes = await autoEnv.app.refreshCloudStateIfStale({ force: true });
    assert.equal(forcedRes.status, 'refreshed');
    assert.equal(autoBootstrapCount, 2);

    // 通信一時障害（NETWORK_ERROR / 503）はエラーバナー対象外
    autoBootstrapMode = 'network';
    const netFailRes = await autoEnv.app.refreshCloudStateIfStale({ force: true });
    assert.equal(netFailRes.status, 'failed-temporary');
    assert.equal(autoEnv.root.querySelector('.banner-error[role="alert"]'), null);

    autoBootstrapMode = '503';
    const res503 = await autoEnv.app.refreshCloudStateIfStale({ force: true });
    assert.equal(res503.status, 'failed-temporary');
    assert.equal(autoEnv.root.querySelector('.banner-error[role="alert"]'), null);

    // 応答到達前にモーダルが開かれた場合は安全に上書きスキップする
    autoBootstrapMode = 'hold';
    const heldPromise = autoEnv.app.refreshCloudStateIfStale({ force: true });
    autoEnv.root.querySelector('[data-action="open-new-session"]').click();
    holdBootstrapResolve();
    const heldRes = await heldPromise;
    assert.equal(heldRes.status, 'skipped-unsafe-after-fetch');
    autoEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 応答不整合エラーは握り潰さずエラーバナーへ明示通知する
    autoBootstrapMode = 'invalid';
    const invalidRes = await autoEnv.app.refreshCloudStateIfStale({ force: true });
    assert.equal(invalidRes.status, 'failed');
    assert.ok(autoEnv.root.querySelector('.banner-error[role="alert"]'));

    // 401 認証失効は再ログイン案内を明示通知しセッションを破棄する
    autoBootstrapMode = '401';
    const unauthRes = await autoEnv.app.refreshCloudStateIfStale({ force: true });
    assert.equal(unauthRes.status, 'failed');
    assert.equal(autoEnv.app.cloudClient().isAuthenticated(), false);
    assert.match(autoEnv.root.querySelector('.banner-error[role="alert"]').textContent, /有効期限が切れました/);

    // 5. 単一HTMLビルド検証: QrCodeSvg / PendingMutationQueue / cloudQueueStorage 配線が含まれ外部 script src なし
    const builder = new SingleFileHtmlBuilder(rootDir);
    const html = builder.buildHtmlString();
    assert.doesNotMatch(html, /<script[^>]+src\s*=/i);
    assert.match(html, /class QrCodeSvg/);
    assert.match(html, /class PendingMutationQueue/);
    assert.match(html, /cloudQueueStorage/);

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

    // CSS 定量基準確認（44x44px タップ領域・8px 間隔・360px 収容・QR 白背景コントラスト・ツールバー折り返し・旧CSS削除）
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /\.cloud-sync-bar\s*\{[^}]*gap:\s*8px;[^}]*max-width:\s*100%;/s);
    assert.match(cssSource, /\.sync-bar-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/s);
    assert.match(cssSource, /\.qr-code-frame\s*\{[^}]*background:\s*#ffffff;/s);
    assert.match(cssSource, /\.session-list-toolbar\s*\{[^}]*flex-wrap:\s*wrap;[^}]*gap:\s*8px;/s);
    assert.match(
      cssSource,
      /\.session-list-toolbar\s+\.session-toolbar-filter-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;[^}]*padding:\s*6px\s+8px;[^}]*font-size:\s*13px;/s
    );
    assert.match(
      cssSource,
      /\.session-list-share-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;[^}]*padding:\s*6px\s+8px;[^}]*font-size:\s*13px;[^}]*white-space:\s*nowrap;/s
    );
    assert.doesNotMatch(cssSource, /\.session-list-top-action/);
    assert.doesNotMatch(cssSource, /\.session-list-new-btn/);
    assert.doesNotMatch(cssSource, /対局招待/);
  });

  it('自動再取得はレート・場代キーパッド表示中にスキップし、2件目対局・検索語・一覧/通算フィルター・対象年を維持しつつ消失したルール・プレイヤーIDのみ整合整理する', async () => {
    let bootstrapVariant = 'full';
    let holdBootstrapResolve = null;

    const buildBootstrapPayload = (variant) => {
      const rule1 = createSampleRule('r-1', '基本ルール', 0);
      const rule2 = createSampleRule('r-2', '特別ルール', 1);
      const keepRule2 = variant === 'full';
      const keepGuestDel = variant === 'full';
      const guests = [
        { guestPlayerId: 'g-keep', playerName: '存続ゲスト', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-3', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-4', playerName: '四郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ];
      if (keepGuestDel) {
        guests.push({ guestPlayerId: 'g-del', playerName: '削除予定ゲスト', linkedUserId: null, linkedDatetime: null, lockVersion: 1 });
      }
      const makeRawSession = (id, date, ruleObj, p3Id, p3Name) =>
        createCloudSessionSnapshot({
          gameSessionId: id,
          gameDate: date,
          inputModeType: 'raw',
          scoringRuleId: ruleObj.scoringRuleId,
          appliedRule: createAppliedRuleFromSpec(ruleObj),
          participants: [
            { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-keep', displayName: '存続ゲスト', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: p3Id, displayName: p3Name, chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-4', displayName: '四郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          ],
          halfGames: [
            {
              halfGameNo: 1,
              halfGameId: `hg-${id}`,
              lockVersion: 1,
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 35000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 25000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
              ],
            },
          ],
        });
      return {
        account: {
          user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分', userStatus: 'ACTIVE', registeredDatetime: '2026-06-01T00:00:00.000Z', lockVersion: 1 },
          authProviders: [
            { authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
          ],
        },
        guests,
        rules: keepRule2 ? [rule1, rule2] : [rule1],
        sessions: [
          makeRawSession('s-1', '2025-11-01', rule1, 'g-3', '三郎'),
          makeRawSession('s-2', '2026-03-10', keepRule2 ? rule2 : rule1, keepGuestDel ? 'g-del' : 'g-3', keepGuestDel ? '削除予定ゲスト' : '三郎'),
        ],
        friends: [],
        guestClaims: [],
        pendingApprovalCount: 0,
      };
    };

    const env = mountPhase2TestApp(null, {
      autoRefreshCooldownMs: 60000,
      fetch: async (url) => {
        if (url.endsWith('/api/v1/auth/otp/request')) {
          return createJsonResponse(200, { challengeId: 'ch-c1', expiresAt: '2026-04-01T12:10:00Z' });
        }
        if (url.endsWith('/api/v1/auth/otp/verify')) {
          return createJsonResponse(200, {
            accessToken: 'at-c1',
            accessTokenExpiresAt: '2026-04-01T13:00:00Z',
            refreshToken: 'rt-c1',
            refreshTokenExpiresAt: '2026-05-01T00:00:00Z',
            user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url.endsWith('/api/v1/sync/bootstrap')) {
          if (bootstrapVariant === 'hold') {
            await new Promise((resolve) => {
              holdBootstrapResolve = resolve;
            });
            return createJsonResponse(200, buildBootstrapPayload('full'));
          }
          return createJsonResponse(200, buildBootstrapPayload(bootstrapVariant));
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);
    const loginRes = await env.app.lastCloudActionResult();
    assert.equal(loginRes.ok, true, `ログイン成功すること: ${loginRes.error?.message ?? ''}`);

    // 2件目対局 s-2 を開き、スコア帳(00100)のレートキーパッド・集計(00200)の場代キーパッド表示中に自動再取得がスキップされることを検証
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="s-2"]').click();

    env.app.openUnitPriceKeypad('rate');
    const unitKeypadRes = await env.app.refreshCloudStateIfStale({ force: true });
    assert.equal(unitKeypadRes.status, 'skipped-precondition');
    env.app.closeUnitPriceKeypad({ deferPwaReload: true });

    env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    env.app.openFeePaidKeypad('u-self');
    const feeKeypadRes = await env.app.refreshCloudStateIfStale({ force: true });
    assert.equal(feeKeypadRes.status, 'skipped-precondition');
    env.app.closeFeePaidKeypad({ deferPwaReload: true });

    // 取得中にキーパッドが開かれた場合も応答到達後の再検査でスキップする
    bootstrapVariant = 'hold';
    const heldPromise = env.app.refreshCloudStateIfStale({ force: true });
    env.app.openFeePaidKeypad('u-self');
    holdBootstrapResolve();
    const heldRes = await heldPromise;
    assert.equal(heldRes.status, 'skipped-unsafe-after-fetch');
    env.app.closeFeePaidKeypad({ deferPwaReload: true });
    bootstrapVariant = 'full';

    // 第2階層(00200)から00500経由でプレイヤー検索語・対局一覧フィルター（r-2 + selfOnly）・通算成績フィルター（r-2 + g-keep/g-del）・対象プレイヤー(g-keep)・月別粒度を設定
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    const searchInput = env.root.querySelector('#ledger-player-search');
    searchInput.value = '存続';
    searchInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));

    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    const selfOnlyCheckbox = env.root.querySelector('#session-list-self-only');
    selfOnlyCheckbox.checked = true;
    selfOnlyCheckbox.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    env.root.querySelector('[data-action="open-session-list-filter"]').click();
    env.modalRoot.querySelector('select[name="ruleId"]').value = 'r-2';
    env.modalRoot.querySelector('form[data-modal-form="session-list-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );

    env.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    env.root.querySelector('[data-action="open-stats-filter"]').click();
    env.modalRoot.querySelector('select[name="ruleId"]').value = 'r-2';
    env.modalRoot.querySelector('[data-action="toggle-stats-participant"][data-player-id="g-keep"]').click();
    env.modalRoot.querySelector('[data-action="toggle-stats-participant"][data-player-id="g-del"]').click();
    env.modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    env.root.querySelector('[data-action="open-career-user-modal"]').click();
    env.modalRoot.querySelector('[data-action="select-career-user"][data-player-id="g-keep"]').click();
    env.root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="monthly"]').click();

    // 通算成績(00600)表示中の自動再取得でグラフ粒度・対象年・対象プレイヤー・フィルター・2件目対局・検索語が維持される
    const refreshOnCareerRes = await env.app.refreshCloudStateIfStale({ force: true });
    assert.equal(refreshOnCareerRes.status, 'refreshed');
    assert.equal(
      JSON.parse(env.storage.getItem('janbo_auto_state_v1')).currentSessionId,
      's-2',
      '自動再取得後も2件目対局の選択が維持される'
    );
    assert.match(env.root.querySelector('[data-career-target-name]').textContent, /存続ゲスト/);
    assert.equal(
      env.root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="monthly"]').getAttribute('aria-pressed'),
      'true',
      '推移粒度の選択が維持される'
    );
    assert.equal(env.root.querySelector('[data-monthly-target-year]').textContent, '2026年', '対象年選択が維持される');

    // 2件目対局 s-2 をスコア帳で表示した状態での自動再取得でも対局・検索語・一覧フィルターが維持される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(env.root.querySelector('#session-list-self-only').checked, true);
    assert.equal(env.root.querySelectorAll('[data-action="open-session"]').length, 1, 'r-2フィルターが維持されs-2のみ表示');
    env.root.querySelector('[data-action="open-session"][data-session-id="s-2"]').click();
    const refreshKeepRes = await env.app.refreshCloudStateIfStale({ force: true });
    assert.equal(refreshKeepRes.status, 'refreshed');
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).currentSessionId, 's-2');
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(env.root.querySelector('#session-list-self-only').checked, true);
    assert.equal(env.root.querySelectorAll('[data-action="open-session"]').length, 1);
    env.root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(env.root.querySelector('#ledger-player-search').value, '存続', '検索語が維持される');

    // 2回目の自動再取得: r-2 と g-del がサーバー側で削除された場合、s-2・検索語・selfOnly・g-keep は維持しつつ消失 ID のみ整合整理される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="s-2"]').click();
    bootstrapVariant = 'pruned';
    const refreshPrunedRes = await env.app.refreshCloudStateIfStale({ force: true });
    assert.equal(refreshPrunedRes.status, 'refreshed');
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).currentSessionId, 's-2');

    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(env.root.querySelector('#session-list-self-only').checked, true);
    assert.equal(env.root.querySelectorAll('[data-action="open-session"]').length, 2, '消失したr-2フィルターのみ解除され2件表示へ整合復帰');

    env.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.match(env.root.querySelector('[data-career-target-name]').textContent, /存続ゲスト/);
    env.root.querySelector('[data-action="open-stats-filter"]').click();
    assert.equal(env.modalRoot.querySelector('select[name="ruleId"]').value, '', '消失したルールIDはクリアされる');
    assert.ok(
      env.modalRoot.querySelector('[data-action="toggle-stats-participant"][data-player-id="g-keep"][aria-pressed="true"]'),
      '存続するg-keepは参加フィルターに維持される'
    );
    assert.equal(
      env.modalRoot.querySelector('[data-action="toggle-stats-participant"][data-player-id="g-del"][aria-pressed="true"]'),
      null,
      '消失したg-delのみ参加フィルターから除去される'
    );
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
  });

  it('初回統合待ち(#pendingCloudInitialSync)中に既参加共有URLを開いてもローカルストアを上書きせず初回統合確認モーダルへ誘導し、統合完了後に自動復帰する', async () => {
    let bootstrapCallCount = 0;
    let initialUploadCalled = false;
    const remoteSession = createCloudSessionSnapshot({
      gameSessionId: 's-remote-part',
      gameDate: '2026-04-02',
      memoText: 'クラウド既参加対局',
      shareScopeType: 'SHARED',
      publicShare: {
        publicToken: 'tok-remote-part',
        publicEnabled: true,
        guestJoinEnabled: false,
        expiresDatetime: null,
      },
    });
    const bootstrapPayload = {
      account: {
        user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分', userStatus: 'ACTIVE', registeredDatetime: '2026-06-01T00:00:00.000Z', lockVersion: 1 },
        authProviders: [
          { authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
        ],
      },
      guests: [
        { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [createSampleRule()],
      sessions: [remoteSession],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const env = mountPhase2TestApp(
      (store) => {
        store.addPlayer({ id: 'p-local-1', name: 'ローカル自分' });
        store.setSelfPlayer('p-local-1');
        store.addPlayer({ id: 'p-local-2', name: 'ローカル二郎' });
        store.addPlayer({ id: 'p-local-3', name: 'ローカル三郎' });
        store.addPlayer({ id: 'p-local-4', name: 'ローカル四郎' });
        store.createSession({
          id: 'local-sess-1',
          date: '2026-03-01',
          ruleId: 'rule-one-three',
          playerIds: ['p-local-1', 'p-local-2', 'p-local-3', 'p-local-4'],
          rate: 50,
          chipPrice: 100,
          memo: '未統合ローカル対局',
        });
      },
      {
        fetch: async (url, init = {}) => {
          const body = init.body ? JSON.parse(init.body) : null;
          if (url.endsWith('/api/v1/auth/otp/request')) {
            return createJsonResponse(200, { challengeId: 'ch-c2', expiresAt: '2026-04-02T12:10:00Z' });
          }
          if (url.endsWith('/api/v1/auth/otp/verify')) {
            return createJsonResponse(200, {
              accessToken: 'at-c2',
              accessTokenExpiresAt: '2026-04-02T13:00:00Z',
              refreshToken: 'rt-c2',
              refreshTokenExpiresAt: '2026-05-02T00:00:00Z',
              user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分', userStatus: 'ACTIVE', lockVersion: 1 },
            });
          }
          if (url.endsWith('/api/v1/sync/bootstrap')) {
            bootstrapCallCount += 1;
            return createJsonResponse(200, bootstrapPayload);
          }
          if (url.endsWith('/api/v1/sync/initial-upload')) {
            initialUploadCalled = true;
            return createJsonResponse(200, {
              mutationId: body.mutationId,
              uploaded: { guestCount: 3, ruleCount: 0, sessionCount: 1, halfGameCount: 0 },
            });
          }
          if (url.endsWith('/api/v1/public-shares/tok-remote-part')) {
            return createJsonResponse(
              200,
              buildPublicShareInspectData({
                gameSessionId: 's-remote-part',
                gameDate: '2026-04-02',
                isParticipant: true,
                guestJoinEnabled: false,
              })
            );
          }
          throw new Error(`未想定API: ${url}`);
        },
      }
    );

    // ローカルデータがある状態で OTP ログイン → 初回統合確認モーダルが開く → 一旦閉じて未統合状態を維持
    await loginViaEmailOtp(env);
    assert.ok(env.modalRoot.querySelector('[data-action="cloud-initial-upload"]'));
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(env.app.isCloudSyncActive(), false, '初回統合完了前は isCloudSyncActive() が false');
    const beforeBootstrapCount = bootstrapCallCount;
    const localBefore = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(localBefore.sessions[0].memo, '未統合ローカル対局');

    // 未統合のまま既参加共有 URL を開く → ローカルストアを上書きせず初回統合確認モーダルへ誘導する
    const openRes = await env.app.openPublicShareByToken('tok-remote-part');
    assert.equal(openRes.ok, true);
    assert.equal(openRes.value.mode, 'pendingInitialSync');
    assert.equal(bootstrapCallCount, beforeBootstrapCount, '未統合時は getBootstrap で上書きしない');
    assert.equal(
      JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions[0].memo,
      '未統合ローカル対局',
      '既存ローカル対局が無傷で保持される'
    );
    assert.ok(env.modalRoot.querySelector('[data-action="cloud-initial-upload"]'), '初回統合確認モーダルが再表示される');

    // 初回統合（アップロード）を実行 → 完了後に保留していた tok-remote-part が自動で通常対局として開く
    env.modalRoot.querySelector('[data-action="cloud-initial-upload"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(initialUploadCalled, true);
    assert.equal(env.app.isCloudSyncActive(), true);
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).currentSessionId, 's-remote-part');
    assert.equal(env.root.querySelector('[data-readonly-share-bar]'), null, '通常編集画面で開く');
  });

  it('refreshSessionの一時503/ネットワーク障害後もログイン継続状態を維持し、サーバー復帰後の自動再取得およびinspectPublicShare(optionalAuth)が正常回復する', async () => {
    let refreshMode = '503';
    let tokenSeq = 1;
    let expireNextBootstrapOnce = false;
    let inspectAuthHeaders = [];
    const session = createCloudSessionSnapshot({
      gameSessionId: 's-c3-rec',
      gameDate: '2026-04-03',
      memoText: 'リフレッシュ復帰対局',
      shareScopeType: 'SHARED',
      publicShare: {
        publicToken: 'tok-c3-rec',
        publicEnabled: true,
        guestJoinEnabled: false,
        expiresDatetime: null,
      },
    });
    const bootstrapPayload = {
      account: {
        user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分', userStatus: 'ACTIVE', registeredDatetime: '2026-06-01T00:00:00.000Z', lockVersion: 1 },
        authProviders: [
          { authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
        ],
      },
      guests: [
        { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [createSampleRule()],
      sessions: [session],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const env = mountPhase2TestApp(null, {
      autoRefreshCooldownMs: 60000,
      fetch: async (url, init) => {
        if (url.endsWith('/api/v1/auth/otp/request')) {
          return createJsonResponse(200, { challengeId: 'ch-c3', expiresAt: '2026-04-03T12:10:00Z' });
        }
        if (url.endsWith('/api/v1/auth/otp/verify')) {
          return createJsonResponse(200, {
            accessToken: 'at-c3-initial',
            accessTokenExpiresAt: '2026-04-03T13:00:00Z',
            refreshToken: 'rt-c3-initial',
            refreshTokenExpiresAt: '2026-05-03T00:00:00Z',
            user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url.endsWith('/api/v1/auth/refresh')) {
          if (refreshMode === '503') {
            return createJsonResponse(503, { error: { code: 'SERVICE_UNAVAILABLE', message: '一時障害' } });
          }
          if (refreshMode === 'network') {
            throw new TypeError('Failed to fetch');
          }
          tokenSeq += 1;
          return createJsonResponse(200, {
            accessToken: `at-c3-${tokenSeq}`,
            accessTokenExpiresAt: '2026-04-03T14:00:00Z',
            refreshToken: `rt-c3-${tokenSeq}`,
            refreshTokenExpiresAt: '2026-05-03T00:00:00Z',
            user: { userId: 'u-self', friendCode: 'SELF1234', displayName: '自分', userStatus: 'ACTIVE', lockVersion: 1 },
          });
        }
        if (url.endsWith('/api/v1/sync/bootstrap')) {
          if (expireNextBootstrapOnce && init?.headers?.Authorization === 'Bearer at-c3-initial') {
            expireNextBootstrapOnce = false;
            return createJsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: '期限切れ' } });
          }
          return createJsonResponse(200, bootstrapPayload);
        }
        if (url.endsWith('/api/v1/public-shares/tok-c3-rec')) {
          inspectAuthHeaders.push(init?.headers?.Authorization ?? null);
          return createJsonResponse(
            200,
            buildPublicShareInspectData({
              gameSessionId: 's-c3-rec',
              gameDate: '2026-04-03',
              isParticipant: true,
              guestJoinEnabled: false,
            })
          );
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // Access Token 期限切れ + refresh 503 一時障害 → failed-temporary・エラーバナーなし・ログイン継続状態維持
    expireNextBootstrapOnce = true;
    refreshMode = '503';
    const tempFailRes = await env.app.refreshCloudStateIfStale({ force: true });
    assert.equal(tempFailRes.status, 'failed-temporary');
    assert.equal(env.root.querySelector('.banner-error[role="alert"]'), null);
    assert.equal(env.app.cloudClient().accessToken(), null);
    assert.equal(env.app.cloudClient().isAuthenticated(), true);
    assert.equal(env.app.isCloudSyncActive(), true);

    // サーバー復帰後に inspectPublicShare（optionalAuth）経由で共有 URL を開く → 自動リフレッシュして既参加通常対局へ回復
    refreshMode = 'ok';
    const shareRes = await env.app.openPublicShareByToken('tok-c3-rec');
    assert.equal(shareRes.ok, true);
    assert.equal(shareRes.value.mode, 'participant');
    assert.equal(inspectAuthHeaders.length, 1);
    assert.match(inspectAuthHeaders[0], /^Bearer at-c3-/);

    // 再度リフレッシュのネットワーク一時障害を起こし、復帰後に refreshCloudStateIfStale が正常回復することを確認
    refreshMode = 'network';
    await assert.rejects(() => env.app.cloudClient().refreshSession(), (err) => err.code === 'NETWORK_ERROR');
    assert.equal(env.app.cloudClient().accessToken(), null);
    assert.equal(env.app.cloudClient().isAuthenticated(), true);
    assert.equal(env.app.isCloudSyncActive(), true);

    refreshMode = 'ok';
    const recoveredRes = await env.app.refreshCloudStateIfStale({ force: true });
    assert.equal(recoveredRes.status, 'refreshed');
    assert.ok(env.app.cloudClient().accessToken());
  });
});

describe('UI検証 Phase 2 監査強化: 00600回帰・起動/再取得同期整合・XSSエスケープ・410/403永久エラー・syncing二重送信抑止・point入力＆フレンド追加', () => {
  it('①ログイン済み00600絞り込み条件展開の回帰および⑥point入力ADD/UPDATE_HALF_GAME(directPointTenth)とsessionMemberPickerフレンド追加を検証する', async () => {
    const createRequests = [];
    const pointMutations = [];
    let pointServerSession = null;

    const env = mountPhase2TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;

        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-pt', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-pt',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-pt',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF2026', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'SELF2026',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [],
            },
            guests: [
              { guestPlayerId: 'g-a', playerName: 'ゲストA', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-b', playerName: 'ゲストB', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [createSampleRule()],
            sessions: [],
            friends: [
              {
                requesterUserId: 'u-self',
                addresseeUserId: 'u-fr-unadded',
                friendStatus: 'ACCEPTED',
                blockedByUserId: null,
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: '2026-06-01T01:00:00.000Z',
                lockVersion: 2,
                counterpartUser: { userId: 'u-fr-unadded', friendCode: 'FRND7777', displayName: '未追加フレンド', userStatus: 'ACTIVE' },
              },
            ],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/sessions' && method === 'GET') {
          return createJsonResponse(200, { sessions: [] });
        }
        if (url === '/api/v1/sessions' && method === 'POST') {
          createRequests.push(body);
          pointServerSession = {
            gameSessionId: body.gameSessionId,
            gameDate: body.gameDate,
            gameFormatType: 'FOUR_PLAYER',
            memoText: body.memoText ?? '',
            inputModeType: 'point',
            scoringRuleId: null,
            appliedRule: null,
            pointRateAmount: body.pointRateAmount,
            chipRateAmount: body.chipRateAmount,
            tableFeeSplitType: body.tableFeeSplitType,
            shareScopeType: 'SHARED',
            sessionStatus: 'ACTIVE',
            createdUserId: 'u-self',
            lockVersion: 1,
            participants: body.participants.map((p, idx) => ({
              slotNo: idx + 1,
              participantType: p.participantType,
              userId: p.participantType === 'USER' ? p.userId : null,
              ownerUserId: p.participantType === 'GUEST' ? p.ownerUserId : null,
              guestPlayerId: p.participantType === 'GUEST' ? p.guestPlayerId : null,
              displayName:
                p.userId === 'u-self'
                  ? '自分'
                  : p.userId === 'u-fr-unadded'
                    ? '未追加フレンド'
                    : p.guestPlayerId === 'g-a'
                      ? 'ゲストA'
                      : 'ゲストB',
              chipDeltaCount: 0,
              tableFeePaidAmount: 0,
              manualTableFeeAmount: 0,
            })),
            halfGames: [],
            settledTransfers: [],
            publicShare: null,
          };
          return createJsonResponse(201, { mutationId: body.mutationId, session: pointServerSession });
        }
        if (url.endsWith('/mutations') && method === 'POST') {
          pointMutations.push(body);
          const next = JSON.parse(JSON.stringify(pointServerSession));
          next.lockVersion = body.baseVersion + 1;
          if (body.commandType === 'ADD_HALF_GAME') {
            next.halfGames.push({
              halfGameNo: next.halfGames.length + 1,
              halfGameId: body.payload.halfGameId,
              lockVersion: 1,
              entries: body.payload.entries.map((e) => ({
                slotNo: e.slotNo,
                tiePriorityOrder: e.tiePriorityOrder,
                rawScoreAmount: null,
                directPointTenth: e.directPointTenth,
                tobiTargetSlotNo: null,
                yakitori: false,
              })),
            });
          } else if (body.commandType === 'UPDATE_HALF_GAME') {
            const target = next.halfGames.find((g) => g.halfGameId === body.payload.halfGameId);
            if (target) {
              target.entries = body.payload.entries.map((e) => ({
                slotNo: e.slotNo,
                tiePriorityOrder: e.tiePriorityOrder,
                rawScoreAmount: null,
                directPointTenth: e.directPointTenth,
                tobiTargetSlotNo: null,
                yakitori: false,
              }));
              target.lockVersion += 1;
            }
          }
          pointServerSession = next;
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            commandType: body.commandType,
            lockVersion: next.lockVersion,
            session: next,
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // ① ログイン済み状態で 00600 へ遷移してフィルターモーダルを開いても ReferenceError にならず描画されること（指摘1回帰）
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    env.root.querySelector('[data-action="open-stats-filter"]').click();
    assert.ok(env.modalRoot.querySelector('#stats-member-search'));
    assert.equal(env.modalRoot.querySelector('[data-session-friend-candidates]'), null);
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // ⑥ 00500 → 新規対局（point 入力モード）→ 成立済フレンドが台帳統合済みで sessionMemberPicker から直接選択でき createSession へ USER 送信される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-new-session"]').click();
    env.modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').click();
    env.modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    const friendTogglePill = env.modalRoot.querySelector('[data-action="toggle-modal-player"][data-player-id="u-fr-unadded"]');
    assert.ok(friendTogglePill, '成立済フレンドが sessionMemberPicker の候補に統合表示されること');
    assert.equal(friendTogglePill.getAttribute('aria-pressed'), 'true');
    assert.equal(env.modalRoot.querySelector('[data-session-friend-candidates]'), null);
    env.modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();

    assert.equal(createRequests.length, 1);
    assert.equal(createRequests[0].inputModeType, 'point');
    assert.equal('scoringRuleId' in createRequests[0], false);
    assert.equal('ruleAdjustment' in createRequests[0], false);
    assert.deepEqual(createRequests[0].participants, [
      { participantType: 'USER', userId: 'u-self' },
      { participantType: 'USER', userId: 'u-fr-unadded' },
      { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-a' },
      { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-b' },
    ]);

    // point 入力の ADD_HALF_GAME（directPointTenth 整数検証）
    env.root.querySelector('[data-action="open-new-game-modal"]').click();
    const ptInputs = env.modalRoot.querySelectorAll('[data-inline-score]');
    ptInputs[0].value = '45.5';
    ptInputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    ptInputs[1].value = '10.5';
    ptInputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    ptInputs[2].value = '-20.0';
    ptInputs[2].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    env.modalRoot.querySelector('[data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();

    assert.equal(pointMutations[0].commandType, 'ADD_HALF_GAME');
    assert.deepEqual(pointMutations[0].payload.entries, [
      { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 455, yakitori: false },
      { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 105, yakitori: false },
      { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -200, yakitori: false },
      { slotNo: 4, tiePriorityOrder: 3, directPointTenth: -360, yakitori: false },
    ]);

    // point 入力の UPDATE_HALF_GAME
    env.root.querySelector('[data-action="edit-game"]').click();
    const editPtInputs = env.modalRoot.querySelectorAll('[data-inline-score]');
    editPtInputs[0].value = '50.0';
    editPtInputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    editPtInputs[3].value = '-40.5';
    editPtInputs[3].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    env.modalRoot.querySelector('[data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();

    assert.equal(pointMutations[1].commandType, 'UPDATE_HALF_GAME');
    assert.equal(pointMutations[1].payload.halfGameId, pointMutations[0].payload.halfGameId);
    assert.deepEqual(pointMutations[1].payload.entries, [
      { slotNo: 1, tiePriorityOrder: 0, directPointTenth: 500, yakitori: false },
      { slotNo: 2, tiePriorityOrder: 1, directPointTenth: 105, yakitori: false },
      { slotNo: 3, tiePriorityOrder: 2, directPointTenth: -200, yakitori: false },
      { slotNo: 4, tiePriorityOrder: 3, directPointTenth: -405, yakitori: false },
    ]);
  });

  it('②restoreCloudSessionOnBoot / handleAccountRefreshBootstrap のローカル反映および未送信あり時の409検知維持を検証する', async () => {
    // (a) 未送信キュー0件の起動時復元 → bootstrap 内容が #store へ反映される
    const serverSessV2 = createCloudSessionSnapshot({
      gameSessionId: 'sess-boot-sync',
      gameDate: '2026-07-05',
      memoText: '他端末更新済みメモ',
      lockVersion: 2,
    });
    const bootStorage = new MemoryStorage();
    bootStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-sync-boot');
    const bootEnv = mountPhase2TestApp(undefined, {
      cloudTokenStorage: bootStorage,
      cloudQueueStorage: bootStorage,
      fetch: async (url) => {
        if (url === '/api/v1/auth/refresh') {
          return createJsonResponse(200, {
            accessToken: 'at-boot-sync',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-sync-boot-2',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'BOOT2222', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'BOOT2222',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [],
            },
            guests: [
              { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [createSampleRule()],
            sessions: [serverSessV2],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    const bootRes = await bootEnv.app.cloudRestoreResult();
    assert.equal(bootRes.restored, true);
    const localAfterBoot = JSON.parse(bootEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(localAfterBoot.sessions.length, 1);
    assert.equal(localAfterBoot.sessions[0].memo, '他端末更新済みメモ');

    // (b) 未送信キュー1件あり（baseVersion=1）の起動時復元 → bootstrap 上書きせず flush → 409 競合モーダルで停止
    const conflictBootStorage = new MemoryStorage();
    conflictBootStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-conflict-boot');
    conflictBootStorage.setItem(
      'janbo_auto_cloud_pending_mutations_v1',
      JSON.stringify([
        {
          mutationId: 'mut-offline-boot-1',
          sessionId: 'sess-boot-sync',
          baseVersion: 1,
          commandType: 'UPDATE_RATES',
          payload: { pointRateAmount: 200, chipRateAmount: 100 },
          enqueuedAt: '2026-07-05T01:00:00.000Z',
        },
      ])
    );
    const serverSessV3 = createCloudSessionSnapshot({
      gameSessionId: 'sess-boot-sync',
      gameDate: '2026-07-05',
      memoText: 'サーバーv3メモ',
      lockVersion: 3,
    });
    let refreshBootstrapCalls = 0;
    const conflictBootEnv = mountPhase2TestApp(undefined, {
      cloudTokenStorage: conflictBootStorage,
      cloudQueueStorage: conflictBootStorage,
      fetch: async (url, init = {}) => {
        if (url === '/api/v1/auth/refresh') {
          return createJsonResponse(200, {
            accessToken: 'at-cb',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-cb-2',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'BOOT3333', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          refreshBootstrapCalls += 1;
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'BOOT3333',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [],
            },
            guests: [
              { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [createSampleRule()],
            sessions: [serverSessV3],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/sessions/sess-boot-sync/mutations' && init.method === 'POST') {
          const body = JSON.parse(init.body);
          assert.equal(body.baseVersion, 1, '未送信キューの元 baseVersion=1 で送信され 409 を検知すること');
          return createJsonResponse(409, {
            error: {
              code: 'VERSION_CONFLICT',
              message: '他端末で更新されています。',
              details: { currentVersion: 3, session: serverSessV3 },
            },
          });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    await conflictBootEnv.app.cloudRestoreResult();
    assert.equal(conflictBootEnv.app.pendingMutationQueue().hasConflict(), true);
    assert.equal(
      conflictBootEnv.modalRoot.querySelector('#janbo-modal-title').textContent,
      '同期の競合が発生しました'
    );

    // (c) handleAccountRefreshBootstrap: 未解決競合中は bootstrap を再取得せず競合モーダルで停止、解決後に最新取得するとローカルへ反映される
    conflictBootEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    conflictBootEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    conflictBootEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    const bootstrapBefore = refreshBootstrapCalls;
    conflictBootEnv.root.querySelector('[data-action="account-refresh-bootstrap"]').click();
    await conflictBootEnv.app.lastCloudActionResult();
    assert.equal(refreshBootstrapCalls, bootstrapBefore, '競合未解決のまま bootstrap 再取得しない');
    assert.equal(
      conflictBootEnv.modalRoot.querySelector('#janbo-modal-title').textContent,
      '同期の競合が発生しました'
    );

    // 競合を「最新を取り込む」で解決後、最新情報を再取得するとローカルへ反映される
    conflictBootEnv.modalRoot.querySelector('[data-action="resolve-conflict-accept-server"]').click();
    conflictBootEnv.root.querySelector('[data-action="account-refresh-bootstrap"]').click();
    await conflictBootEnv.app.lastCloudActionResult();
    assert.equal(refreshBootstrapCalls, bootstrapBefore + 1);
    const localAfterRefresh = JSON.parse(conflictBootEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(localAfterRefresh.sessions[0].memo, 'サーバーv3メモ');
  });

  it('③XSSエスケープ・④410/403永久エラーと未送信破棄・⑤通信中syncing/disabled/aria-busyと二重送信抑止を検証する', async () => {
    const xssPayload = '<img src=x onerror=alert(1)><script>evil()</script>';
    let mutateMode = 'hold';
    let resolveHeldMutation = null;
    let mutateCallCount = 0;
    let friendReqHoldCount = 0;
    let resolveFriendReq = null;

    const env = mountPhase2TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-x', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-x',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-x',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'XSS12345', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'XSS12345',
                displayName: '自分',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [],
            },
            guests: [
              { guestPlayerId: 'g-taro', playerName: '太郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [createSampleRule()],
            sessions: [createCloudSessionSnapshot({ gameSessionId: 'sess-err-1', lockVersion: 1 })],
            friends: [
              {
                requesterUserId: 'u-xss',
                addresseeUserId: 'u-self',
                friendStatus: 'ACCEPTED',
                blockedByUserId: null,
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: '2026-06-01T01:00:00.000Z',
                lockVersion: 2,
                counterpartUser: { userId: 'u-xss', friendCode: 'XSS99999', displayName: xssPayload, userStatus: 'ACTIVE' },
              },
            ],
            guestClaims: [
              {
                claimRequestId: 'cl-xss-1',
                ownerUserId: 'u-xss',
                guestPlayerId: 'g-xss',
                targetUserId: 'u-self',
                claimStatus: 'PENDING',
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: null,
                lockVersion: 1,
                guestPlayerName: xssPayload,
                ownerDisplayName: xssPayload,
                targetDisplayName: '自分',
              },
              {
                claimRequestId: 'cl-malformed',
                ownerUserId: 'u-xss',
                guestPlayerId: 'g-xss-2',
                targetUserId: 'u-self',
                claimStatus: 'PENDING',
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: null,
                lockVersion: 1,
                guestPlayerName: '不正検証',
                ownerDisplayName: '検証者',
                targetDisplayName: '自分',
              },
            ],
            pendingApprovalCount: 2,
          });
        }
        if (url === '/api/v1/guest-claims/cl-xss-1/approve' && method === 'POST') {
          return createJsonResponse(409, {
            error: {
              code: 'GUEST_CLAIM_DUPLICATE_PARTICIPANT',
              message: `重複エラー ${xssPayload}`,
              details: {
                conflictSessions: [
                  {
                    gameSessionId: `sess-${xssPayload}`,
                    gameDate: `2026-06-15${xssPayload}`,
                    guestSlotNo: 2,
                    existingUserSlotNo: 1,
                  },
                ],
              },
            },
          });
        }
        if (url === '/api/v1/guest-claims/cl-malformed/approve' && method === 'POST') {
          return createJsonResponse(409, {
            error: {
              code: 'GUEST_CLAIM_DUPLICATE_PARTICIPANT',
              message: '不正形式テスト',
              details: {
                conflictSessions: [
                  { gameSessionId: 's1', gameDate: '2026-06-15', guestSlotNo: '<script>1</script>', existingUserSlotNo: 1 },
                ],
              },
            },
          });
        }
        if (url === '/api/v1/sessions/sess-err-1/public-share' && method === 'PUT') {
          return createJsonResponse(200, {
            publicShare: {
              gameSessionId: 'sess-err-1',
              publicToken: 'tok-xss',
              publicEnabled: true,
              guestJoinEnabled: false,
              expiresDatetime: null,
              tokenRotatedDatetime: '2026-07-03T15:00:00.000Z',
              lockVersion: 1,
            },
            shareUrl: `https://example.com/s/tok?x=${xssPayload}`,
          });
        }
        if (url === '/api/v1/friends?friendCode=HOLD1234' && method === 'GET') {
          return createJsonResponse(200, {
            user: { userId: 'u-hold', friendCode: 'HOLD1234', displayName: '保留相手', userStatus: 'ACTIVE' },
            isSelf: false,
            relationStatus: null,
            relation: null,
          });
        }
        if (url === '/api/v1/friends/requests' && method === 'POST') {
          friendReqHoldCount += 1;
          return await new Promise((resolve) => {
            resolveFriendReq = () =>
              resolve(
                createJsonResponse(201, {
                  friend: {
                    requesterUserId: 'u-self',
                    addresseeUserId: 'u-hold',
                    friendStatus: 'PENDING',
                    blockedByUserId: null,
                    requestedDatetime: '2026-07-01T00:00:00.000Z',
                    respondedDatetime: null,
                    lockVersion: 1,
                    counterpartUser: { userId: 'u-hold', friendCode: 'HOLD1234', displayName: '保留相手', userStatus: 'ACTIVE' },
                  },
                })
              );
          });
        }
        if (url === '/api/v1/sessions/sess-err-1/mutations' && method === 'POST') {
          mutateCallCount += 1;
          if (mutateMode === 'hold') {
            return await new Promise((resolve) => {
              resolveHeldMutation = () =>
                resolve(
                  createJsonResponse(403, {
                    error: { code: 'SESSION_FORBIDDEN', message: 'この対局の編集権限がありません。' },
                  })
                );
            });
          }
          if (mutateMode === '410') {
            return createJsonResponse(410, {
              error: { code: 'SESSION_DELETED', message: '論理削除済みの対局は編集できません。' },
            });
          }
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // ③ XSS エスケープ検証（フレンド名・引き継ぎ申請名・エラー文言・conflictSessions）
    assert.equal(env.root.querySelectorAll('script, img').length, 0);
    env.root.querySelector('[data-guest-claim-incoming-row="cl-xss-1"] [data-action="approve-guest-claim"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(env.root.querySelector('[data-guest-claim-conflict-box]'));
    assert.equal(env.root.querySelectorAll('script, img').length, 0);

    // 不正形式の conflictSessions（非整数 slotNo）は検証エラーで拒否され描画されない
    env.root.querySelector('[data-guest-claim-incoming-row="cl-malformed"] [data-action="approve-guest-claim"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-guest-claim-conflict-box]'), null);
    assert.match(env.root.querySelector('.banner-error[role="alert"]').textContent, /conflictSessions/);

    // ⑤ フレンド申請通信中の disabled / aria-busy="true" と二重送信抑止
    env.root.querySelector('#friend-search-code').value = 'HOLD1234';
    env.root.querySelector('form[data-form="account-friend-search"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    env.root.querySelector('[data-action="send-friend-request"]').click();
    const busySendBtn = env.root.querySelector('[data-action="send-friend-request"]');
    assert.equal(busySendBtn.disabled, true);
    assert.equal(busySendBtn.getAttribute('aria-busy'), 'true');
    busySendBtn.click();
    assert.equal(friendReqHoldCount, 1);
    resolveFriendReq();
    await env.app.lastCloudActionResult();

    // ③ 共有 URL の XSS エスケープ検証（対局設定モーダル → 対局を共有）
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-err-1"]').click();
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="open-public-share-modal"]').click();
    env.modalRoot.querySelector('[data-action="toggle-public-share"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.modalRoot.querySelectorAll('script, img').length, 0);
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // ⑤ flushPendingMutations 通信中の data-sync-status="syncing"・disabled・aria-busy="true"・二重送信抑止 および ④ 403 Forbidden 永久エラー
    env.navigator.onLine = false;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="6"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 1);

    env.navigator.onLine = true;
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('[data-action="manual-resync-session"]').click();
    assert.equal(
      env.root.querySelector('[data-sync-status]').getAttribute('data-sync-status'),
      'syncing',
      '送信開始直後に syncing 状態が描画されること'
    );
    // 同期中に対局設定を開いても手動再同期ボタンは disabled & aria-busy="true" で二重送信抑止される
    env.root.querySelector('[data-action="open-edit-session"]').click();
    const syncingBtn = env.modalRoot.querySelector('[data-action="manual-resync-session"]');
    assert.equal(syncingBtn.disabled, true);
    assert.equal(syncingBtn.getAttribute('aria-busy'), 'true');
    syncingBtn.click();
    assert.equal(mutateCallCount, 1, '同期中の連打で二重送信されないこと');
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 403 Forbidden 完了 → 共有状態バーに同期エラー表示＋「未送信を破棄」でキューのみ破棄（対局自体は残る）
    resolveHeldMutation();
    await env.app.lastSyncFlushResult();
    assert.equal(env.root.querySelector('[data-sync-status]').getAttribute('data-sync-status'), 'error');
    assert.ok(env.root.querySelector('[data-action="discard-session-sync-error"]'));
    env.root.querySelector('[data-action="discard-session-sync-error"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(env.app.pendingMutationQueue().hasPermanentError(), false);
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.length, 1);

    // ④ 410 Gone 永久エラー → 共有状態バーに同期エラー表示＋「未送信を破棄」で削除済み対局をローカルから除去し 00500 へ戻る
    mutateMode = '410';
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="7"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();
    assert.equal(env.root.querySelector('[data-sync-status]').getAttribute('data-sync-status'), 'error');
    env.root.querySelector('[data-action="discard-session-sync-error"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.length, 0);
    assert.ok(env.root.querySelector('[data-session-list-toolbar]'), '410 破棄後に 00500 へ戻ること');
  });
});

describe('UI検証 Phase 2: 3人麻雀セット (THREE_PLAYER) のクラウド計算ルール・対局作成・UPDATE_SETTINGS・半荘同期 (SCN-MJA-022)', () => {
  it('00400の3人用ルール作成で gameFormatType=THREE_PLAYER・uma[3]=null を送信し、00500の3人セット対局作成・0半荘UPDATE_SETTINGS・3人半荘追加がクラウド契約と完全整合する', async () => {
    const recordedRulePosts = [];
    const recordedSessionPosts = [];
    const recordedMutations = [];
    let currentLockVersion = 1;

    const makeSanmaSessionSnapshot = (overrides = {}) => ({
      gameSessionId: 'sess-cloud-3p',
      gameDate: '2026-08-10',
      gameFormatType: 'THREE_PLAYER',
      venueName: null,
      memoText: '',
      inputModeType: 'raw',
      scoringRuleId: 'rule-sanma-0-20',
      appliedRule: {
        ruleName: '三麻定番 (0-20)',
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
      },
      pointRateAmount: 50,
      chipRateAmount: 100,
      tableFeeSplitType: 'equal',
      shareScopeType: 'PRIVATE',
      sessionStatus: 'ACTIVE',
      createdUserId: 'u-self',
      lockVersion: currentLockVersion,
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '山田', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-jiro', displayName: '次郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-saburo', displayName: '三郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [],
      settledTransfers: [],
      openInvites: [],
      publicShare: null,
      ...overrides,
    });

    const bootstrapData = {
      account: {
        user: {
          userId: 'u-self',
          friendCode: 'SELF1234',
          displayName: '山田',
          userStatus: 'ACTIVE',
          registeredDatetime: '2026-07-01T00:00:00.000Z',
          lockVersion: 1,
        },
        authProviders: [{ authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com' }],
      },
      guests: [
        { guestPlayerId: 'g-jiro', playerName: '次郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-saburo', playerName: '三郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-shiro', playerName: '四郎', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [
        createSampleRule('rule-one-three', '定番ワンスリー (10-30)', 0, 1),
        {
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
          displayOrder: 1,
          lockVersion: 1,
        },
      ],
      sessions: [],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const fetchMock = async (url, init = {}) => {
      const path = new URL(url, 'https://api.example.test').pathname;
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      if (path === '/api/v1/auth/refresh' && method === 'POST') {
        return createJsonResponse(200, {
          accessToken: 'at-3p-ui',
          refreshToken: 'rt-3p-ui',
          user: bootstrapData.account.user,
        });
      }
      if (path === '/api/v1/sync/bootstrap' && method === 'GET') {
        return createJsonResponse(200, bootstrapData);
      }
      if (path === '/api/v1/rules' && method === 'POST') {
        recordedRulePosts.push(body);
        return createJsonResponse(201, {
          rule: {
            scoringRuleId: body.scoringRuleId,
            ruleName: body.name,
            gameFormatType: body.gameFormatType,
            isPreset: false,
            startScoreAmount: body.startPoints,
            returnScoreAmount: body.returnPoints,
            uma1stTenth: body.uma[0] * 10,
            uma2ndTenth: body.uma[1] * 10,
            uma3rdTenth: body.uma[2] * 10,
            uma4thTenth: body.uma[3] === null ? null : body.uma[3] * 10,
            roundingUnitAmount: body.roundingUnit,
            roundingMethodType: body.roundingMethod,
            tieRuleType: body.tieRule,
            tobiEnabled: body.tobiEnabled,
            tobiBonusTenth: body.tobiBonus * 10,
            hakoshita: body.hakoshita,
            yakitoriEnabled: body.yakitoriEnabled,
            yakitoriPenaltyTenth: body.yakitoriPenalty * 10,
            yakitoriModeType: body.yakitoriMode,
            displayOrder: 0,
            lockVersion: 1,
          },
        });
      }
      if (path === '/api/v1/sessions' && method === 'POST') {
        recordedSessionPosts.push(body);
        currentLockVersion = 1;
        return createJsonResponse(201, {
          mutationId: body.mutationId,
          session: makeSanmaSessionSnapshot({
            gameSessionId: body.gameSessionId,
            gameDate: body.gameDate,
            memoText: body.memoText,
            scoringRuleId: body.scoringRuleId,
          }),
        });
      }
      if (path.endsWith('/mutations') && method === 'POST') {
        recordedMutations.push(body);
        currentLockVersion += 1;
        const sid = path.split('/')[4];
        const halfGames =
          body.commandType === 'ADD_HALF_GAME'
            ? [
                {
                  halfGameId: body.payload.halfGameId,
                  halfGameNo: 1,
                  lockVersion: 1,
                  entries: body.payload.entries,
                },
              ]
            : [];
        return createJsonResponse(200, {
          mutationId: body.mutationId,
          commandType: body.commandType,
          lockVersion: currentLockVersion,
          session: makeSanmaSessionSnapshot({
            gameSessionId: sid,
            memoText: body.payload.memoText ?? '三麻更新メモ',
            halfGames,
          }),
        });
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    };

    const tokenStorage = new MemoryStorage();
    tokenStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-initial-3p');
    const env = mountPhase2TestApp(undefined, {
      fetch: fetchMock,
      cloudTokenStorage: tokenStorage,
    });
    await env.app.cloudRestoreResult();

    // 1. 00400 計算ルールタブで「3人用」へ切替→カスタムルール作成→POST /api/v1/rules に gameFormatType:'THREE_PLAYER' & uma:[25,0,-25,null] を送信
    env.root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    env.root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="THREE_PLAYER"]').click();
    env.root.querySelector('[data-action="open-new-rule"]').click();
    assert.equal(env.modalRoot.querySelector('input[name="uma3"]'), null);
    env.modalRoot.querySelector('#rule-name-input').value = '三麻クラウド0-25';
    env.modalRoot.querySelector('input[name="uma0"]').value = '25';
    env.modalRoot.querySelector('input[name="uma1"]').value = '0';
    env.modalRoot.querySelector('input[name="uma2"]').value = '-25';
    env.modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(recordedRulePosts.length, 1);
    assert.equal(recordedRulePosts[0].gameFormatType, 'THREE_PLAYER');
    assert.deepEqual(recordedRulePosts[0].uma, [25, 0, -25, null]);
    assert.equal('gameFormat' in recordedRulePosts[0], false);

    // 2. 00500 から「3人セット」新規対局を作成→POST /api/v1/sessions に gameFormatType:'THREE_PLAYER' & 3人参加を送信
    env.root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-new-session"]').click();
    env.modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="THREE_PLAYER"]').click();
    // 初期4人選択から4人目を外して3人固定にする
    const selectedBtns = env.modalRoot.querySelectorAll('[data-session-selected-list] [data-action="toggle-modal-player"]');
    if (selectedBtns.length > 3) {
      selectedBtns[3].click();
    }
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(recordedSessionPosts.length, 1);
    assert.equal(recordedSessionPosts[0].gameFormatType, 'THREE_PLAYER');
    assert.equal(recordedSessionPosts[0].participants.length, 3);
    assert.equal(recordedSessionPosts[0].tableFeeSplitType, 'equal');

    // 3. 0半荘状態で UPDATE_SETTINGS を実行し gameFormatType:'THREE_PLAYER' が送信される
    env.root.querySelector('[data-action="open-edit-session"]').click();
    env.modalRoot.querySelector('#session-memo-input').value = '三麻更新メモ';
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastSyncFlushResult();
    assert.equal(recordedMutations[0].commandType, 'UPDATE_SETTINGS');
    assert.equal(recordedMutations[0].payload.gameFormatType, 'THREE_PLAYER');

    // 4. 3人半荘追加で ADD_HALF_GAME（3明細・tiePriorityOrder 0〜2）が送信される
    env.root.querySelector('[data-action="open-new-game-modal"]').click();
    const scoreInputs = env.modalRoot.querySelectorAll('[data-inline-score]');
    assert.equal(scoreInputs.length, 3);
    scoreInputs[0].value = '450';
    scoreInputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    scoreInputs[1].value = '350';
    scoreInputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(scoreInputs[2].value, '250');
    env.modalRoot.querySelector('[data-keypad-key="submit"]').click();
    await env.app.lastSyncFlushResult();
    assert.equal(recordedMutations[1].commandType, 'ADD_HALF_GAME');
    assert.equal(recordedMutations[1].payload.entries.length, 3);
    assert.deepEqual(
      recordedMutations[1].payload.entries.map((e) => e.tiePriorityOrder),
      [0, 1, 2]
    );
  });
});

describe('UI検証: ログイン時プレイヤー台帳5種別バッジ・アカウント表示名即時同期・引継済旧ゲスト除外・フレンド別名モーダル・防御ガード (RULE-00400-001 / RULE-00400-009 / RULE-CLD-005 / SCN-MJA-017〜019)', () => {
  it('未ログイン時のローカル2ボタン維持、ログイン時の空アカウント本人固定・5種別バッジ・引継済旧ゲスト除外・別名モーダル双方向起動・表示名即時同期・フレンド/引継連動・防御ガード・CSS基準を一貫検証する', async () => {
    // 0. 未ログイン時は従来どおり「自分」「編集」の2ボタン構成を維持し、ログイン用種別バッジは表示しない
    const unauthEnv = mountPhase2TestApp((store) => {
      store.addPlayer({ id: 'p-local-1', name: 'ローカル太郎' });
      store.addPlayer({ id: 'p-local-2', name: 'ローカル花子' });
    });
    unauthEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    assert.ok(unauthEnv.root.querySelector('[data-ledger-player-row="p-local-1"] [data-action="toggle-self-player"]'));
    assert.ok(unauthEnv.root.querySelector('[data-ledger-player-row="p-local-1"] [data-action="open-edit-player"]'));
    assert.equal(unauthEnv.root.querySelector('[data-ledger-player-badge]'), null);

    // 1. 空のクラウドアカウントでログインしても本人が selfPlayerId 固定で登録され、00500 で初回自分登録モーダルが出ない
    const emptyCloudEnv = mountPhase2TestApp(undefined, {
      fetch: async (url) => {
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-emp', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-emp',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-emp',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-empty-self', friendCode: 'EMPT0001', displayName: '空アカウント本人', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-empty-self',
                friendCode: 'EMPT0001',
                displayName: '空アカウント本人',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-07-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [],
            },
            guests: [],
            rules: [],
            sessions: [],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    emptyCloudEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(emptyCloudEnv);
    const emptySaved = JSON.parse(emptyCloudEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(emptySaved.selfPlayerId, 'u-empty-self');
    assert.deepEqual(emptySaved.players, [{ id: 'u-empty-self', name: '空アカウント本人' }]);
    // 未引き継ぎゲスト・成立済フレンド不在時は「過去ゲストを引き継ぐ」ボタンを非表示にし案内文のみ表示する
    const emptyGuestClaimsCard = emptyCloudEnv.root.querySelector('[data-account-guest-claims-card]');
    assert.ok(emptyGuestClaimsCard);
    assert.equal(emptyGuestClaimsCard.querySelector('[data-action="open-guest-claim-modal"]'), null);
    assert.match(emptyGuestClaimsCard.textContent, /未引き継ぎのゲストとフレンド登録済みの相手がいる場合に申請できます/);
    emptyCloudEnv.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(emptyCloudEnv.modalRoot.querySelector('[role="dialog"]'), null, '空クラウドアカウントでも本人登録済みのため初回自分モーダルを出さない');

    // 2. 全5種別＋引継済旧ゲスト＋承認待ちフレンド申請＋過去ゲスト引き継ぎを含むクラウド環境
    let selfDisplayName = '自分本人';
    let selfLockVersion = 1;
    let aliceAlias = null;
    let aliceLockVersion = 2;
    let aliasConflictOnce = true;
    let charlieRemoved = false;
    let daveApproved = false;
    let claimApproved = false;
    const aliasApiCalls = [];

    const buildFriendsState = () => {
      const list = [
        {
          requesterUserId: 'u-self',
          addresseeUserId: 'u-alice',
          friendStatus: 'ACCEPTED',
          blockedByUserId: null,
          requestedDatetime: '2026-06-01T00:00:00.000Z',
          respondedDatetime: '2026-06-01T01:00:00.000Z',
          counterpartAliasName: aliceAlias,
          lockVersion: aliceLockVersion,
          counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1111', displayName: 'アリス', userStatus: 'ACTIVE' },
        },
        {
          requesterUserId: 'u-dave',
          addresseeUserId: 'u-self',
          friendStatus: daveApproved ? 'ACCEPTED' : 'PENDING',
          blockedByUserId: null,
          requestedDatetime: '2026-06-20T00:00:00.000Z',
          respondedDatetime: daveApproved ? '2026-07-01T02:00:00.000Z' : null,
          counterpartAliasName: null,
          lockVersion: daveApproved ? 2 : 1,
          counterpartUser: { userId: 'u-dave', friendCode: 'DAVE4444', displayName: 'デイブ', userStatus: 'ACTIVE' },
        },
      ];
      if (!charlieRemoved) {
        list.push({
          requesterUserId: 'u-self',
          addresseeUserId: 'u-charlie',
          friendStatus: 'ACCEPTED',
          blockedByUserId: null,
          requestedDatetime: '2026-06-02T00:00:00.000Z',
          respondedDatetime: '2026-06-02T01:00:00.000Z',
          counterpartAliasName: null,
          lockVersion: 2,
          counterpartUser: { userId: 'u-charlie', friendCode: 'CHAR3333', displayName: 'チャーリー', userStatus: 'ACTIVE' },
        });
      }
      return list;
    };

    const env = mountPhase2TestApp(undefined, {
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;

        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-p', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-p',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-p',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF9999', displayName: selfDisplayName, userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-self',
                friendCode: 'SELF9999',
                displayName: selfDisplayName,
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: selfLockVersion,
              },
              authProviders: [],
            },
            guests: [
              { guestPlayerId: 'g-own-unlinked', playerName: 'マイゲスト', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              {
                guestPlayerId: 'g-own-claim-target',
                playerName: '引継予定ゲスト',
                linkedUserId: claimApproved ? 'u-alice' : null,
                linkedDatetime: claimApproved ? '2026-07-02T00:00:00.000Z' : null,
                lockVersion: claimApproved ? 2 : 1,
              },
              {
                guestPlayerId: 'g-already-linked',
                playerName: '引継済旧ゲスト',
                linkedUserId: 'u-alice',
                linkedDatetime: '2026-06-15T00:00:00.000Z',
                lockVersion: 2,
              },
            ],
            rules: [createSampleRule()],
            sessions: [
              createCloudSessionSnapshot({
                gameSessionId: 'sess-5types',
                shareScopeType: 'SHARED',
                participants: [
                  { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: selfDisplayName, chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
                  { slotNo: 2, participantType: 'USER', userId: 'u-alice', ownerUserId: null, guestPlayerId: null, displayName: 'アリス', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
                  { slotNo: 3, participantType: 'USER', userId: 'u-stranger', ownerUserId: null, guestPlayerId: null, displayName: '非フレンド利用者', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
                  { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-alice', guestPlayerId: 'g-other-1', displayName: '他者ゲスト', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
                  { slotNo: 5, participantType: 'WITHDRAWN', userId: null, ownerUserId: null, guestPlayerId: null, displayName: '退会太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
                ],
              }),
            ],
            friends: buildFriendsState(),
            guestClaims: claimApproved
              ? []
              : [
                  {
                    claimRequestId: 'cl-sync-1',
                    ownerUserId: 'u-alice',
                    guestPlayerId: 'g-past-alice',
                    targetUserId: 'u-self',
                    claimStatus: 'PENDING',
                    requestedDatetime: '2026-06-25T00:00:00.000Z',
                    respondedDatetime: null,
                    lockVersion: 1,
                    guestPlayerName: '過去自分枠',
                    ownerDisplayName: 'アリス',
                    targetDisplayName: selfDisplayName,
                  },
                ],
            pendingApprovalCount: claimApproved ? 0 : 2,
          });
        }
        if (url === '/api/v1/friends/u-alice/alias' && method === 'PATCH') {
          aliasApiCalls.push(body);
          if (aliasConflictOnce) {
            aliasConflictOnce = false;
            aliceLockVersion = 3;
            aliceAlias = '別端末仮別名';
            return createJsonResponse(409, {
              error: {
                code: 'VERSION_CONFLICT',
                message: 'フレンド情報が他の端末で更新されています。',
                details: {
                  currentVersion: 3,
                  friend: {
                    requesterUserId: 'u-self',
                    addresseeUserId: 'u-alice',
                    friendStatus: 'ACCEPTED',
                    blockedByUserId: null,
                    requestedDatetime: '2026-06-01T00:00:00.000Z',
                    respondedDatetime: '2026-06-01T01:00:00.000Z',
                    counterpartAliasName: aliceAlias,
                    lockVersion: aliceLockVersion,
                    counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1111', displayName: 'アリス', userStatus: 'ACTIVE' },
                  },
                },
              },
            });
          }
          assert.equal(body.baseVersion, aliceLockVersion);
          aliceAlias = body.aliasName;
          aliceLockVersion += 1;
          return createJsonResponse(200, {
            friend: {
              requesterUserId: 'u-self',
              addresseeUserId: 'u-alice',
              friendStatus: 'ACCEPTED',
              blockedByUserId: null,
              requestedDatetime: '2026-06-01T00:00:00.000Z',
              respondedDatetime: '2026-06-01T01:00:00.000Z',
              counterpartAliasName: aliceAlias,
              lockVersion: aliceLockVersion,
              counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1111', displayName: 'アリス', userStatus: 'ACTIVE' },
            },
          });
        }
        if (url === '/api/v1/account' && method === 'PATCH') {
          assert.equal(body.baseVersion, selfLockVersion);
          selfDisplayName = body.displayName;
          selfLockVersion += 1;
          return createJsonResponse(200, {
            user: {
              userId: 'u-self',
              friendCode: 'SELF9999',
              displayName: selfDisplayName,
              userStatus: 'ACTIVE',
              registeredDatetime: '2026-06-01T00:00:00.000Z',
              lockVersion: selfLockVersion,
            },
          });
        }
        if (url === '/api/v1/friends/requests/u-dave/respond' && method === 'POST') {
          daveApproved = true;
          return createJsonResponse(200, {
            friend: {
              requesterUserId: 'u-dave',
              addresseeUserId: 'u-self',
              friendStatus: 'ACCEPTED',
              blockedByUserId: null,
              requestedDatetime: '2026-06-20T00:00:00.000Z',
              respondedDatetime: '2026-07-01T02:00:00.000Z',
              counterpartAliasName: null,
              lockVersion: 2,
              counterpartUser: { userId: 'u-dave', friendCode: 'DAVE4444', displayName: 'デイブ', userStatus: 'ACTIVE' },
            },
          });
        }
        if (url === '/api/v1/friends/u-charlie' && method === 'DELETE') {
          charlieRemoved = true;
          return createJsonResponse(200, { deleted: true, counterpartUserId: 'u-charlie' });
        }
        if (url === '/api/v1/friends/u-alice/block' && method === 'POST') {
          aliceAlias = null;
          aliceLockVersion += 1;
          return createJsonResponse(200, {
            friend: {
              requesterUserId: 'u-self',
              addresseeUserId: 'u-alice',
              friendStatus: 'BLOCKED',
              blockedByUserId: 'u-self',
              requestedDatetime: '2026-06-01T00:00:00.000Z',
              respondedDatetime: '2026-07-01T03:00:00.000Z',
              counterpartAliasName: null,
              lockVersion: aliceLockVersion,
              counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1111', displayName: 'アリス', userStatus: 'ACTIVE' },
            },
            cancelledGuestClaimCount: 0,
          });
        }
        if (url === '/api/v1/guest-claims/cl-sync-1/approve' && method === 'POST') {
          claimApproved = true;
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            claim: {
              claimRequestId: 'cl-sync-1',
              ownerUserId: 'u-alice',
              guestPlayerId: 'g-past-alice',
              targetUserId: 'u-self',
              claimStatus: 'APPROVED',
              requestedDatetime: '2026-06-25T00:00:00.000Z',
              respondedDatetime: '2026-07-02T00:00:00.000Z',
              lockVersion: 2,
              guestPlayerName: '過去自分枠',
              ownerDisplayName: 'アリス',
              targetDisplayName: selfDisplayName,
            },
            transferredSlotCount: 1,
            updatedSessionCount: 1,
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);

    // 2-1. プレイヤー台帳タブ: 自分切替ボタン非表示・5種別1対1バッジ・引継済旧ゲスト除外
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').click();
    assert.equal(env.root.querySelector('[data-action="toggle-self-player"]'), null, 'ログイン時は自分切替ボタン非表示');
    assert.equal(env.root.querySelector('[data-ledger-player-row="g-already-linked"]'), null, '引き継ぎ済み旧ゲストはプレイヤー台帳から除外');

    // ① 本人行: 自分バッジと表示名のみ（アカウントボタン・編集ボタンなし）
    const selfRow = env.root.querySelector('[data-ledger-player-row="u-self"]');
    assert.equal(selfRow.getAttribute('data-ledger-player-kind'), 'self');
    assert.equal(selfRow.querySelector('[data-ledger-player-badge="self"]').textContent, '自分');
    assert.equal(selfRow.querySelector('[data-action="go-account-display-name"]'), null, '本人行から「アカウント」ボタンを削除すること');
    assert.equal(selfRow.querySelector('button'), null, '本人行には操作ボタンを配置しないこと');
    assert.equal(selfRow.querySelector('[data-action="open-edit-player"]'), null);

    // ② フレンド行: 常時ボタンなし・行全体がタップ可能なフレンド詳細ボタン（編集・削除なし）
    const aliceRow = env.root.querySelector('[data-ledger-player-row="u-alice"]');
    assert.equal(aliceRow.getAttribute('data-ledger-player-kind'), 'friend');
    assert.equal(aliceRow.getAttribute('data-action'), 'open-friend-detail-modal');
    assert.equal(aliceRow.querySelector('[data-ledger-player-badge="friend"]').textContent, 'フレンド');
    assert.equal(aliceRow.querySelector('button'), null, 'フレンド行内に常時操作ボタンを露出しないこと');
    assert.equal(aliceRow.querySelector('[data-friend-account-name]'), null, '別名未設定時はアカウント名併記なし');

    // ③ 自己所有未引き継ぎゲスト行: ゲストバッジ + 編集ボタン
    const guestRow = env.root.querySelector('[data-ledger-player-row="g-own-unlinked"]');
    assert.equal(guestRow.getAttribute('data-ledger-player-kind'), 'guest');
    assert.equal(guestRow.querySelector('[data-ledger-player-badge="guest"]').textContent, 'ゲスト');
    assert.ok(guestRow.querySelector('[data-action="open-edit-player"]'));

    // ④ 非フレンドログイン利用者 & 他者所有ゲスト: ゲストバッジのみ（読取専用）
    const strangerRow = env.root.querySelector('[data-ledger-player-row="u-stranger"]');
    assert.equal(strangerRow.getAttribute('data-ledger-player-kind'), 'sharedMember');
    assert.equal(strangerRow.querySelector('[data-ledger-player-badge="sharedMember"]').textContent, 'ゲスト');
    assert.equal(strangerRow.querySelector('button'), null);

    const otherGuestRow = env.root.querySelector('[data-ledger-player-row="guest_u-alice_g-other-1"]');
    assert.equal(otherGuestRow.getAttribute('data-ledger-player-kind'), 'sharedMember');
    assert.equal(otherGuestRow.querySelector('[data-ledger-player-badge="sharedMember"]').textContent, 'ゲスト');
    assert.equal(otherGuestRow.querySelector('button'), null);

    // ⑤ 退会済み: ゲストバッジのみ（読取専用）
    const withdrawnRow = env.root.querySelector('[data-ledger-player-row="withdrawn_sess-5types_s5"]');
    assert.equal(withdrawnRow.getAttribute('data-ledger-player-kind'), 'withdrawn');
    assert.equal(withdrawnRow.querySelector('[data-ledger-player-badge="withdrawn"]').textContent, 'ゲスト');
    assert.equal(withdrawnRow.querySelector('button'), null);

    // 2-2. プレイヤー台帳のフレンド行タップからフレンド詳細モーダルを起動・重複名検証・409同期・保存・解除確認
    env.root.querySelector('[data-ledger-player-row="u-alice"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, 'フレンド詳細');
    assert.equal(env.modalRoot.querySelector('[data-friend-detail-display-name]').textContent, 'アリス');
    assert.equal(env.modalRoot.querySelector('[data-friend-detail-account-name]').textContent, 'アリス');
    assert.equal(env.modalRoot.querySelector('[data-friend-detail-friend-code]').textContent, 'ALIC1111');
    assert.ok(env.modalRoot.querySelector('[data-friend-alias-note]'));
    assert.ok(env.modalRoot.querySelector('[data-action="friend-detail-remove"]'));
    assert.ok(env.modalRoot.querySelector('[data-action="friend-detail-block"]'));
    assert.equal(env.modalRoot.querySelector('[data-action="clear-friend-alias"]'), null, '別名未設定時は解除ボタン非表示');

    // 端末内他プレイヤー名と重複する別名は API 送信前に拒否される (RULE-CLD-005)
    env.modalRoot.querySelector('#friend-alias-input').value = 'マイゲスト';
    env.modalRoot.querySelector('form[data-modal-form="friend-detail-alias"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(aliasApiCalls.length, 0);
    assert.match(env.modalRoot.querySelector('[data-friend-detail-error]').textContent, /既に登録されています/);

    // 1回目送信: 409 Conflict → 最新 lockVersion=3・別端末仮別名へ同期しモーダル維持＋エラー表示
    env.modalRoot.querySelector('#friend-alias-input').value = 'アリちゃん';
    env.modalRoot.querySelector('form[data-modal-form="friend-detail-alias"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(aliasApiCalls.length, 1);
    assert.match(env.modalRoot.querySelector('[data-friend-detail-error]').textContent, /他の端末で更新/);
    assert.ok(env.modalRoot.querySelector('[data-action="clear-friend-alias"]'), '409同期で別名あり状態になると解除ボタン表示');
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).players.find((p) => p.id === 'u-alice').name, '別端末仮別名');

    // 2回目送信（lockVersion=3）: 別名保存成功 → ローカル即時反映・アカウント名併記
    env.modalRoot.querySelector('#friend-alias-input').value = 'アリちゃん';
    env.modalRoot.querySelector('form[data-modal-form="friend-detail-alias"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null);
    const aliceRowAfterAlias = env.root.querySelector('[data-ledger-player-row="u-alice"]');
    assert.equal(aliceRowAfterAlias.querySelector('.flat-row-name').textContent, 'アリちゃん');
    assert.match(aliceRowAfterAlias.querySelector('[data-friend-account-name]').textContent, /アリス/);

    // アカウントタブには成立済フレンド一覧を重複表示せず、プレイヤー台帳のフレンド詳細モーダルで空欄保存・解除を完結する
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    assert.equal(env.root.querySelector('[data-friend-accepted-list]'), null);
    assert.equal(env.root.querySelector('[data-friend-accepted-row]'), null);

    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').click();
    env.root.querySelector('[data-ledger-player-row="u-alice"]').click();
    assert.ok(env.modalRoot.querySelector('[data-action="clear-friend-alias"]'));

    // 空欄保存で解除（aliasName: null）
    env.modalRoot.querySelector('#friend-alias-input').value = '   ';
    env.modalRoot.querySelector('form[data-modal-form="friend-detail-alias"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(aliasApiCalls[aliasApiCalls.length - 1].aliasName, null);
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).players.find((p) => p.id === 'u-alice').name, 'アリス');

    // 再設定してから「別名を解除」ボタンで解除（さらに本人名を「アリス」にして別名解除時の同名衝突サフィックス並存も検証）
    env.root.querySelector('[data-ledger-player-row="u-alice"]').click();
    env.modalRoot.querySelector('#friend-alias-input').value = 'アリス別名';
    env.modalRoot.querySelector('form[data-modal-form="friend-detail-alias"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();

    // 2-3. アカウント表示名更新の即時ローカル同期（同名ゲスト「マイゲスト」との衝突並存→「アリス」へ更新）
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    env.root.querySelector('#account-display-name').value = 'マイゲスト';
    env.root.querySelector('form[data-form="account-update-display-name"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    let saved = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(saved.players.find((p) => p.id === 'u-self').name, 'マイゲスト', '本人表示名が即時同期される');
    assert.equal(saved.players.find((p) => p.id === 'g-own-unlinked').name, 'マイゲスト(2)', '同名衝突ゲストは一意サフィックスで並存');

    env.root.querySelector('#account-display-name').value = 'アリス';
    env.root.querySelector('form[data-form="account-update-display-name"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    // プレイヤー台帳のフレンド詳細モーダルから「別名を解除」ボタン押下 → 本人名「アリス」と衝突するため u-alice が「アリス(2)」で並存
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').click();
    env.root.querySelector('[data-ledger-player-row="u-alice"]').click();
    env.modalRoot.querySelector('[data-action="clear-friend-alias"]').click();
    await env.app.lastCloudActionResult();
    saved = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(saved.players.find((p) => p.id === 'u-self').name, 'アリス');
    assert.equal(saved.players.find((p) => p.id === 'u-alice').name, 'アリス(2)');
    assert.equal(saved.players.find((p) => p.id === 'g-own-unlinked').name, 'マイゲスト', '衝突解消後にゲスト元名が復帰');

    // 本人名を元に戻す
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    env.root.querySelector('#account-display-name').value = '自分本人改';
    env.root.querySelector('form[data-form="account-update-display-name"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();

    // 2-4. フレンド承認・解除・ブロックおよび過去ゲスト引き継ぎ承認後のローカル台帳整合
    // フレンド承認（u-dave）→ ローカル台帳へ即時追加
    env.root.querySelector('[data-friend-incoming-row="u-dave"] [data-action="approve-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).players.some((p) => p.id === 'u-dave'));

    // 未対局フレンド解除（u-charlie）→ プレイヤー台帳のフレンド詳細モーダルから解除 → ローカル台帳から即時除去
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').click();
    env.root.querySelector('[data-ledger-player-row="u-charlie"]').click();
    env.modalRoot.querySelector('[data-action="friend-detail-remove"]').click();
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).players.some((p) => p.id === 'u-charlie'), false);

    // 共有対局参加中フレンド（u-alice）へ別名設定→ブロック → 別名クリア・共有メンバー読取専用へ即時降格
    env.root.querySelector('[data-ledger-player-row="u-alice"]').click();
    env.modalRoot.querySelector('#friend-alias-input').value = 'ブロック前別名';
    env.modalRoot.querySelector('form[data-modal-form="friend-detail-alias"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    env.root.querySelector('[data-ledger-player-row="u-alice"]').click();
    env.modalRoot.querySelector('[data-action="friend-detail-block"]').click();
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastCloudActionResult();
    saved = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(saved.players.find((p) => p.id === 'u-alice').name, 'アリス', 'ブロック後は別名クリアされ元アカウント名で残存');
    assert.equal(
      env.root.querySelector('[data-ledger-player-row="u-alice"]').getAttribute('data-ledger-player-kind'),
      'sharedMember'
    );

    // 過去ゲスト引き継ぎ承認 → bootstrap 再取得で linkedUserId !== null となった旧ゲストが除外される
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    env.root.querySelector('[data-guest-claim-incoming-row="cl-sync-1"] [data-action="approve-guest-claim"]').click();
    await env.app.lastCloudActionResult();
    saved = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(saved.players.some((p) => p.id === 'g-own-claim-target'), false, '引継承認後の旧ゲストはローカル台帳から除外');

    // 2-5. 防御ガード: ログイン中の toggle-self-player / 未引き継ぎゲスト以外への open-edit-player・edit-player・confirm-delete-player を拒否
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').click();
    const doc = env.root.ownerDocument;
    const fakeSelfToggle = doc.createElement('button');
    fakeSelfToggle.setAttribute('data-action', 'toggle-self-player');
    fakeSelfToggle.setAttribute('data-player-id', 'g-own-unlinked');
    env.root.appendChild(fakeSelfToggle);
    fakeSelfToggle.click();
    assert.equal(JSON.parse(env.storage.getItem('janbo_auto_state_v1')).selfPlayerId, 'u-self');
    assert.match(env.root.querySelector('.banner-error[role="alert"]').textContent, /切り替えできません/);

    for (const nonEditableId of ['u-self', 'u-dave', 'u-stranger', 'withdrawn_sess-5types_s5']) {
      const fakeEditBtn = doc.createElement('button');
      fakeEditBtn.setAttribute('data-action', 'open-edit-player');
      fakeEditBtn.setAttribute('data-player-id', nonEditableId);
      env.root.appendChild(fakeEditBtn);
      fakeEditBtn.click();
      assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null, `非ゲスト ${nonEditableId} の編集モーダルが開かないこと`);
      assert.throws(
        () => env.app.openConfirmDeletePlayerModal(nonEditableId),
        /未引き継ぎゲストのみ削除できます/
      );
      // 強制的に editPlayer モーダルを開いた場合の edit-player 送信もローカル単独すり抜けを拒否すること
      env.app.openModal({ type: 'editPlayer', playerId: nonEditableId, currentName: '元名' });
      assert.equal(env.modalRoot.querySelector('[data-action="confirm-delete-player"]'), null);
      env.modalRoot.querySelector('#edit-player-name-input').value = '不正改名';
      env.modalRoot.querySelector('form[data-modal-form="edit-player"]').dispatchEvent(
        new FakeEvent('submit', { bubbles: true, cancelable: true })
      );
      assert.match(env.root.querySelector('.banner-error[role="alert"]').textContent, /未引き継ぎゲストのみ編集できます/);
      assert.notEqual(
        JSON.parse(env.storage.getItem('janbo_auto_state_v1')).players.find((p) => p.id === nonEditableId).name,
        '不正改名'
      );
      env.app.closeModal({ force: true });
    }

    // 2-6. CSS・配置基準・HTML phrasing content 検証: 種別バッジが各行の先頭かつフレンド行<button>内に<div>を含まないこと
    const ledgerRows = env.root.querySelectorAll('[data-ledger-player-row]');
    assert.ok(ledgerRows.length > 0);
    for (const row of ledgerRows) {
      const firstChild = row.children[0];
      assert.ok(firstChild && firstChild.classList.contains('ledger-player-badge'));
      const secondChild = row.children[1];
      assert.ok(secondChild && secondChild.classList.contains('ledger-player-main'));
      if (row.tagName === 'BUTTON') {
        assert.equal(secondChild.tagName, 'SPAN', 'フレンド行<button>内は<div>ではなく<span>を使用する');
        assert.equal(row.querySelector('div'), null, 'フレンド行<button>内に<div>要素を含まない');
      }
    }
    const cssText = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssText, /\.ledger-player-badge\s*\{[\s\S]*?justify-content:\s*center[\s\S]*?width:\s*calc\(4em \+ 14px\)[\s\S]*?var\(--surface-subtle\)/);
    assert.match(cssText, /\.ledger-player-badge-self\s*\{[\s\S]*?var\(--fg\)/);
    assert.match(cssText, /\.ledger-player-main\s*\{[\s\S]*?min-width:\s*0/);
    assert.match(cssText, /\.ledger-friend-row-btn\s*\{[\s\S]*?min-width:\s*44px[\s\S]*?min-height:\s*44px[\s\S]*?padding:\s*10px\s+0;/);
    assert.match(cssText, /\.friend-detail-meta\s*\{[\s\S]*?border-top:\s*1px solid var\(--border\)/);
    const appSource = readFileSync(resolve(rootDir, 'src/ui/JanboApp.js'), 'utf8');
    assert.doesNotMatch(appSource, /go-account-display-name/, '廃止アクション go-account-display-name が残存しないこと');
    assert.doesNotMatch(appSource, /account-create-guest-claim/, '廃止フォーム account-create-guest-claim が残存しないこと');
  });
});

describe('UI検証: 新規対局作成時の同日・重複フレンド確認モーダル (RULE-CLD-006)', () => {
  it('PRIVATE対局の照合スキップ・通信エラー停止・session送信中ガード・重複検知と候補表示(別名優先)・戻って修正・既存を開く(ローカル未反映/未送信キュー保護)・別対局作成(送信中ガード/失敗維持/成功)・CSS基準を一貫検証する', async () => {
    const baseRule = createSampleRule('rule-dup-base', '定番ワンスリー (10-30)', 0, 1);
    let listSessionsMode = 'ok';
    let listSessionsCallCount = 0;
    let createSessionCallCount = 0;
    let createSessionFailOnce = false;
    let holdListSessions = false;
    let resolveListSessions = null;
    let holdCreateSession = false;
    let resolveCreateSession = null;

    const existingRemoteShared = createCloudSessionSnapshot({
      gameSessionId: 'sess-remote-shared-1',
      gameDate: '2026-07-01',
      memoText: 'フレンドが先に作成',
      shareScopeType: 'SHARED',
      sessionStatus: 'ACTIVE',
      lockVersion: 3,
      pointRateAmount: 50,
      chipRateAmount: 100,
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-alice', ownerUserId: null, guestPlayerId: null, displayName: 'アリス', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-alice', guestPlayerId: 'g-alice-1', displayName: '先方ゲストC', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-alice', guestPlayerId: 'g-alice-2', displayName: '先方ゲストD', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [
        {
          halfGameId: 'hg-remote-1',
          halfGameNo: 1,
          lockVersion: 1,
          entries: [
            { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 35000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 25000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
            { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
          ],
        },
      ],
    });
    const queuedLocalShared = createCloudSessionSnapshot({
      gameSessionId: 'sess-queued-shared-1',
      gameDate: '2026-07-01',
      memoText: 'サーバー側レート50',
      shareScopeType: 'SHARED',
      sessionStatus: 'ACTIVE',
      lockVersion: 2,
      pointRateAmount: 50,
      chipRateAmount: 100,
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'USER', userId: 'u-bob', ownerUserId: null, guestPlayerId: null, displayName: 'ボブ', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-1', displayName: 'ゲスト1', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-2', displayName: 'ゲスト2', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
      halfGames: [],
    });
    const queuedServerSharedV5 = createCloudSessionSnapshot({
      ...queuedLocalShared,
      lockVersion: 5,
    });
    const unrelatedOtherDate = createCloudSessionSnapshot({
      gameSessionId: 'sess-other-date',
      gameDate: '2026-06-30',
      shareScopeType: 'SHARED',
      sessionStatus: 'ACTIVE',
      participants: existingRemoteShared.participants,
    });
    const unrelatedPrivate = createCloudSessionSnapshot({
      gameSessionId: 'sess-private-same-day',
      gameDate: '2026-07-01',
      shareScopeType: 'PRIVATE',
      sessionStatus: 'ACTIVE',
      participants: [
        { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-1', displayName: 'ゲスト1', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-2', displayName: 'ゲスト2', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
        { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'g-3', displayName: 'ゲスト3', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
      ],
    });

    let serverSessionsList = [
      existingRemoteShared,
      queuedServerSharedV5,
      unrelatedOtherDate,
      unrelatedPrivate,
    ];

    const env = mountPhase2TestApp(undefined, {
      referenceDate: '2026-07-01',
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-dup', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-dup',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-dup',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF0001', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: { userId: 'u-self', friendCode: 'SELF0001', displayName: '自分', userStatus: 'ACTIVE', lockVersion: 1 },
              authProviders: [{ authProviderType: 'EMAIL_OTP', emailAddress: 'self@example.com' }],
            },
            guests: [
              { guestPlayerId: 'g-1', playerName: 'ゲスト1', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-2', playerName: 'ゲスト2', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              { guestPlayerId: 'g-3', playerName: 'ゲスト3', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
            rules: [baseRule],
            // existingRemoteShared はローカル未反映（フレンドが別端末で直前に作成した想定）
            sessions: [queuedLocalShared],
            friends: [
              {
                requesterUserId: 'u-self',
                addresseeUserId: 'u-alice',
                friendStatus: 'ACCEPTED',
                blockedByUserId: null,
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: '2026-06-01T01:00:00.000Z',
                counterpartAliasName: 'アリちゃん',
                lockVersion: 2,
                counterpartUser: { userId: 'u-alice', friendCode: 'ALIC1111', displayName: 'アリス', userStatus: 'ACTIVE' },
              },
              {
                requesterUserId: 'u-self',
                addresseeUserId: 'u-bob',
                friendStatus: 'ACCEPTED',
                blockedByUserId: null,
                requestedDatetime: '2026-06-01T00:00:00.000Z',
                respondedDatetime: '2026-06-01T01:00:00.000Z',
                counterpartAliasName: null,
                lockVersion: 2,
                counterpartUser: { userId: 'u-bob', friendCode: 'BOB22222', displayName: 'ボブ', userStatus: 'ACTIVE' },
              },
            ],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/sessions' && method === 'GET') {
          listSessionsCallCount += 1;
          const respond = () => {
            if (listSessionsMode === 'error') {
              return createJsonResponse(503, {
                error: { code: 'SERVICE_UNAVAILABLE', message: '一時的に一覧を取得できません。' },
              });
            }
            return createJsonResponse(200, { sessions: serverSessionsList });
          };
          if (holdListSessions) {
            holdListSessions = false;
            return await new Promise((resolve) => {
              resolveListSessions = () => resolve(respond());
            });
          }
          return respond();
        }
        if (url === '/api/v1/sessions' && method === 'POST') {
          createSessionCallCount += 1;
          const respond = () => {
            if (createSessionFailOnce) {
              createSessionFailOnce = false;
              return createJsonResponse(500, {
                error: { code: 'INTERNAL_ERROR', message: '対局作成に失敗しました。' },
              });
            }
            const hasFriend = body.participants.some(
              (p) => p.participantType === 'USER' && p.userId !== 'u-self'
            );
            const created = createCloudSessionSnapshot({
              gameSessionId: body.gameSessionId,
              gameDate: body.gameDate,
              memoText: body.memoText,
              pointRateAmount: body.pointRateAmount,
              chipRateAmount: body.chipRateAmount,
              shareScopeType: hasFriend ? 'SHARED' : 'PRIVATE',
              lockVersion: 1,
              participants: body.participants.map((p, idx) => ({
                slotNo: idx + 1,
                participantType: p.participantType,
                userId: p.participantType === 'USER' ? p.userId : null,
                ownerUserId: p.participantType === 'GUEST' ? p.ownerUserId : null,
                guestPlayerId: p.participantType === 'GUEST' ? p.guestPlayerId : null,
                displayName:
                  p.userId === 'u-self'
                    ? '自分'
                    : p.userId === 'u-alice'
                      ? 'アリス'
                      : p.userId === 'u-bob'
                        ? 'ボブ'
                        : p.guestPlayerId,
                chipDeltaCount: 0,
                tableFeePaidAmount: 0,
                manualTableFeeAmount: 0,
              })),
            });
            return createJsonResponse(201, { mutationId: body.mutationId, session: created });
          };
          if (holdCreateSession) {
            holdCreateSession = false;
            return await new Promise((resolve) => {
              resolveCreateSession = () => resolve(respond());
            });
          }
          return respond();
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    env.modalRoot.querySelector('[data-action="close-modal"]').click();
    await loginViaEmailOtp(env);
    env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00500"]').click();

    const selectSessionPlayers = (targetIds) => {
      env.modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
      // 選択済みチップで対象外を解除
      for (const chip of env.modalRoot.querySelectorAll('[data-session-selected-list] [data-action="toggle-modal-player"]')) {
        const pid = chip.getAttribute('data-player-id');
        if (!targetIds.includes(pid)) chip.click();
      }
      // 未選択の対象メンバーを選択
      for (const pid of targetIds) {
        const alreadySelected = env.modalRoot.querySelector(
          `[data-session-selected-list] [data-action="toggle-modal-player"][data-player-id="${pid}"]`
        );
        if (!alreadySelected) {
          env.modalRoot
            .querySelector(`[data-session-candidate-area] [data-action="toggle-modal-player"][data-player-id="${pid}"]`)
            .click();
        }
      }
      env.modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    };

    // 1. 自分＋ゲスト3人のみ（PRIVATE）は listSessions() を呼ばずそのまま新規作成される
    env.root.querySelector('[data-action="open-new-session"]').click();
    selectSessionPlayers(['u-self', 'g-1', 'g-2', 'g-3']);
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(listSessionsCallCount, 0, 'PRIVATE対局作成時は GET /api/v1/sessions を呼ばないこと');
    assert.equal(createSessionCallCount, 1);

    // 2. フレンド（u-alice）入り作成で GET /api/v1/sessions 通信エラー時は POST を呼ばずエラー停止
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-new-session"]').click();
    selectSessionPlayers(['u-self', 'u-alice', 'g-1', 'g-2']);
    env.modalRoot.querySelector('#session-memo-input').value = '入力保持メモ';
    listSessionsMode = 'error';
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(listSessionsCallCount, 1);
    assert.equal(createSessionCallCount, 1, '照合失敗時は POST /api/v1/sessions を実行しないこと');
    assert.match(env.root.querySelector('.banner-error[role="alert"]').textContent, /一時的に一覧を取得できません/);
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '新規対局');

    // 3. フレンド入り作成の通信中ガード（sessionモーダル: disabled/aria-busy・連打抑止・バックドロップ/Escape非閉鎖）→ 重複検知モーダル表示
    listSessionsMode = 'ok';
    holdListSessions = true;
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const busyCreateSubmit = env.modalRoot.querySelector('button[type="submit"]');
    const busyCreateCancel = env.modalRoot.querySelector('.modal-footer [data-action="close-modal"]');
    const busyCreateHeaderClose = env.modalRoot.querySelector('.modal-header [data-action="close-modal"]');
    const busyRawBtn = env.modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]');
    const busyPointBtn = env.modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]');
    const busyDateInput = env.modalRoot.querySelector('#session-date-input');
    const busyMemoInput = env.modalRoot.querySelector('#session-memo-input');
    const busyRuleAdjustBtn = env.modalRoot.querySelector('[data-action="open-session-rule-adjust"]');
    const busyMemberPickerBtn = env.modalRoot.querySelector('[data-action="open-session-member-picker"]');
    const busyMemberChip = env.modalRoot.querySelector('[data-session-selected-list] [data-action="toggle-modal-player"][data-player-id="u-alice"]');
    assert.equal(busyCreateSubmit.disabled, true);
    assert.equal(busyCreateSubmit.getAttribute('aria-busy'), 'true');
    assert.equal(busyCreateCancel.disabled, true);
    assert.equal(busyCreateHeaderClose.disabled, true);
    assert.equal(busyRawBtn.disabled, true);
    assert.equal(busyRawBtn.getAttribute('aria-busy'), 'true');
    assert.equal(busyPointBtn.disabled, true);
    assert.equal(busyPointBtn.getAttribute('aria-busy'), 'true');
    assert.equal(busyDateInput.disabled, true);
    assert.equal(busyMemoInput.disabled, true);
    assert.equal(busyRuleAdjustBtn.disabled, true);
    assert.equal(busyMemberPickerBtn.disabled, true);
    assert.equal(busyMemberChip.disabled, true);
    // 通信中に直接イベント送出しても入力方式切替・ルール調整・メンバー選択・メンバー解除は一切実行されない
    busyPointBtn.dispatchEvent(new FakeEvent('click', { bubbles: true }));
    busyRuleAdjustBtn.dispatchEvent(new FakeEvent('click', { bubbles: true }));
    busyMemberPickerBtn.dispatchEvent(new FakeEvent('click', { bubbles: true }));
    busyMemberChip.dispatchEvent(new FakeEvent('click', { bubbles: true }));
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '新規対局');
    assert.equal(env.modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（4人）');
    // 連打しても照合APIは1回のみで、disabled 入力値によるモーダル値破壊も起きない
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(listSessionsCallCount, 2);
    // 通信中はバックドロップ・Escape・閉じるボタンで閉じない
    env.modalRoot.querySelector('[data-action="modal-backdrop"]').click();
    busyCreateCancel.click();
    env.doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '新規対局');

    resolveListSessions();
    await env.app.lastCloudActionResult();
    assert.equal(createSessionCallCount, 1, '重複検知時は POST /api/v1/sessions を実行しないこと');
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '同じ日の共有対局があります');
    // 重複照合（listSessions({ syncMetadata: false })）で既存 #sessionsMeta が上書き・追加されていないことを検証
    assert.equal(
      env.app.cloudClient().sessionMeta('sess-queued-shared-1').lockVersion,
      2,
      '重複照合で既存セッションの lockVersion(2) がサーバー値(5)へ上書きされないこと'
    );
    assert.equal(
      env.app.cloudClient().sessionMeta('sess-remote-shared-1'),
      null,
      '重複照合のみで未反映セッションが sessionMeta へ追加されないこと'
    );

    // 重複候補は u-alice が参加する同日 ACTIVE SHARED の1件のみ（別日/DELETED/PRIVATE/u-bobのみは除外）
    const dupItems = env.modalRoot.querySelectorAll('[data-duplicate-session-item]');
    assert.equal(dupItems.length, 1);
    const dupItem = env.modalRoot.querySelector('[data-duplicate-session-item="sess-remote-shared-1"]');
    assert.ok(dupItem);
    assert.equal(dupItem.querySelector('.duplicate-session-date').textContent, '2026-07-01');
    assert.equal(dupItem.querySelector('[data-duplicate-session-halfgames]').textContent, '1半荘');
    // フレンド別名「アリちゃん」優先表示を確認
    assert.match(dupItem.querySelector('[data-duplicate-session-members]').textContent, /アリちゃん/);

    // 4. 「戻って修正」で入力値（メモ・日付・メンバー・入力方式）を保持したまま親の新規対局モーダルへ復帰
    env.modalRoot.querySelector('.modal-footer [data-action="close-modal"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '新規対局');
    assert.equal(env.modalRoot.querySelector('#session-memo-input').value, '入力保持メモ');
    assert.equal(env.modalRoot.querySelector('#session-date-input').value, '2026-07-01');
    assert.equal(
      env.modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(env.modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（4人）');

    // 5. 再度重複検知 → 「この対局を開く」でローカル未反映だった共有対局をローカルストアと sessionMeta 双方へ取り込み 00100 を開く
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(
      JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.some((s) => s.id === 'sess-remote-shared-1'),
      false,
      '開く前はローカル未反映であること'
    );
    assert.equal(env.app.cloudClient().sessionMeta('sess-remote-shared-1'), null);
    env.modalRoot.querySelector('[data-action="open-duplicate-shared-session"][data-session-id="sess-remote-shared-1"]').click();
    assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(
      JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.some((s) => s.id === 'sess-remote-shared-1'),
      true,
      '「この対局を開く」でローカルへ反映されること'
    );
    assert.equal(
      env.app.cloudClient().sessionMeta('sess-remote-shared-1').lockVersion,
      3,
      '未送信キュー0件の対象対局を開くと sessionMeta も最新反映されること'
    );
    assert.equal(
      env.app.cloudClient().sessionMeta('sess-queued-shared-1').lockVersion,
      2,
      '他セッションの sessionMeta は上書きされないこと'
    );
    assert.ok(env.root.querySelector('[data-unit-price-box="rate"]'), '00100 対局スコア帳画面へ遷移すること');

    // 6. 未送信キュー保持中セッション（sess-queued-shared-1: ローカル lockVersion=2・レート90、サーバー lockVersion=5・レート50）では既存ローカル状態も sessionMeta も上書きせず保持して開く
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-queued-shared-1"]').click();
    env.navigator.onLine = false;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="9"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().countForSession('sess-queued-shared-1'), 1);
    env.navigator.onLine = true;

    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-new-session"]').click();
    selectSessionPlayers(['u-self', 'u-bob', 'g-1', 'g-2']);
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.ok(env.modalRoot.querySelector('[data-duplicate-session-item="sess-queued-shared-1"]'));
    assert.equal(
      env.app.cloudClient().sessionMeta('sess-queued-shared-1').lockVersion,
      2,
      '未送信キュー保持中セッションの重複照合後も lockVersion=2 が維持されること'
    );
    env.modalRoot.querySelector('[data-action="open-duplicate-shared-session"][data-session-id="sess-queued-shared-1"]').click();
    assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null);
    const preservedSession = JSON.parse(env.storage.getItem('janbo_auto_state_v1')).sessions.find(
      (s) => s.id === 'sess-queued-shared-1'
    );
    assert.equal(preservedSession.rate, 90, '未送信キュー保持中セッションはサーバー候補のレート50で上書きしないこと');
    assert.equal(
      env.app.cloudClient().sessionMeta('sess-queued-shared-1').lockVersion,
      2,
      '未送信キュー保持中セッションを「この対局を開く」で開いた後も sessionMeta.lockVersion=2 が維持されること'
    );

    // 7. 「別対局として新規作成」: 1回目500エラー時はモーダル維持＋エラー表示、2回目送信中ガード（disabled/aria-busy・連打抑止・バックドロップ/Escape非閉鎖）→ 成功で作成完了
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-new-session"]').click();
    selectSessionPlayers(['u-self', 'u-alice', 'g-1', 'g-2']);
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    const listCountBeforeAnyway = listSessionsCallCount;

    createSessionFailOnce = true;
    env.modalRoot.querySelector('[data-action="create-duplicate-shared-session-anyway"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(listSessionsCallCount, listCountBeforeAnyway, 'skipDuplicateCheck時は GET /api/v1/sessions を再呼出しないこと');
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '同じ日の共有対局があります');
    assert.match(env.modalRoot.querySelector('[data-duplicate-session-error]').textContent, /対局作成に失敗しました/);

    holdCreateSession = true;
    const createCountBeforeBusy = createSessionCallCount;
    env.modalRoot.querySelector('[data-action="create-duplicate-shared-session-anyway"]').click();
    const busyAnywayBtn = env.modalRoot.querySelector('[data-action="create-duplicate-shared-session-anyway"]');
    const busyOpenDupBtn = env.modalRoot.querySelector('[data-action="open-duplicate-shared-session"]');
    const busyDupBackBtn = env.modalRoot.querySelector('.modal-footer [data-action="close-modal"]');
    assert.equal(busyAnywayBtn.disabled, true);
    assert.equal(busyAnywayBtn.getAttribute('aria-busy'), 'true');
    assert.equal(busyOpenDupBtn.disabled, true);
    assert.equal(busyDupBackBtn.disabled, true);
    // 連打しても1回のみ、バックドロップ・Escape・戻るでも閉じない
    busyAnywayBtn.click();
    busyAnywayBtn.click();
    assert.equal(createSessionCallCount, createCountBeforeBusy + 1);
    env.modalRoot.querySelector('[data-action="modal-backdrop"]').click();
    busyDupBackBtn.click();
    env.doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '同じ日の共有対局があります');

    resolveCreateSession();
    await env.app.lastCloudActionResult();
    assert.equal(env.modalRoot.querySelector('[role="dialog"]'), null, '別対局作成完了時は全モーダルを閉じること');
    assert.ok(env.root.querySelector('[data-unit-price-box="rate"]'));

    // 8. CSS 定量基準確認
    const cssText = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssText, /\.duplicate-session-open-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/s);
    assert.match(cssText, /\.duplicate-session-item\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/s);
  });
});
