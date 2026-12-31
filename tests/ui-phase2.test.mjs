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
    openInvites: [],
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

    // 4. 受信承認待ち申請の承認（アリス）→ フレンド一覧へ移動・承認待ちバッジが 2 → 1 へ即減算
    env.root.querySelector('[data-friend-incoming-row="u-alice"] [data-action="approve-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(env.root.querySelector('[data-friend-accepted-row="u-alice"]'));
    assert.equal(env.app.cloudClient().pendingApprovalCount(), 1);

    // 5. 受信承認待ち申請の拒否（ボブ）→ 承認待ちバッジ 0 → 第1階層ヘッダーで非表示
    env.root.querySelector('[data-friend-incoming-row="u-bob"] [data-action="reject-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.app.cloudClient().pendingApprovalCount(), 0);
    env.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(env.root.querySelector('[data-pending-approval-badge]'), null);

    // 6. フレンド一覧からブロック（確認モーダル承認）→ ブロック中一覧へ表示 → ブロック解除
    env.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    env.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    env.root.querySelector('[data-friend-accepted-row="u-alice"] [data-action="block-friend-user"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, 'ユーザーをブロック');
    env.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(env.root.querySelector('[data-friend-blocked-row="u-alice"]'));

    env.root.querySelector('[data-friend-blocked-row="u-alice"] [data-action="unblock-friend-user"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.root.querySelector('[data-friend-blocked-row="u-alice"]'), null);
  });

  it('過去ゲスト一括引き継ぎ（申請作成・取消・承認409重複参加明示停止・承認成功＋bootstrap反映・拒否）とログイン時台帳CRUD同期を検証する', async () => {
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
          return createJsonResponse(201, {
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

    // 1. 未引き継ぎゲスト × フレンドの申請作成 → 送信中申請の取消
    env.root.querySelector('form[data-form="account-create-guest-claim"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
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

    // 1. 00500 から共有対局を開く → 00100 に共有状態バー（同期済み・再同期・ゲスト枠招待）が表示される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-shared-1"]').click();
    const syncBar = env.root.querySelector('[data-cloud-sync-bar]');
    assert.ok(syncBar);
    assert.equal(syncBar.getAttribute('data-share-scope'), 'SHARED');
    assert.equal(syncBar.querySelector('[data-sync-status]').getAttribute('data-sync-status'), 'synced');
    assert.ok(syncBar.querySelector('[data-action="open-session-invite-modal"]'));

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

    // 3. online イベント発火で FIFO 自動同期完了 → 同期済みへ戻る
    env.navigator.onLine = true;
    env.win.dispatchEvent(new FakeEvent('online'));
    await env.app.lastSyncFlushResult();
    assert.equal(env.app.pendingMutationQueue().count(), 0);
    assert.equal(env.root.querySelector('[data-sync-status]').getAttribute('data-sync-status'), 'synced');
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

    // 00200 集計画面でも共有状態バーが表示され、場代立替・割勘・移動完了が同期される
    env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.ok(env.root.querySelector('[data-cloud-sync-bar]'));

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

    // 8. 新規クラウド対局作成（POST /api/v1/sessions）＋手動再同期ボタン＋オフライン残キュー積載後にログアウトで queue.clear()
    env.root.querySelector('[data-action="open-new-session"]').click();
    env.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.ok(env.root.querySelector('[data-cloud-sync-bar]'));

    // オフラインにして未送信1件積載 → オンライン復帰後に手動「再同期」ボタンで flush 完了
    env.navigator.onLine = false;
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="8"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(env.app.pendingMutationQueue().count(), 1);
    env.navigator.onLine = true;
    env.root.querySelector('[data-action="manual-resync-session"]').click();
    await env.app.lastSyncFlushResult();
    assert.equal(env.app.pendingMutationQueue().count(), 0);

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

describe('UI検証 Phase 2: 対局招待発行・QR・取消・受取（/invite/<token>未ログイン保持→ログイン後受取・?invite=・アプリ内入力・後続導線）および単一HTMLビルド検証 (SCN-MJA-019 / RULE-CLD-011)', () => {
  it('PRIVATE対局のゲスト枠招待URL/QR発行・コピー・取消および未ログイン/invite/<token>保持→ログイン後自動プレビュー→受取確定→ワンタップフレンド申請＆過去一括引き継ぎ案内を検証する', async () => {
    const privateSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-priv-1',
      shareScopeType: 'PRIVATE',
      lockVersion: 1,
    });
    const claimedSharedSession = createCloudSessionSnapshot({
      gameSessionId: 'sess-inv-target',
      gameDate: '2026-07-02',
      shareScopeType: 'SHARED',
      createdUserId: 'u-issuer',
      lockVersion: 2,
      participants: [
        {
          slotNo: 1,
          participantType: 'USER',
          userId: 'u-issuer',
          ownerUserId: null,
          guestPlayerId: null,
          displayName: '招待発行者',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
        {
          slotNo: 2,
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
          slotNo: 3,
          participantType: 'GUEST',
          userId: null,
          ownerUserId: 'u-issuer',
          guestPlayerId: 'g-3',
          displayName: 'ゲスト3',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
        {
          slotNo: 4,
          participantType: 'GUEST',
          userId: null,
          ownerUserId: 'u-issuer',
          guestPlayerId: 'g-4',
          displayName: 'ゲスト4',
          chipDeltaCount: 0,
          tableFeePaidAmount: 0,
          manualTableFeeAmount: 0,
        },
      ],
    });

    let friendReqSentToIssuer = false;
    const env = mountPhase2TestApp(undefined, {
      location: { protocol: 'https:', pathname: '/invite/tok-boot-123', search: '' },
      fetch: async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body ? JSON.parse(init.body) : null;

        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-inv', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-inv',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-inv',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-self', friendCode: 'SELF7777', displayName: '自分', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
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
            sessions: [privateSession],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/invites/tok-boot-123/claim' && method === 'GET') {
          return createJsonResponse(200, {
            invite: {
              gameSessionId: 'sess-inv-target',
              gameDate: '2026-07-02',
              slotNo: 2,
              guestDisplayName: 'ゲスト太郎',
              guestOwnerUserId: 'u-issuer',
              guestPlayerId: 'g-issuer-taro',
              issuedUser: { userId: 'u-issuer', friendCode: 'ISSU5555', displayName: '招待発行者' },
              inviteStatus: 'OPEN',
              expiresDatetime: '2026-07-03T12:00:00.000Z',
              lockVersion: 1,
              alreadyParticipating: false,
              friendStatus: 'NONE',
              unclaimedPastSessionCount: 3,
            },
          });
        }
        if (url === '/api/v1/invites/tok-boot-123/claim' && method === 'POST') {
          return createJsonResponse(200, {
            mutationId: body.mutationId,
            claimedSlotNo: 2,
            inviteStatus: 'CLAIMED',
            claimedDatetime: '2026-07-02T12:00:00.000Z',
            session: claimedSharedSession,
            issuedUser: { userId: 'u-issuer', friendCode: 'ISSU5555', displayName: '招待発行者' },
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
              counterpartUser: { userId: 'u-issuer', friendCode: 'ISSU5555', displayName: '招待発行者', userStatus: 'ACTIVE' },
            },
          });
        }
        if (url === '/api/v1/sessions/sess-priv-1/invites' && method === 'POST') {
          assert.equal(body.slotNo, 2);
          return createJsonResponse(201, {
            invite: {
              gameSessionId: 'sess-priv-1',
              slotNo: 2,
              issuedUserId: 'u-self',
              inviteStatus: 'OPEN',
              expiresDatetime: '2026-07-03T15:00:00.000Z',
              lockVersion: 1,
              inviteToken: 'tok-issued-xyz',
              inviteUrl: 'https://janbo.example.com/invite/tok-issued-xyz',
              guestDisplayName: '太郎',
            },
          });
        }
        if (url === '/api/v1/sessions/sess-priv-1/invites/2' && method === 'DELETE') {
          return createJsonResponse(200, {
            revoked: true,
            gameSessionId: 'sess-priv-1',
            slotNo: 2,
            inviteStatus: 'REVOKED',
            lockVersion: 2,
          });
        }
        throw new Error(`未想定API: ${method} ${url}`);
      },
    });

    // 1. 未ログインで /invite/tok-boot-123 を開くとログイン案内モーダルが表示される
    assert.ok(env.modalRoot.querySelector('[data-invite-login-required]'));
    env.modalRoot.querySelector('[data-action="go-account-login-for-invite"]').click();

    // 2. アカウントタブでログイン完了すると保持トークンで自動的に招待プレビューモーダルが開く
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

    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '対局招待の確認');
    assert.match(env.modalRoot.querySelector('[data-invite-preview-details]').textContent, /ゲスト太郎/);

    // 3. 受取確定 → ローカル反映 → ワンタップフレンド申請＆過去一括引き継ぎ案内（3件）表示
    env.modalRoot.querySelector('[data-action="execute-claim-session-invite"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(env.modalRoot.querySelector('[data-invite-claimed-panel]'));
    assert.ok(env.modalRoot.querySelector('[data-invite-friend-followup]'));
    assert.match(env.modalRoot.querySelector('[data-invite-past-sessions-guide]').textContent, /3件/);
    const localAfterClaim = JSON.parse(env.storage.getItem('janbo_auto_state_v1'));
    assert.ok(localAfterClaim.sessions.some((s) => s.id === 'sess-inv-target'));

    // ワンタップフレンド申請実行
    env.modalRoot.querySelector('[data-action="invite-send-friend-request"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(friendReqSentToIssuer, true);
    assert.ok(env.modalRoot.querySelector('[data-invite-friend-sent]'));

    // 受け取った対局を開く
    env.modalRoot.querySelector('[data-action="open-claimed-session"]').click();
    assert.equal(env.root.querySelector('.session-header-title').textContent, '2026-07-02');

    // 4. PRIVATE 対局のゲスト枠招待発行・QRコード表示・URLコピー・取消
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-priv-1"]').click();
    env.root.querySelector('[data-action="open-session-invite-modal"]').click();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, 'ゲスト枠の対局招待');

    env.modalRoot.querySelector('[data-invite-slot-row="2"] [data-action="issue-session-invite"]').click();
    await env.app.lastCloudActionResult();
    assert.ok(env.modalRoot.querySelector('[data-invite-qr="2"] svg'));
    assert.equal(
      env.modalRoot.querySelector('[data-invite-url="2"]').textContent,
      'https://janbo.example.com/invite/tok-issued-xyz'
    );
    assert.ok(env.modalRoot.querySelector('[data-invite-expires="2026-07-03T15:00:00.000Z"]'));

    env.modalRoot.querySelector('[data-action="copy-session-invite-url"]').click();
    assert.equal(env.copiedTexts[env.copiedTexts.length - 1], 'https://janbo.example.com/invite/tok-issued-xyz');

    env.modalRoot.querySelector('[data-action="revoke-session-invite"]').click();
    await env.app.lastCloudActionResult();
    assert.equal(env.modalRoot.querySelector('[data-invite-qr="2"]'), null);
    env.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 5. アプリ内入力導線（00500「招待を受取」および 00400 招待URL入力フォーム）からもプレビュー可能
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-invite-input-modal"]').click();
    env.modalRoot.querySelector('#modal-invite-token-input').value = 'https://janbo.example.com/invite/tok-boot-123';
    env.modalRoot.querySelector('form[data-modal-form="invite-token-preview"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await env.app.lastCloudActionResult();
    assert.equal(env.modalRoot.querySelector('#janbo-modal-title').textContent, '対局招待の確認');
    env.modalRoot.querySelector('[data-action="close-modal"]').click();
  });

  it('クエリ?invite=<token>およびアプリ内入力導線からの招待プレビュー・単一HTMLビルド（cloudQueueStorage配線・file:互換・CSS定量基準）を検証する', async () => {
    const queryEnv = mountPhase2TestApp(undefined, {
      location: { protocol: 'https:', pathname: '/', search: '?invite=tok-query-456' },
      fetch: async () => createJsonResponse(200, {}),
    });
    assert.ok(queryEnv.modalRoot.querySelector('[data-invite-login-required]'));
    queryEnv.modalRoot.querySelector('[data-action="dismiss-pending-invite"]').click();
    assert.equal(queryEnv.modalRoot.querySelector('[role="dialog"]'), null);

    // file: 環境ではオフライン専用・招待モーダル非起動・外部通信なし
    let fileFetchCalled = false;
    const fileEnv = mountPhase2TestApp(undefined, {
      location: { protocol: 'file:', pathname: '/invite/ignored-on-file', search: '' },
      fetch: async () => {
        fileFetchCalled = true;
        return createJsonResponse(200, {});
      },
    });
    assert.equal(fileEnv.modalRoot.querySelector('[data-invite-login-required]'), null);
    assert.equal(fileFetchCalled, false);

    // 単一HTMLビルド検証: QrCodeSvg / PendingMutationQueue / cloudQueueStorage 配線が含まれ外部 script src なし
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

    // CSS 定量基準確認（44x44px タップ領域・8px 間隔・360px 収容・QR 白背景コントラスト）
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /\.cloud-sync-bar\s*\{[^}]*gap:\s*8px;[^}]*max-width:\s*100%;/s);
    assert.match(cssSource, /\.sync-bar-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/s);
    assert.match(cssSource, /\.qr-code-frame\s*\{[^}]*background:\s*#ffffff;/s);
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
            openInvites: [],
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

    // ⑥ 00500 → 新規対局（point 入力モード）→ sessionMemberPicker「フレンドから追加」→ createSession
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-new-session"]').click();
    env.modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').click();
    env.modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    const friendPill = env.modalRoot.querySelector('[data-action="select-cloud-friend-participant"][data-user-id="u-fr-unadded"]');
    assert.ok(friendPill, 'sessionMemberPicker にフレンドから追加候補が表示されること');
    friendPill.click();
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
      { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-a' },
      { participantType: 'GUEST', ownerUserId: 'u-self', guestPlayerId: 'g-b' },
      { participantType: 'USER', userId: 'u-fr-unadded' },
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
        if (url === '/api/v1/sessions/sess-err-1/invites' && method === 'POST') {
          return createJsonResponse(201, {
            invite: {
              gameSessionId: 'sess-err-1',
              slotNo: 2,
              issuedUserId: 'u-self',
              inviteStatus: 'OPEN',
              expiresDatetime: '2026-07-03T15:00:00.000Z',
              lockVersion: 1,
              inviteToken: 'tok-xss',
              inviteUrl: `https://example.com/invite/tok?x=${xssPayload}`,
              guestDisplayName: '太郎',
            },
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

    // ③ 招待 URL の XSS エスケープ検証
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    env.root.querySelector('[data-action="open-session"][data-session-id="sess-err-1"]').click();
    env.root.querySelector('[data-action="open-session-invite-modal"]').click();
    env.modalRoot.querySelector('[data-invite-slot-row="2"] [data-action="issue-session-invite"]').click();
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
    env.root.querySelector('[data-action="manual-resync-session"]').click();
    assert.equal(
      env.root.querySelector('[data-sync-status]').getAttribute('data-sync-status'),
      'syncing',
      '送信開始直後に syncing 状態が描画されること'
    );
    const syncingBtn = env.root.querySelector('[data-action="manual-resync-session"]');
    assert.equal(syncingBtn.disabled, true);
    assert.equal(syncingBtn.getAttribute('aria-busy'), 'true');
    syncingBtn.click();
    assert.equal(mutateCallCount, 1, '同期中の連打で二重送信されないこと');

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
