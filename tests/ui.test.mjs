import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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
 * ブラウザの `localStorage` と同一インタフェースをメモリ上で再現する。
 */
class MemoryStorage {
  #map = new Map();

  /**
   * 指定キーの保存文字列を取得する。
   * @param {string} key 保存キー
   * @returns {string|null} 保存文字列または `null`
   */
  getItem(key) {
    return this.#map.has(key) ? this.#map.get(key) : null;
  }

  /**
   * 指定キーへ文字列を保存する。
   * @param {string} key 保存キー
   * @param {string} value 保存文字列
   */
  setItem(key, value) {
    this.#map.set(key, String(value));
  }

  /**
   * 指定キーの保存データを削除する。
   * @param {string} key 保存キー
   */
  removeItem(key) {
    this.#map.delete(key);
  }
}

/**
 * HTMLエスケープ文字列を元の文字列へ復元する。
 * 属性値およびテキストノードのパース結果正規化に用いる。
 * @param {string} text エスケープ済み文字列
 * @returns {string} 復元後文字列
 */
function decodeHtmlEntities(text) {
  return String(text)
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

/**
 * `data-*` 属性名を `dataset` のキャメルケースキーへ変換する。
 * DOM要素の属性と `dataset` オブジェクトの同期に用いる。
 * @param {string} attrName `data-` 始まりの属性名
 * @returns {string} キャメルケース名
 */
function dataAttrToCamel(attrName) {
  return attrName
    .slice(5)
    .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

/**
 * CSSセレクタ内のバックスラッシュエスケープを解除する。
 * `CSS.escape` でエスケープされたIDや属性値セレクタの照合に用いる。
 * @param {string} raw エスケープ付き文字列
 * @returns {string} エスケープ解除後文字列
 */
function unescapeCssValue(raw) {
  return raw.replace(/\\(.)/g, '$1');
}

/**
 * 単一要素セレクタ（タグ名・ID・クラス・属性条件の組み合わせ）に要素が一致するかを判定する。
 * `matches`・`closest`・`querySelectorAll` の照合基盤として用いる。
 * @param {FakeElement} element 判定対象要素
 * @param {string} compoundSelector 空白を含まない複合セレクタ
 * @returns {boolean} 一致すれば `true`
 */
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

/**
 * 空白区切りの子孫セレクタおよびカンマ区切りセレクタに要素が一致するかを判定する。
 * 祖先方向へ遡りながら各複合セレクタの成立を検証する。
 * @param {FakeElement} element 判定対象要素
 * @param {string} selector CSSセレクタ文字列
 * @returns {boolean} 一致すれば `true`
 */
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

/**
 * Node.js単体テスト環境で `JanboApp` を実動作させる軽量DOMイベントクラスである。
 * バブリング伝播、`preventDefault`、およびキー入力プロパティを再現する。
 */
class FakeEvent {
  /**
   * イベント種別と初期化オプションからイベントオブジェクトを生成する。
   * @param {string} type イベント種別
   * @param {object} [init] イベント初期化プロパティ
   */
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
    if (init.isTrusted !== undefined) {
      this.isTrusted = Boolean(init.isTrusted);
    }
    if (init.timeStamp !== undefined) {
      this.timeStamp = init.timeStamp;
    }
  }

  /**
   * 既定動作のキャンセルを記録する。
   */
  preventDefault() {
    if (this.cancelable) {
      this.defaultPrevented = true;
    }
  }

  /**
   * 親要素へのイベント伝播を停止する。
   */
  stopPropagation() {
    this.propagationStopped = true;
  }
}

/**
 * 要素のクラス属性を操作する `DOMTokenList` 互換クラスである。
 * `className` 文字列と双方向に同期する。
 */
class FakeClassList {
  #owner;

  /**
   * 所有要素を受け取りクラスリスト操作オブジェクトを生成する。
   * @param {FakeElement} owner 所有DOM要素
   */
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

/**
 * Node.js上で `JanboApp` のHTML描画・セレクタ検索・フォーカス・イベント委譲を実行する軽量DOM要素クラスである。
 * 外部パッケージ非依存でUIイベント駆動テストを実行するために用いる。
 */
class FakeElement {
  /**
   * タグ名と所属ドキュメントを指定して要素を生成する。
   * @param {string} tagName タグ名
   * @param {FakeDocument} ownerDocument 所属ドキュメント
   */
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
    this.selectCallCount = 0;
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
    this.selectCallCount += 1;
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
      .map((node) => (typeof node === 'string' ? node : `<${node.tagName.toLowerCase()}>${node.innerHTML}</${node.tagName.toLowerCase()}>`))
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

/**
 * HTMLテンプレート文字列をパースして親要素の子ノードツリーを構築する。
 * `JanboApp` が出力する全HTMLタグ・属性・自己終了要素・テキストノードに対応する。
 * @param {FakeElement} rootElement 構築先の親要素
 * @param {string} html HTML文字列
 */
function parseHtmlInto(rootElement, html) {
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
  const stack = [rootElement];
  const tokenRegex = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[^\s"'=<>`/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/g;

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

/**
 * テスト用の軽量 `Document` スタブクラスである。
 * `body`、`documentElement`、`activeElement`、およびグローバルキーボードリスナを管理する。
 */
class FakeDocument {
  constructor() {
    this.listeners = new Map();
    this.documentElement = new FakeElement('html', this);
    this.body = new FakeElement('body', this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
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
}

/**
 * `JanboApp` をマウントした独立テストハーネス環境を構築して返す。
 * グローバル `window`・`document`・`CSS.escape`・`FormData` を差し替え、初期ストア状態の投入に対応する。
 * @param {(store: JanboStore) => void} [seedFn] マウント前の初期データ投入コールバック
 * @param {{ referenceDate?: Date|string|(() => Date|string) }} [appOptions] JanboApp追加オプション
 * @returns {{
 *   app: JanboApp,
 *   storage: MemoryStorage,
 *   doc: FakeDocument,
 *   root: FakeElement,
 *   modalRoot: FakeElement,
 *   toastRoot: FakeElement,
 *   pressPhysicalKey: (inputEl: FakeElement, key: string) => FakeEvent
 * }} UIテストハーネス一式
 */
function mountTestApp(seedFn, appOptions = {}) {
  const storage = new MemoryStorage();
  if (typeof seedFn === 'function') {
    const seedStore = new JanboStore({ storage });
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
  globalThis.window = {
    scrollY: 0,
    scrollTo(x, y) {
      this.scrollY = y;
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  globalThis.CSS = {
    escape(value) {
      return String(value).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
    },
  };
  globalThis.FormData = class FakeFormData {
    #entries = new Map();
    constructor(formEl) {
      for (const el of formEl.querySelectorAll('input, select, textarea')) {
        if (!el.name || el.disabled) continue;
        if (el.type === 'checkbox' && !el.checked) continue;
        this.#entries.set(el.name, el.value);
      }
    }
    get(name) {
      return this.#entries.has(name) ? this.#entries.get(name) : null;
    }
  };

  const app = new JanboApp({
    root,
    modalRoot,
    toastRoot,
    storage,
    ...appOptions,
  });
  app.mount();

  /**
   * 物理キーボードの1打鍵（`keydown` → 許可時のみ文字挿入と `input` イベント）を再現する。
   * @param {FakeElement} inputEl 対象入力要素
   * @param {string} key 押下キー
   * @returns {FakeEvent} 発火した `keydown` イベント
   */
  const pressPhysicalKey = (inputEl, key) => {
    if (doc.activeElement !== inputEl) {
      inputEl.focus();
    }
    const kd = new FakeEvent('keydown', { key, bubbles: true, cancelable: true });
    inputEl.dispatchEvent(kd);
    if (!kd.defaultPrevented) {
      if (key === 'Backspace') {
        if (inputEl.value.length > 0) {
          inputEl.value = inputEl.value.slice(0, -1);
          inputEl.dispatchEvent(new FakeEvent('input', { bubbles: true }));
        }
      } else if (key.length === 1) {
        const cur = inputEl.value;
        const start = inputEl.selectionStart;
        const end = inputEl.selectionEnd;
        inputEl.value = `${cur.slice(0, start)}${key}${cur.slice(end)}`;
        inputEl.dispatchEvent(new FakeEvent('input', { bubbles: true }));
      }
    }
    return kd;
  };

  return { app, storage, doc, root, modalRoot, toastRoot, pressPhysicalKey };
}

describe('UI検証: 設定画面 (00400) の「自分」単一設定箇所と対局一覧画面 (00500) の参加対局別自分成績表示', () => {
  it('初回起動時は祥吾が「自分」に初期設定され、00400プレイヤー台帳1箇所での切替・解除・未対局自分削除連動解除が動作する', () => {
    const { root, modalRoot } = mountTestApp();

    // 旧「全対局通算平均着順」セクションが存在せず、初回サンプル対局（祥吾参加）に自分成績が表示されること
    assert.equal(root.querySelector('[data-average-rank-section]'), null);
    assert.equal(root.querySelector('[data-self-unset-guide]'), null);
    assert.equal(root.querySelectorAll('[data-action="toggle-self-player"]').length, 0);
    const sampleSelfRow = root.querySelector('[data-action="open-session"][data-session-id="sess-sample-1"] [data-session-self]');
    assert.ok(sampleSelfRow);

    // 00500 上のプライマリボタンは「＋ 新規対局」1箇所のみ
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);

    // 新規対局モーダル・00100・00200 には「自分」指定コントロールおよび対局タイトル入力欄が存在しない
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(modalRoot.querySelector('[data-action="toggle-self-player"]'), null);
    assert.equal(modalRoot.querySelector('#session-title-input'), null);
    assert.equal(modalRoot.querySelector('[name="title"]'), null);
    assert.equal(modalRoot.textContent.includes('対局タイトル'), false);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    root.querySelector('[data-action="open-session"][data-session-id="sess-sample-1"]').click();
    assert.equal(root.querySelector('[data-action="toggle-self-player"]'), null);
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-action="toggle-self-player"]'), null);
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();

    // 00400 設定画面を開き、初期メンバー5人一覧と祥吾(p1)のみ aria-pressed="true" であることを確認
    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelector('[data-numeric-keypad]'), null);
    assert.deepEqual(
      root.querySelectorAll('[data-ledger-player-list] .flat-row-name').map((el) => el.textContent),
      ['祥吾', 'ふじ', '亀井', '恵一', '黒瀬']
    );
    const selfBtnOf = (pid) => root.querySelector(`[data-action="toggle-self-player"][data-player-id="${pid}"]`);
    assert.equal(selfBtnOf('p1').getAttribute('aria-pressed'), 'true');
    assert.equal(selfBtnOf('p2').getAttribute('aria-pressed'), 'false');

    // ふじ(p2)の「自分」を押すと p2 のみ選択状態へ切り替わる
    selfBtnOf('p2').click();
    assert.equal(selfBtnOf('p1').getAttribute('aria-pressed'), 'false');
    assert.equal(selfBtnOf('p2').getAttribute('aria-pressed'), 'true');

    // 再度 ふじ(p2)の「自分」を押すと未設定(null)へ解除され、00500へ戻ると単一案内導線が表示される
    selfBtnOf('p2').click();
    assert.equal(selfBtnOf('p2').getAttribute('aria-pressed'), 'false');
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    const guide = root.querySelector('[data-self-unset-guide]');
    assert.ok(guide);
    assert.equal(root.querySelectorAll('[data-session-self]').length, 0);
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);

    // 案内導線ボタンから 00400 設定画面へ遷移し、未対局メンバーを追加して「自分」に設定後に削除すると連動解除される
    guide.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    const addInput = root.querySelector('#new-player-name');
    addInput.value = '未対局メンバー';
    root.querySelector('form[data-form="add-player"]').dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));

    const allSelfBtns = root.querySelectorAll('[data-action="toggle-self-player"]');
    const addedPlayerId = allSelfBtns[allSelfBtns.length - 1].dataset.playerId;
    selfBtnOf(addedPlayerId).click();
    assert.equal(selfBtnOf(addedPlayerId).getAttribute('aria-pressed'), 'true');

    root.querySelector(`[data-action="confirm-delete-player"][data-player-id="${addedPlayerId}"]`).click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(
      root.querySelectorAll('[data-action="toggle-self-player"]').every((btn) => btn.getAttribute('aria-pressed') === 'false'),
      true
    );

    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.ok(root.querySelector('[data-self-unset-guide]'));

    // 全データ初期化の確認モーダル文言と承認後の台帳5人・自分=祥吾(p1)・対局0件・未設定案内非表示を検証
    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('#new-player-name').value = '一時追加者';
    root.querySelector('form[data-form="add-player"]').dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    root.querySelector('[data-action="open-confirm-init"]').click();
    assert.equal(
      modalRoot.querySelector('.modal-message').textContent,
      'すべての対局・カスタムルール・追加メンバーを削除し、プリセット5種と初期メンバー5人（祥吾・ふじ・亀井・恵一・黒瀬／自分: 祥吾）・対局0件へ初期化します。よろしいですか？'
    );
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.deepEqual(
      root.querySelectorAll('[data-ledger-player-list] .flat-row-name').map((el) => el.textContent),
      ['祥吾', 'ふじ', '亀井', '恵一', '黒瀬']
    );
    assert.equal(selfBtnOf('p1').getAttribute('aria-pressed'), 'true');
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(root.querySelectorAll('.session-card').length, 0);
    assert.equal(root.querySelector('[data-self-unset-guide]'), null);

    // サンプルデータ復元の確認モーダル文言と承認後の台帳5人・自分=祥吾(p1)・サンプル対局1件・自分成績表示を検証
    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    selfBtnOf('p1').click();
    assert.equal(selfBtnOf('p1').getAttribute('aria-pressed'), 'false');
    root.querySelector('[data-action="open-confirm-sample"]').click();
    assert.equal(
      modalRoot.querySelector('.modal-message').textContent,
      '現在の保存データを上書きし、プリセット5種・初期メンバー5人（祥吾・ふじ・亀井・恵一・黒瀬／自分: 祥吾）・サンプル対局1件を復元します。よろしいですか？'
    );
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.deepEqual(
      root.querySelectorAll('[data-ledger-player-list] .flat-row-name').map((el) => el.textContent),
      ['祥吾', 'ふじ', '亀井', '恵一', '黒瀬']
    );
    assert.equal(selfBtnOf('p1').getAttribute('aria-pressed'), 'true');
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(root.querySelectorAll('.session-card').length, 1);
    assert.equal(root.querySelector('[data-self-unset-guide]'), null);
    assert.ok(root.querySelector('[data-session-self]'));
  });

  it('00500の同日複数対局を含む1対局1独立カード分離・左右2カラム・縦4行3列着順回数表示・共通ヘッダー対局日統一を検証する', () => {
    // 1. 全データ初期化時は初期メンバー5人・自分=祥吾(p1)となり、自分を解除(null)した状態では単一案内導線が表示されること
    const initEnv = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
    });
    assert.equal(initEnv.root.querySelector('[data-self-unset-guide]'), null);

    const emptyEnv = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.setSelfPlayer(null);
    });
    assert.ok(emptyEnv.root.querySelector('[data-self-unset-guide]'));
    assert.equal(emptyEnv.root.querySelectorAll('.btn-primary').length, 1);

    // 新規対局モーダルからタイトル入力なしで作成でき、00100共通ヘッダーh1が対局日、対局設定・削除確認も対局日ベースであること
    emptyEnv.root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(emptyEnv.modalRoot.querySelector('#session-title-input'), null);
    assert.equal(emptyEnv.modalRoot.querySelector('[name="title"]'), null);
    const dateInput = emptyEnv.modalRoot.querySelector('#session-date-input');
    dateInput.value = '2026-06-01';
    emptyEnv.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(emptyEnv.root.querySelector('.session-header-title').textContent, '2026-06-01');
    assert.equal(emptyEnv.root.querySelector('.session-header-sub').textContent, '0半荘 / 定番ワンスリー (10-30)');

    emptyEnv.root.querySelector('[data-action="open-edit-session"]').click();
    assert.equal(emptyEnv.modalRoot.querySelector('#session-title-input'), null);
    assert.equal(emptyEnv.modalRoot.querySelector('[name="title"]'), null);
    emptyEnv.modalRoot.querySelector('#session-date-input').value = '2026-06-02';
    emptyEnv.modalRoot.querySelector('#session-rule-input').value = 'rule-one-two';
    emptyEnv.modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(emptyEnv.root.querySelector('.session-header-title').textContent, '2026-06-02');
    assert.equal(emptyEnv.root.querySelector('.session-header-sub').textContent, '0半荘 / 定番ワンツー (10-20)');

    emptyEnv.root.querySelector('[data-action="open-edit-session"]').click();
    emptyEnv.modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    assert.equal(
      emptyEnv.modalRoot.querySelector('.modal-message').textContent,
      '「2026-06-02」の対局とすべての半荘・精算記録を削除します。よろしいですか？'
    );
    emptyEnv.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(emptyEnv.root.querySelectorAll('.session-card').length, 0);

    // 2. 同日複数対局を含む1対局1独立カード分離と左右2カラム・縦4行3列表示検証
    const { root } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.setSelfPlayer('p1');

      // s-win: 2026-05-10（先登録）・p1 参加・2戦（平均 2.25、実質収支 +150円）
      store.createSession({
        id: 's-win',
        date: '2026-05-10',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
      store.addHalfGame('s-win', {
        id: 'gw-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
      store.addHalfGame('s-win', {
        id: 'gw-2',
        entries: [
          { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
          { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p1', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
      store.updateSessionChips('s-win', { p1: 2, p2: -2, p3: 0, p4: 0, p5: 0 });
      store.updateSessionFeePayment('s-win', 'p2', 4000);

      // s-same-day-2: 同日 2026-05-10（後登録）・p1 不参加 -> 同日まとめ枠にせず別々の独立カードに分離されること
      store.createSession({
        id: 's-same-day-2',
        date: '2026-05-10',
        ruleId: 'rule-gotto',
        playerIds: ['p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });

      // s-bench: p1 参加メンバーだが0戦（全員均等割り場代8,000円 -> 平均着順「—」補助色、実質収支 -2,000円 赤字、1〜4着すべて0回補助色）
      store.createSession({
        id: 's-bench',
        date: '2026-05-11',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
      store.updateSessionFeePayment('s-bench', 'p2', 8000);

      // s-absent: p1 不参加（p2, p3, p4, p5）-> 自分成績欄を表示しない
      store.createSession({
        id: 's-absent',
        date: '2026-05-12',
        ruleId: 'rule-gotto',
        playerIds: ['p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
      store.addHalfGame('s-absent', {
        id: 'ga-1',
        entries: [
          { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
          { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p4', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p5', seatOrder: 3, rawScore: 10000 },
        ],
      });
    });

    assert.equal(root.querySelector('[data-self-unset-guide]'), null);
    assert.equal(root.querySelector('.session-date-card'), null);
    assert.equal(root.querySelector('.session-date-heading'), null);
    assert.equal(root.querySelector('.flat-session-row'), null);

    // 4対局すべてが1対局1独立カード（.card.session-card）として新しい日付順・同日新しい登録順で並び、各カード上部に対局日を持つこと
    const sessionCards = root.querySelectorAll('.card.session-card');
    assert.equal(sessionCards.length, 4);
    assert.deepEqual(
      sessionCards.map((card) => ({
        id: card.dataset.sessionCard,
        date: card.querySelector('[data-session-date]')?.textContent,
      })),
      [
        { id: 's-absent', date: '2026-05-12' },
        { id: 's-bench', date: '2026-05-11' },
        { id: 's-same-day-2', date: '2026-05-10' },
        { id: 's-win', date: '2026-05-10' },
      ]
    );
    // 各カード内部に別の .card や .empty-state のような多重枠入れ子が存在しないこと
    for (const card of sessionCards) {
      assert.equal(card.querySelectorAll('.card').length, 0);
    }

    // s-absent: 上部に対局日、下部左右2カラム上段（左: 標準色メンバー名、右: 太字半荘数）のみを表示し、自分成績欄は左右とも表示しない
    const absentCard = root.querySelector('[data-action="open-session"][data-session-id="s-absent"]');
    assert.ok(absentCard);
    assert.equal(absentCard.querySelector('[data-session-date]').textContent, '2026-05-12');
    assert.ok(absentCard.querySelector('.session-card-left'));
    assert.ok(absentCard.querySelector('.session-card-right'));
    const absentMembers = absentCard.querySelector('.session-card-left .session-card-members');
    assert.equal(absentMembers.textContent, 'ふじ・亀井・恵一・黒瀬');
    assert.equal(absentMembers.classList.contains('ellipsis-text'), true);
    assert.equal(absentMembers.classList.contains('muted'), false);
    const absentGamesNum = absentCard.querySelector('.session-card-right .session-card-games-num');
    assert.equal(absentGamesNum.textContent, '1');
    assert.equal(absentGamesNum.classList.contains('tone-positive'), true);
    assert.equal(absentCard.querySelector('.session-card-right .session-card-games').textContent, '1半荘');
    assert.equal(absentCard.querySelector('[data-session-self]'), null);
    assert.equal(absentCard.querySelector('[data-session-self-ranks]'), null);

    // s-win: 左カラム下段2行（平均着順 2.25・実質収支 +150円）と右カラム下段縦4行3列（1着1回・2着0回・3着1回・4着0回）
    const winCard = root.querySelector('[data-action="open-session"][data-session-id="s-win"]');
    assert.equal(winCard.querySelector('[data-session-date]').textContent, '2026-05-10');
    const winLeftSelf = winCard.querySelector('.session-card-left [data-session-self]');
    const winRightRanks = winCard.querySelector('.session-card-right [data-session-self-ranks]');
    assert.ok(winLeftSelf);
    assert.ok(winRightRanks);
    assert.equal(winLeftSelf.querySelectorAll('.session-self-metric-row').length, 2);
    const winAvg = winLeftSelf.querySelector('[data-session-self-avg]');
    const winProfit = winLeftSelf.querySelector('[data-session-self-profit]');
    assert.equal(winAvg.textContent, '2.25');
    assert.equal(winAvg.classList.contains('num'), true);
    assert.equal(winAvg.classList.contains('tone-positive'), true);
    assert.equal(winProfit.textContent, '+150円');
    assert.equal(winProfit.classList.contains('tone-positive'), true);

    const winRankRows = winRightRanks.querySelectorAll('[data-session-self-rank-row]');
    assert.equal(winRankRows.length, 4);
    const expectedWinRanks = [
      { rank: '1', label: '1着', count: '1', tone: 'tone-positive' },
      { rank: '2', label: '2着', count: '0', tone: 'tone-zero' },
      { rank: '3', label: '3着', count: '1', tone: 'tone-positive' },
      { rank: '4', label: '4着', count: '0', tone: 'tone-zero' },
    ];
    for (let idx = 0; idx < expectedWinRanks.length; idx += 1) {
      const exp = expectedWinRanks[idx];
      const row = winRankRows[idx];
      assert.equal(row.children.length, 3);
      assert.equal(row.querySelector('.session-rank-label').textContent, exp.label);
      const countEl = row.querySelector(`[data-session-self-rank="${exp.rank}"]`);
      assert.equal(countEl.textContent, exp.count);
      assert.equal(countEl.classList.contains('num'), true);
      assert.equal(countEl.classList.contains(exp.tone), true);
      assert.equal(row.querySelector('.session-rank-unit').textContent, '回');
    }

    // s-bench: 0半荘は tone-zero、0戦時の平均着順「—」（tone-zero）、実質収支 -2,000円（tone-negative）、1〜4着すべて 0（tone-zero）
    const benchCard = root.querySelector('[data-action="open-session"][data-session-id="s-bench"]');
    assert.equal(benchCard.querySelector('.session-card-games-num').textContent, '0');
    assert.equal(benchCard.querySelector('.session-card-games-num').classList.contains('tone-zero'), true);
    const benchSelf = benchCard.querySelector('.session-card-left [data-session-self]');
    const benchRanks = benchCard.querySelector('.session-card-right [data-session-self-ranks]');
    assert.ok(benchSelf);
    assert.ok(benchRanks);
    const benchAvg = benchSelf.querySelector('[data-session-self-avg]');
    const benchProfit = benchSelf.querySelector('[data-session-self-profit]');
    assert.equal(benchAvg.textContent, '—');
    assert.equal(benchAvg.classList.contains('tone-zero'), true);
    assert.equal(benchProfit.textContent, '-2,000円');
    assert.equal(benchProfit.classList.contains('tone-negative'), true);
    for (const r of ['1', '2', '3', '4']) {
      const rankEl = benchRanks.querySelector(`[data-session-self-rank="${r}"]`);
      assert.equal(rankEl.textContent, '0');
      assert.equal(rankEl.classList.contains('tone-zero'), true);
    }

    // 自分成績付きの対局枠をクリックすると当該対局の 00100 スコア帳画面へ遷移し、共通ヘッダーh1が対局日になる
    winCard.click();
    assert.equal(root.querySelector('.session-header-title').textContent, '2026-05-10');
    assert.equal(root.querySelector('.session-header-sub').textContent, '2半荘 / 定番ワンスリー (10-30)');
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('.session-header-title').textContent, '2026-05-10');
    assert.equal(root.querySelector('.session-header-sub').textContent, '2半荘 / 定番ワンスリー (10-30)');

    // 3. 存在しない自分プレイヤーIDが保存されている破損状態では暗黙上書きせずデータ整合性エラー画面で停止する
    const brokenEnv = mountTestApp((store) => {
      store.resetToSample({ confirmed: true });
    });
    const rawSaved = brokenEnv.storage.getItem('janbo_auto_state_v1');
    const tampered = JSON.parse(rawSaved);
    tampered.selfPlayerId = 'missing-self-id';
    const tamperedText = JSON.stringify(tampered);
    brokenEnv.storage.setItem('janbo_auto_state_v1', tamperedText);

    const brokenDoc = new FakeDocument();
    const bRoot = brokenDoc.createElement('div');
    const bModal = brokenDoc.createElement('div');
    const bToast = brokenDoc.createElement('div');
    brokenDoc.body.appendChild(bRoot);
    brokenDoc.body.appendChild(bModal);
    brokenDoc.body.appendChild(bToast);
    globalThis.document = brokenDoc;
    const brokenApp = new JanboApp({ root: bRoot, modalRoot: bModal, toastRoot: bToast, storage: brokenEnv.storage });
    brokenApp.mount();
    assert.match(bRoot.textContent, /データ整合性エラー/);
    assert.match(bRoot.textContent, /自分プレイヤーに指定されたプレイヤーが存在しない/);
    assert.equal(brokenEnv.storage.getItem('janbo_auto_state_v1'), tamperedText);
  });
});

describe('UI検証: 対局精算画面 (00200) の平均着順表示とスコア帳 (00100) 集計表の分離', () => {
  it('精算画面のデスクトップ表・モバイルカード双方に平均着順（1戦以上は小数第2位標準色、0戦は—補助色）を表示し、スコア帳には表示しない', () => {
    const { root, modalRoot } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-settle',
        date: '2026-05-12',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
      store.addHalfGame('s-settle', {
        id: 'g1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
    });

    // 対局を開いて 00100 スコア帳画面へ遷移
    root.querySelector('[data-action="open-session"][data-session-id="s-settle"]').click();
    const scoreFooterHeaders = root
      .querySelectorAll('.score-table tfoot th')
      .map((th) => th.textContent.trim());
    assert.deepEqual(scoreFooterHeaders, ['合計', 'チップ', '収支']);
    assert.equal(root.textContent.includes('平均着順'), false);

    // 00200 対局精算画面へタブ切替
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();

    const desktopHeaders = root
      .querySelectorAll('.desktop-table-wrap .data-table thead th')
      .map((th) => th.textContent.trim());
    assert.deepEqual(desktopHeaders, [
      'プレイヤー',
      '参加半荘',
      '平均着順',
      '合計pt',
      '点棒+チップ',
      '場代負担',
      '場代立替',
      '場代精算',
      '実質収支',
      '精算受取/支払',
    ]);

    // デスクトップ表の平均着順セル検証（p1: 同点トップ1.50 tone-positive, p5: 0戦 — tone-zero）
    const p1DesktopAvg = root.querySelector('[data-settlement-avg-rank="p1"]');
    const p3DesktopAvg = root.querySelector('[data-settlement-avg-rank="p3"]');
    const p5DesktopAvg = root.querySelector('[data-settlement-avg-rank="p5"]');
    assert.equal(p1DesktopAvg.textContent, '1.50');
    assert.equal(p1DesktopAvg.classList.contains('num'), true);
    assert.equal(p1DesktopAvg.classList.contains('tone-positive'), true);
    assert.equal(p3DesktopAvg.textContent, '3.00');
    assert.equal(p5DesktopAvg.textContent, '—');
    assert.equal(p5DesktopAvg.classList.contains('tone-zero'), true);

    // モバイル (< 768px) カード一覧の平均着順検証
    const p1MobileAvg = root.querySelector('[data-mobile-avg-rank="p1"]');
    const p5MobileAvg = root.querySelector('[data-mobile-avg-rank="p5"]');
    assert.equal(p1MobileAvg.textContent, '1.50');
    assert.equal(p1MobileAvg.classList.contains('num'), true);
    assert.equal(p1MobileAvg.classList.contains('tone-positive'), true);
    assert.equal(p5MobileAvg.textContent, '—');
    assert.equal(p5MobileAvg.classList.contains('tone-zero'), true);

    // RULE-CMN-003: 場代未入力（0円）時の場代総額・参加半荘・場代負担・場代立替の非損益トーン（0は tone-zero、正数は tone-positive）検証
    const zeroTotalFeeEl = root.querySelector('[data-settlement-total-fee]');
    assert.equal(zeroTotalFeeEl.textContent, '場代総額: 0円');
    assert.equal(zeroTotalFeeEl.classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-settlement-games="p1"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-settlement-games="p5"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-settlement-fee-share="p1"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-settlement-fee-paid="p1"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-mobile-fee-share="p1"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-mobile-fee-paid="p1"]').classList.contains('tone-zero'), true);

    // 精算画面の単価・場代入力欄は標準の inputmode="numeric" でアプリ内数値キーパッドを表示しない
    assert.equal(root.querySelector('#rate-input').getAttribute('inputmode'), 'numeric');
    assert.equal(root.querySelector('#chip-price-input').getAttribute('inputmode'), 'numeric');
    assert.equal(root.querySelector('#fee-paid-p1').getAttribute('inputmode'), 'numeric');
    assert.equal(root.querySelector('[data-numeric-keypad]'), null);

    // 精算テキストコピーの先頭見出しが対局日「【雀簿Auto 精算】2026-05-12」に統一されていること
    root.querySelector('[data-action="copy-settlement-text"]').click();
    const copyTextarea = modalRoot.querySelector('[data-copy-textarea]');
    assert.ok(copyTextarea);
    assert.equal(copyTextarea.value.split('\n')[0], '【雀簿Auto 精算】2026-05-12');
  });

  it('00200の3区分独立カード同時表示・単一プライマリコピーボタン・区分別不一致抑止・区分別完了チェック・場代精算内訳・未定義精算区分エラー停止を検証する', () => {
    const { root, modalRoot, storage } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-3ui',
        date: '2026-05-22',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
      // 第1戦: p1=40000(+50pt=+2500), p2=30000(+10pt=+500), p3=20000(-20pt=-1000), p4=10000(-40pt=-2000), p5抜け番0戦
      store.addHalfGame('s-3ui', {
        id: 'g1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
      // 場代: p2が4000円立替、参加半荘数按分（p1..p4各1000円負担、p5は0円負担 -> 場代精算: p2=+3000, p1/p3/p4=-1000, p5=0）
      store.updateSessionFeePayment('s-3ui', 'p2', 4000);
    });

    root.querySelector('[data-action="open-session"][data-session-id="s-3ui"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();

    // 1. 3つの独立カードが縦順（total -> score -> fee）で同時表示され、多重枠入れ子を持たず、プライマリボタンは画面内1箇所のみ
    const settlementCards = root.querySelectorAll('[data-settlement-card]');
    assert.equal(settlementCards.length, 3);
    assert.deepEqual(
      settlementCards.map((el) => ({
        category: el.dataset.settlementCard,
        title: el.querySelector('.card-title')?.textContent.trim(),
      })),
      [
        { category: 'total', title: '合計の精算' },
        { category: 'score', title: '点数の精算（点棒＋チップ）' },
        { category: 'fee', title: '場代の精算' },
      ]
    );
    for (const card of settlementCards) {
      assert.equal(card.querySelectorAll('.card').length, 0);
      assert.equal(card.querySelectorAll('.empty-state').length, 0);
    }
    const primaryBtns = root.querySelectorAll('.btn-primary');
    assert.equal(primaryBtns.length, 1);
    assert.equal(primaryBtns[0].dataset.action, 'copy-settlement-text');
    assert.equal(primaryBtns[0].disabled, false);

    // 2. RULE-CMN-003: 場代総額・参加半荘・場代負担・場代立替の非損益トーンおよび場代精算の損益トーンがデスクトップ・モバイル双方で整合すること
    const posTotalFeeEl = root.querySelector('[data-settlement-total-fee]');
    assert.equal(posTotalFeeEl.textContent, '場代総額: 4,000円');
    assert.equal(posTotalFeeEl.classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-settlement-games="p1"]').textContent, '1戦');
    assert.equal(root.querySelector('[data-settlement-games="p1"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-settlement-games="p5"]').textContent, '0戦');
    assert.equal(root.querySelector('[data-settlement-games="p5"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-settlement-fee-share="p1"]').textContent, '1,000円');
    assert.equal(root.querySelector('[data-settlement-fee-share="p1"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-settlement-fee-share="p5"]').textContent, '0円');
    assert.equal(root.querySelector('[data-settlement-fee-share="p5"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-settlement-fee-paid="p2"]').textContent, '4,000円');
    assert.equal(root.querySelector('[data-settlement-fee-paid="p2"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-settlement-fee-paid="p1"]').textContent, '0円');
    assert.equal(root.querySelector('[data-settlement-fee-paid="p1"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-mobile-fee-share="p1"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-mobile-fee-share="p5"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-mobile-fee-paid="p2"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-mobile-fee-paid="p1"]').classList.contains('tone-zero'), true);

    const p2DesktopFee = root.querySelector('[data-settlement-fee-settlement="p2"]');
    const p1DesktopFee = root.querySelector('[data-settlement-fee-settlement="p1"]');
    const p5DesktopFee = root.querySelector('[data-settlement-fee-settlement="p5"]');
    assert.equal(p2DesktopFee.textContent, '+3,000円');
    assert.equal(p2DesktopFee.classList.contains('tone-positive'), true);
    assert.equal(p1DesktopFee.textContent, '-1,000円');
    assert.equal(p1DesktopFee.classList.contains('tone-negative'), true);
    assert.equal(p5DesktopFee.textContent, '0円');
    assert.equal(p5DesktopFee.classList.contains('tone-zero'), true);

    const p2MobileFee = root.querySelector('[data-mobile-fee-settlement="p2"]');
    const p1MobileFee = root.querySelector('[data-mobile-fee-settlement="p1"]');
    const p5MobileFee = root.querySelector('[data-mobile-fee-settlement="p5"]');
    assert.equal(p2MobileFee.textContent, '+3,000円');
    assert.equal(p2MobileFee.classList.contains('tone-positive'), true);
    assert.equal(p1MobileFee.textContent, '-1,000円');
    assert.equal(p1MobileFee.classList.contains('tone-negative'), true);
    assert.equal(p5MobileFee.textContent, '0円');
    assert.equal(p5MobileFee.classList.contains('tone-zero'), true);

    // 3. 3区分それぞれの送金明細をタップして区分別に完了チェックを記録・永続化できること
    const scoreFirstBtn = root.querySelector('[data-settlement-card="score"] [data-action="toggle-transfer-settled"]');
    const feeFirstBtn = root.querySelector('[data-settlement-card="fee"] [data-action="toggle-transfer-settled"]');
    assert.equal(scoreFirstBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(feeFirstBtn.getAttribute('aria-pressed'), 'false');

    scoreFirstBtn.click();
    root.querySelector('[data-settlement-card="fee"] [data-action="toggle-transfer-settled"]').click();

    assert.equal(
      root.querySelector('[data-settlement-card="score"] [data-action="toggle-transfer-settled"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(
      root.querySelector('[data-settlement-card="fee"] [data-action="toggle-transfer-settled"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(
      root.querySelector('[data-settlement-card="total"] [data-action="toggle-transfer-settled"]').getAttribute('aria-pressed'),
      'false'
    );

    // 単一プライマリ「精算テキストをコピー」から3区分すべての送金リストとメンバー収支が出力されること
    root.querySelector('[data-action="copy-settlement-text"]').click();
    const copyText = modalRoot.querySelector('[data-copy-textarea]').value;
    assert.match(copyText, /^【雀簿Auto 精算】2026-05-22/);
    assert.ok(copyText.includes('■ 合計の精算'));
    assert.ok(copyText.includes('■ 点数の精算（点棒＋チップ）'));
    assert.ok(copyText.includes('■ 場代の精算'));
    assert.ok(copyText.includes('[済]'));
    assert.ok(copyText.includes('■ メンバー収支'));
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 4. 手動場代不一致時: total と fee が抑止案内となりコピーボタンが disabled になる一方、score は表示され完了チェックを維持・操作できること
    const splitSelect = root.querySelector('#fee-split-select');
    splitSelect.value = 'manual';
    splitSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));

    assert.ok(root.querySelector('[data-transfer-suppressed="total"]'));
    assert.ok(root.querySelector('[data-transfer-suppressed="fee"]'));
    assert.equal(root.querySelector('[data-transfer-suppressed="score"]'), null);
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, true);
    const scoreBtnDuringFeeMismatch = root.querySelector('[data-settlement-card="score"] [data-action="toggle-transfer-settled"]');
    assert.ok(scoreBtnDuringFeeMismatch);
    assert.equal(scoreBtnDuringFeeMismatch.getAttribute('aria-pressed'), 'true');

    // 場代方式を参加半荘数按分に戻すと全区分が整合復帰し、抑止されていた fee の完了はクリアされ score の完了は保持されていること
    const splitSelectBack = root.querySelector('#fee-split-select');
    splitSelectBack.value = 'games';
    splitSelectBack.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, false);
    assert.equal(
      root.querySelector('[data-settlement-card="score"] [data-action="toggle-transfer-settled"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(
      root.querySelector('[data-settlement-card="fee"] [data-action="toggle-transfer-settled"]').getAttribute('aria-pressed'),
      'false'
    );

    // 5. チップ合計不一致時: total と score が抑止される一方、fee は表示されて完了チェック操作が可能であること
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    root.querySelector('[data-action="open-chip-modal"][data-player-id="p1"]').click();
    modalRoot.querySelector('[data-action="toggle-chip-autocalc"]').click();
    modalRoot.querySelector('[data-keypad-key="3"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();

    assert.ok(root.querySelector('[data-transfer-suppressed="total"]'));
    assert.ok(root.querySelector('[data-transfer-suppressed="score"]'));
    assert.equal(root.querySelector('[data-transfer-suppressed="fee"]'), null);
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, true);
    const feeBtnDuringChipMismatch = root.querySelector('[data-settlement-card="fee"] [data-action="toggle-transfer-settled"]');
    assert.ok(feeBtnDuringChipMismatch);
    feeBtnDuringChipMismatch.click();
    assert.equal(
      root.querySelector('[data-settlement-card="fee"] [data-action="toggle-transfer-settled"]').getAttribute('aria-pressed'),
      'true'
    );

    // 6. 保存データに未定義の精算区分値が混入していた場合、起動時に暗黙上書きせず整合性エラー画面で停止すること
    const savedPayload = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    savedPayload.settledTransfers[0].category = 'corrupted-category';
    const corruptedRaw = JSON.stringify(savedPayload);
    storage.setItem('janbo_auto_state_v1', corruptedRaw);

    const errDoc = new FakeDocument();
    const errRoot = errDoc.createElement('div');
    const errModal = errDoc.createElement('div');
    const errToast = errDoc.createElement('div');
    errDoc.body.appendChild(errRoot);
    errDoc.body.appendChild(errModal);
    errDoc.body.appendChild(errToast);
    globalThis.document = errDoc;
    const errApp = new JanboApp({ root: errRoot, modalRoot: errModal, toastRoot: errToast, storage });
    errApp.mount();
    assert.match(errRoot.textContent, /データ整合性エラー/);
    assert.match(errRoot.textContent, /未定義の精算区分値/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), corruptedRaw);
  });
});

describe('UI検証: 半荘・チップポップアップのアプリ内数値キーパッドと高さ固定 (RULE-00100-016)', () => {
  it('半荘追加・編集ポップアップでOSキーボード抑止・select()非呼出・1打鍵上書き・自動計算連動・物理キーボード併用・主操作1箇所限定を検証する', () => {
    const { root, modalRoot, pressPhysicalKey } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-keypad',
        date: '2026-05-15',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });

    root.querySelector('[data-action="open-session"][data-session-id="s-keypad"]').click();
    root.querySelector('[data-action="open-new-game-modal"]').click();

    const dialog = modalRoot.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.ok(dialog.querySelector('[data-numeric-keypad]'));

    // モーダル内のプライマリボタン (.btn-primary) はキーパッドの「確定」1箇所のみ
    const primaryButtons = dialog.querySelectorAll('.btn-primary');
    assert.equal(primaryButtons.length, 1);
    assert.equal(primaryButtons[0].dataset.keypadKey, 'submit');
    assert.equal(primaryButtons[0].textContent.trim(), '確定');

    // 全16キーの存在と全素点入力欄の inputmode="none" 確認
    const expectedKeys = ['7', '8', '9', 'backspace', '4', '5', '6', 'clear', '1', '2', '3', 'sign', '0', 'prev', 'next', 'submit'];
    for (const k of expectedKeys) {
      assert.ok(dialog.querySelector(`[data-keypad-key="${k}"]`), `キー ${k} が存在する`);
    }
    const scoreInputs = dialog.querySelectorAll('[data-inline-score]');
    assert.equal(scoreInputs.length, 4);
    for (const inp of scoreInputs) {
      assert.equal(inp.getAttribute('inputmode'), 'none');
    }

    const pressKey = (k) => dialog.querySelector(`[data-keypad-key="${k}"]`).click();
    const wrapOf = (pid) => dialog.querySelector(`[data-inline-wrap="${pid}"]`);
    const inputOf = (pid) => dialog.querySelector(`[data-inline-score="${pid}"]`);

    // 初期状態で p1 のみ選択ハイライト
    assert.equal(wrapOf('p1').classList.contains('is-keypad-active'), true);
    assert.equal(wrapOf('p2').classList.contains('is-keypad-active'), false);

    // p1=423, ▶ p2=284, ▶ p3=198 を打鍵すると p4 に "95" が自動計算される
    pressKey('4');
    pressKey('2');
    pressKey('3');
    assert.equal(inputOf('p1').value, '423');

    pressKey('next');
    assert.equal(wrapOf('p1').classList.contains('is-keypad-active'), false);
    assert.equal(wrapOf('p2').classList.contains('is-keypad-active'), true);
    pressKey('2');
    pressKey('8');
    pressKey('4');
    assert.equal(inputOf('p2').value, '284');

    pressKey('next');
    assert.equal(wrapOf('p3').classList.contains('is-keypad-active'), true);
    pressKey('1');
    pressKey('9');
    pressKey('8');
    assert.equal(inputOf('p3').value, '198');
    assert.equal(inputOf('p4').value, '95');
    assert.equal(wrapOf('p4').classList.contains('is-autofilled'), true);

    // ▶ で自動入力済みの p4 ("95") へ移動し、1打鍵目の数字 '1' で "95" を上書きし、2打鍵目 '0' で "10" にする
    pressKey('next');
    assert.equal(wrapOf('p4').classList.contains('is-keypad-active'), true);
    pressKey('1');
    assert.equal(inputOf('p4').value, '1');
    pressKey('0');
    assert.equal(inputOf('p4').value, '10');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '合計差 -8,500点');

    // 合計不一致時に「確定」を押すとエラーを表示して確定を拒否しモーダルを維持する
    pressKey('submit');
    assert.ok(modalRoot.querySelector('[role="dialog"]'));
    assert.equal(root.querySelectorAll('.game-row').length, 0);

    // ± 符号切替・1文字削除・欄クリアの検証
    pressKey('sign');
    assert.equal(inputOf('p4').value, '-10');
    pressKey('backspace');
    assert.equal(inputOf('p4').value, '-1');
    pressKey('clear');
    assert.equal(inputOf('p4').value, '');

    // p4 に "-5" (-500点) を入力し、▶ で直前編集欄以外の p1 へ移動すると残り素点 "523" が自動入力される
    pressKey('sign');
    pressKey('5');
    assert.equal(inputOf('p4').value, '-5');
    pressKey('next');
    assert.equal(wrapOf('p1').classList.contains('is-keypad-active'), true);
    assert.equal(inputOf('p1').value, '523');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '');

    // ネイティブ select() が一度も呼ばれていないことを確認
    for (const inp of scoreInputs) {
      assert.equal(inp.selectCallCount, 0);
    }

    // 確定キーで半荘が記録されモーダルが閉じる
    pressKey('submit');
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelectorAll('.game-row').length, 1);

    // 半荘行クリックで #1 半荘編集 を開き、物理キーボードでの1打鍵上書き・不正文字遮断・◀移動自動計算・Enter確定を検証
    root.querySelector('.game-row-trigger').click();
    const editDialog = modalRoot.querySelector('[role="dialog"]');
    assert.equal(editDialog.querySelector('#janbo-modal-title').textContent, '#1 半荘編集');
    assert.equal(editDialog.querySelectorAll('.btn-primary').length, 1);

    const editP1 = editDialog.querySelector('[data-inline-score="p1"]');
    const editP4 = editDialog.querySelector('[data-inline-score="p4"]');
    assert.equal(editP1.value, '523');

    // 選択直後の物理キーボード1打鍵目 '4' で "523" が "4" に上書きされ、続けて '0' '0' で "400" になる
    pressPhysicalKey(editP1, '4');
    assert.equal(editP1.value, '4');
    pressPhysicalKey(editP1, '0');
    pressPhysicalKey(editP1, '0');
    assert.equal(editP1.value, '400');

    // 不正文字 'a' は preventDefault で遮断される
    const rejectedKey = pressPhysicalKey(editP1, 'a');
    assert.equal(rejectedKey.defaultPrevented, true);
    assert.equal(editP1.value, '400');

    // ◀ キーで p4 へ移動すると残り素点 (1000 - 400 - 284 - 198 = 118) が自動入力され、select() は呼ばれない
    editDialog.querySelector('[data-keypad-key="prev"]').click();
    assert.equal(editP4.value, '118');
    assert.equal(editP1.selectCallCount, 0);
    assert.equal(editP4.selectCallCount, 0);

    // 選択直後の物理キーボード '-' 1打鍵で既存値 "118" を "-" に上書きして負数入力を開始でき、▶ で p1 が再補完される
    pressPhysicalKey(editP4, '-');
    assert.equal(editP4.value, '-');
    pressPhysicalKey(editP4, '1');
    pressPhysicalKey(editP4, '0');
    assert.equal(editP4.value, '-10');
    editDialog.querySelector('[data-keypad-key="next"]').click();
    assert.equal(editP1.value, '528');

    // 物理キーボード Enter で編集確定
    const enterEvent = pressPhysicalKey(editP1, 'Enter');
    assert.equal(enterEvent.defaultPrevented, true);
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.textContent.includes('52,800'), true);
  });

  it('チップ入力ポップアップでOSキーボード抑止・select()非呼出・1打鍵上書き・自動計算ON/OFF・未入力拒否・確定保存・設定画面省略境界を検証する', () => {
    const { root, modalRoot } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-chip',
        date: '2026-05-16',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });

    // 設定画面のルール作成モーダルにはアプリ内数値キーパッドを表示しないことを確認
    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="open-new-rule"]').click();
    assert.equal(modalRoot.querySelector('[data-numeric-keypad]'), null);
    assert.equal(modalRoot.querySelector('#rule-start-input').getAttribute('inputmode'), 'numeric');
    modalRoot.querySelector('[data-action="close-modal"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();

    root.querySelector('[data-action="open-session"][data-session-id="s-chip"]').click();
    // p2 のチップセルからポップアップを開く
    root.querySelector('[data-action="open-chip-modal"][data-player-id="p2"]').click();

    const dialog = modalRoot.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.ok(dialog.querySelector('[data-numeric-keypad]'));
    assert.equal(dialog.querySelectorAll('.btn-primary').length, 1);

    const chipInputs = dialog.querySelectorAll('[data-chip-input]');
    assert.equal(chipInputs.length, 4);
    for (const inp of chipInputs) {
      assert.equal(inp.getAttribute('inputmode'), 'none');
      assert.equal(inp.selectCallCount, 0);
    }

    const pressKey = (k) => dialog.querySelector(`[data-keypad-key="${k}"]`).click();
    const chipWrapOf = (pid) => dialog.querySelector(`[data-chip-wrap="${pid}"]`);
    const chipInputOf = (pid) => dialog.querySelector(`#modal-chip-${pid}`);
    const sumLine = dialog.querySelector('[data-chip-sum-status]');
    assert.ok(sumLine);

    // 欄クリアで空欄にしたまま確定を押すとエラー表示して拒否しモーダルを維持する
    pressKey('clear');
    assert.equal(chipInputOf('p2').value, '');
    pressKey('submit');
    assert.ok(modalRoot.querySelector('[role="dialog"]'));
    assert.match(sumLine.textContent, /整数で入力/);

    // p2 に '5' を入力すると合計ズレが表示される
    assert.equal(chipWrapOf('p2').classList.contains('is-keypad-active'), true);
    pressKey('5');
    assert.equal(chipInputOf('p2').value, '5');
    assert.equal(sumLine.textContent, '合計ズレ +5枚');

    // 自動計算をOFFにして p3 へ移動すると自動補完されない
    const autoCalcToggle = dialog.querySelector('[data-action="toggle-chip-autocalc"]');
    autoCalcToggle.click();
    assert.equal(autoCalcToggle.checked, false);
    pressKey('next');
    assert.equal(chipInputOf('p3').value, '0');

    // 自動計算をONに戻し、◀ → ▶ で p3 へ移動すると "-5" が自動入力され、合計ズレ警告が消える（要素自体は維持）
    autoCalcToggle.click();
    assert.equal(autoCalcToggle.checked, true);
    pressKey('prev');
    pressKey('next');
    assert.equal(chipWrapOf('p3').classList.contains('is-keypad-active'), true);
    assert.equal(chipInputOf('p3').value, '-5');
    assert.equal(sumLine.textContent, '');
    assert.ok(dialog.querySelector('[data-chip-sum-status]'));

    // p3 ("-5") で1打鍵目 '2' → ± で "-2" に上書きし、▶ で p4 へ移動すると "-3" が自動入力される
    pressKey('2');
    assert.equal(chipInputOf('p3').value, '2');
    pressKey('sign');
    assert.equal(chipInputOf('p3').value, '-2');
    pressKey('next');
    assert.equal(chipInputOf('p4').value, '-3');
    assert.equal(sumLine.textContent, '');

    for (const inp of chipInputs) {
      assert.equal(inp.selectCallCount, 0);
    }

    // 確定で保存され、スコア帳フッターのチップ行に反映される
    pressKey('submit');
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('[data-action="open-chip-modal"][data-player-id="p2"]').textContent.trim(), '+5');
    assert.equal(root.querySelector('[data-action="open-chip-modal"][data-player-id="p3"]').textContent.trim(), '-2');
    assert.equal(root.querySelector('[data-action="open-chip-modal"][data-player-id="p4"]').textContent.trim(), '-3');
  });

  it('スタイルシートとUIコードから --vv-height 動的再配置が撤去され、44x44px・8px間隔・固定高さ・寸法不変ハイライトが定義されていることを検証する', () => {
    const jsSource = readFileSync(resolve(rootDir, 'src/ui/JanboApp.js'), 'utf8');
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');

    assert.equal(jsSource.includes('--vv-height'), false);
    assert.equal(jsSource.includes('visualViewport'), false);
    assert.equal(cssSource.includes('--vv-height'), false);

    // 旧「全対局通算平均着順」・旧対局タイトル・旧同日まとめ枠スタイルが完全に撤去されていること
    assert.equal(jsSource.includes('playerAverageRanks'), false);
    assert.equal(jsSource.includes('averageRankLimit'), false);
    assert.equal(jsSource.includes('session-title-input'), false);
    assert.equal(jsSource.includes('renderSessionRowHtml'), false);
    assert.equal(cssSource.includes('.avg-rank-'), false);
    assert.equal(cssSource.includes('.session-date-card'), false);
    assert.equal(cssSource.includes('.session-date-heading'), false);
    assert.equal(cssSource.includes('.flat-session-'), false);
    assert.equal(cssSource.includes('.session-rank-item'), false);

    // 00500 1対局1独立カード（上部対局日・下部左右2カラム・縦4行3列構成）が多重枠・縦罫線を持たず水平区切り線のみで幅360pxに収容されること
    const sessionCardBodyBlock = cssSource.match(/\.session-card-body\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionCardDateBlock = cssSource.match(/\.session-card-date\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionColsBlock = cssSource.match(/\.session-card-columns\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionLeftBlock = cssSource.match(/\.session-card-left\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionRightBlock = cssSource.match(/\.session-card-right\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionMembersBlock = cssSource.match(/\.session-card-members\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionGamesNumBlock = cssSource.match(/\.session-card-games-num\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionMetricsBlock = cssSource.match(/\.session-self-metrics\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionMetricRowBlock = cssSource.match(/\.session-self-metric-row\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionMetricValBlock = cssSource.match(/\.session-self-value\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionRanksBlock = cssSource.match(/\.session-self-ranks\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionRankCountBlock = cssSource.match(/\.session-rank-count\s*\{([^}]*)\}/)?.[1] ?? '';

    assert.match(sessionCardBodyBlock, /border:\s*none;/);
    assert.match(sessionCardDateBlock, /border-bottom:\s*1px\s+solid/);
    assert.match(sessionColsBlock, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/);
    assert.equal(/border-(?:left|right)\s*:/.test(sessionLeftBlock), false);
    assert.equal(/border-(?:left|right)\s*:/.test(sessionRightBlock), false);
    assert.equal(/border\s*:/.test(sessionMetricsBlock), false);
    assert.equal(/border\s*:/.test(sessionRanksBlock), false);
    assert.match(sessionMetricRowBlock, /border-top:\s*1px\s+solid/);
    assert.match(sessionRanksBlock, /border-top:\s*1px\s+solid/);
    assert.match(sessionRanksBlock, /grid-template-columns:\s*auto\s+minmax\(2ch,\s*1fr\)\s+auto;/);

    assert.match(sessionMembersBlock, /font-size:\s*14px;/);
    assert.match(sessionMembersBlock, /color:\s*var\(--fg\);/);
    assert.match(sessionGamesNumBlock, /font-size:\s*18px;/);
    assert.match(sessionGamesNumBlock, /font-weight:\s*800;/);
    assert.match(sessionMetricValBlock, /font-size:\s*18px;/);
    assert.match(sessionMetricValBlock, /font-weight:\s*800;/);
    assert.match(sessionMetricValBlock, /text-align:\s*right;/);
    const rankCountFont = Number(sessionRankCountBlock.match(/font-size:\s*(\d+)px;/)?.[1]);
    assert.ok(rankCountFont >= 15 && rankCountFont <= 16, '着順回数数値が15〜16pxであること');
    assert.match(sessionRankCountBlock, /text-align:\s*right;/);

    const sessionBodyPadX = Number(sessionCardBodyBlock.match(/padding:\s*\d+px\s+(\d+)px;/)?.[1]);
    const sessionColGap = Number(sessionColsBlock.match(/column-gap:\s*(\d+)px;/)?.[1]);
    const rightColMinW = Number(sessionRightBlock.match(/min-width:\s*(\d+)px;/)?.[1]);
    const cardInnerWidth360 = 360 - 12 * 2 - 1 * 2 - sessionBodyPadX * 2;
    const leftColWidth360 = cardInnerWidth360 - sessionColGap - rightColMinW;
    assert.ok(leftColWidth360 >= 180, '幅360pxでも左カラムに180px以上が確保され横はみ出ししない');

    const rowActionsBlock = cssSource.match(/\.flat-row-actions\s*\{([^}]*)\}/)?.[1] ?? '';
    const btnBlock = cssSource.match(/\.btn\s*\{([^}]*)\}/)?.[1] ?? '';
    const flatRowBtnBlock = cssSource.match(/\.btn\.flat-row-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(rowActionsBlock, /gap:\s*8px;/);
    assert.match(btnBlock, /min-height:\s*44px;/);
    assert.match(btnBlock, /min-width:\s*44px;/);
    const rowBtnPadX = Number(flatRowBtnBlock.match(/padding:\s*\d+px\s+(\d+)px/)?.[1]);
    const rowBtnFont = Number(flatRowBtnBlock.match(/font-size:\s*(\d+)px/)?.[1]);
    const ledgerInnerWidth360 = 360 - 12 * 2 - 1 * 2 - 14 * 2;
    const singleTwoCharBtnWidth = Math.max(44, rowBtnFont * 2 + rowBtnPadX * 2 + 2);
    const threeBtnsWidth = singleTwoCharBtnWidth * 3 + 8 * 2;
    const remainingNameWidth = ledgerInnerWidth360 - 8 - threeBtnsWidth;
    assert.ok(remainingNameWidth >= 120, '幅360pxで自分・改名・削除の3ボタン配置時も名前領域が120px以上確保される');

    // キーパッドボタン最小タップ領域 44x44px 以上・グリッド間隔 8px 以上・固定高さドック・寸法不変ハイライトの確認
    assert.match(cssSource, /\.numeric-keypad-grid\s*\{[^}]*gap:\s*8px;/);
    assert.match(cssSource, /\.inline-score-grid\s*\{[^}]*gap:\s*8px;/);
    assert.match(cssSource, /\.keypad-btn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
    assert.match(cssSource, /\.numeric-keypad-dock\s*\{[^}]*height:\s*calc\(220px/s);
    assert.match(cssSource, /\.inline-diff-status\s*\{[^}]*height:\s*20px;[^}]*min-height:\s*20px;[^}]*max-height:\s*20px;/s);
    assert.match(cssSource, /\.chip-sum-line\s*\{[^}]*height:\s*20px;[^}]*min-height:\s*20px;[^}]*max-height:\s*20px;/s);

    const activeRuleMatch = cssSource.match(/\.hundreds-wrap\.is-keypad-active[\s\S]*?\{([^}]*)\}/);
    assert.ok(activeRuleMatch);
    assert.equal(/border-width|padding|margin|height/.test(activeRuleMatch[1]), false);
    assert.equal(activeRuleMatch[1].includes('box-shadow'), true);

    // 幅360px・6人参加時のチップ入力ポップアップの幅収容・外寸44x44px・隣接8px間隔・1列目"変更後"収容の寸法計算整合検証
    const backdropBlock = cssSource.match(/\.modal-backdrop-keypad\s*\{([^}]*)\}/)?.[1] ?? '';
    const panelBlock = cssSource.match(/\.modal-panel\s*\{([^}]*)\}/)?.[1] ?? '';
    const chipPanelBlock = cssSource.match(/\.modal-panel-chip\s*\{([^}]*)\}/)?.[1] ?? '';
    const labelColBlock = cssSource.match(/\.chip-sheet-label-col,\s*\.chip-sheet-row-label\s*\{([^}]*)\}/)?.[1] ?? '';
    const editCellBlock = cssSource.match(/\.chip-sheet-edit-cell\s*\{([^}]*)\}/)?.[1] ?? '';
    const inputWrapBlock = cssSource.match(/\.chip-sheet-input-wrap\s*\{([^}]*)\}/)?.[1] ?? '';
    const chipInputBlock = cssSource.match(/\.chip-sheet-input\s*\{([^}]*)\}/)?.[1] ?? '';

    const backdropPadX = Number(backdropBlock.match(/padding:\s*\d+px\s+(\d+)px/)?.[1]);
    const panelBorder = Number(panelBlock.match(/border:\s*(\d+)px\s+solid/)?.[1]);
    const chipPanelPadX = Number(chipPanelBlock.match(/padding:\s*\d+px\s+(\d+)px/)?.[1]);
    const labelColWidth = Number(labelColBlock.match(/width:\s*(\d+)px/)?.[1]);
    const labelFontSize = Number(labelColBlock.match(/font-size:\s*(\d+)px/)?.[1]);
    const labelPadRight = Number(labelColBlock.match(/padding:\s*\d+px\s+(\d+)px\s+\d+px\s+0/)?.[1]);
    const editCellPadX = Number(editCellBlock.match(/padding:\s*\d+px\s+(\d+)px/)?.[1]);
    const wrapMinWidth = Number(inputWrapBlock.match(/min-width:\s*(\d+)px/)?.[1]);
    const wrapMinHeight = Number(inputWrapBlock.match(/min-height:\s*(\d+)px/)?.[1]);

    assert.match(chipInputBlock, /min-width:\s*0\s*;/);
    assert.equal(wrapMinWidth, 44);
    assert.equal(wrapMinHeight, 44);

    const viewportWidth = 360;
    const tableWidth = viewportWidth - backdropPadX * 2 - panelBorder * 2 - chipPanelPadX * 2;
    assert.equal(tableWidth, 348);

    const labelContentWidth = labelColWidth - labelPadRight;
    assert.ok(labelContentWidth >= labelFontSize * 3, '1列目に3文字見出し「変更後」が省略されず収まる');

    const memberColCount = 6;
    const perMemberColWidth = (tableWidth - labelColWidth) / memberColCount;
    const adjacentTapGap = editCellPadX * 2;
    const wrapOuterWidth = perMemberColWidth - adjacentTapGap;
    assert.equal(perMemberColWidth, 52);
    assert.equal(adjacentTapGap, 8);
    assert.equal(wrapOuterWidth, 44);
  });

  it('単一HTMLビルド成果物 index.html が外部依存なしで実行起動し、00500独立カードと00200の3区分精算を描画できることを検証する', () => {
    const html = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
    assert.equal(/<script[^>]+src\s*=/i.test(html), false);
    const scriptMatch = html.match(/<script id="janbo-app-bundle">\n([\s\S]*?)\n  <\/script>/);
    assert.ok(scriptMatch, '結合済みスクリプトタグが存在する');

    const doc = new FakeDocument();
    const appEl = doc.createElement('div');
    appEl.id = 'app';
    const modalEl = doc.createElement('div');
    modalEl.id = 'modal-root';
    const toastEl = doc.createElement('div');
    toastEl.id = 'toast-root';
    doc.body.appendChild(appEl);
    doc.body.appendChild(modalEl);
    doc.body.appendChild(toastEl);
    doc.readyState = 'complete';
    doc.getElementById = (id) => doc.body.querySelector(`#${id}`);

    const storage = new MemoryStorage();
    const win = {
      localStorage: storage,
      scrollY: 0,
      scrollTo() {},
      setTimeout: () => 1,
      clearTimeout() {},
    };
    const context = vm.createContext({
      window: win,
      document: doc,
      localStorage: storage,
      CSS: {
        escape(value) {
          return String(value).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
        },
      },
      navigator: {},
      FormData: globalThis.FormData,
    });

    vm.runInContext(scriptMatch[1], context);

    assert.equal(appEl.querySelectorAll('.card.session-card').length, 1);
    appEl.querySelector('[data-action="open-session"]').click();
    appEl.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.deepEqual(
      appEl.querySelectorAll('[data-settlement-card]').map((el) => el.dataset.settlementCard),
      ['total', 'score', 'fee']
    );
  });

  it('00100のスコア表下のみに符計算・役一覧ボタンを表示して各モーダル操作でき、00400等の他画面には表示されず、トップへ戻るボタンで先頭へスクロールできることを検証する', () => {
    const { root, modalRoot } = mountTestApp();

    // 00500（対局一覧）・00400（設定）・00600（通算成績）・00700（通算詳細）には [data-score-guide-actions] が配置されないこと
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('.header-actions [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('[data-ranking-desktop-table] [data-action="open-player-detail"][data-player-id="p1"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('header [data-action="switch-screen"][data-screen="00600"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]').click();

    // 対局を開き、00100のスコア表(.score-card)の直下に符計算・役一覧ボタンが配置され、00200（精算）では非表示であること
    root.querySelector('[data-action="open-session"][data-session-id="sess-sample-1"]').click();
    const mainChildren = root.querySelector('#main-content').children;
    assert.equal(mainChildren[0].classList.contains('score-card'), true);
    assert.equal(mainChildren[1].hasAttribute('data-score-guide-actions'), true);
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);

    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    assert.ok(root.querySelector('[data-score-guide-actions]'));

    // 符計算モーダルを開き、子の点数・親の点数・符の数え方タブを切り替えられること
    root.querySelector('[data-action="open-fu-guide"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '符計算・点数表');
    assert.ok(modalRoot.querySelector('[data-fu-score-table="child"]'));
    assert.equal(modalRoot.textContent.includes('3900'), true);
    assert.equal(modalRoot.textContent.includes('1000/2000'), true);

    modalRoot.querySelector('[data-action="switch-fu-tab"][data-fu-tab="dealer"]').click();
    assert.ok(modalRoot.querySelector('[data-fu-score-table="dealer"]'));
    assert.equal(modalRoot.textContent.includes('5800'), true);
    assert.equal(modalRoot.textContent.includes('2000全'), true);

    modalRoot.querySelector('[data-action="switch-fu-tab"][data-fu-tab="fu"]').click();
    assert.ok(modalRoot.querySelector('[data-fu-rule-list]'));
    assert.equal(modalRoot.textContent.includes('基本符'), true);
    assert.equal(modalRoot.textContent.includes('+20符'), true);

    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);

    // 役一覧モーダルを開き、飜数フィルタで絞り込みできること
    root.querySelector('[data-action="open-yaku-guide"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '役一覧');
    const allCount = modalRoot.querySelectorAll('[data-yaku-item]').length;
    assert.ok(allCount > 20);
    assert.equal(modalRoot.textContent.includes('立直（リーチ）'), true);
    assert.equal(modalRoot.textContent.includes('国士無双'), true);

    modalRoot.querySelector('[data-action="filter-yaku-han"][data-yaku-group="yakuman"]').click();
    const yakumanCount = modalRoot.querySelectorAll('[data-yaku-item]').length;
    assert.ok(yakumanCount > 0 && yakumanCount < allCount);
    assert.equal(modalRoot.textContent.includes('国士無双'), true);
    assert.equal(modalRoot.textContent.includes('立直（リーチ）'), false);

    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);

    // トップへ戻るボタン押下でスクロール位置が 0 に戻ること
    globalThis.window.scrollY = 480;
    const scrollTopBtn = root.querySelector('[data-action="scroll-to-top"]');
    assert.ok(scrollTopBtn);
    scrollTopBtn.click();
    assert.equal(globalThis.window.scrollY, 0);
  });
});

/**
 * 通算成績・ランキング画面（`00600`）およびプレイヤー通算詳細画面（`00700`）検証用の複数対局データを投入する。
 * 前年・先月・今月の3期間、複数計算ルール（トビON/OFF、同点折半/席順優先）、5人回し抜け番、チップ・立替場代網羅データを作成する。
 * @param {JanboStore} store 初期データ投入先ストア
 */
function seedMultiSessionStatsData(store) {
  store.initializeEmpty({ confirmed: true });
  store.addPlayer({ id: 'p6', name: '伊藤' });

  // 1. 2025-12-20（前年 / 定番ワンスリー: 同点折半・トビON 10pt）
  store.createSession({
    id: 's-2025',
    date: '2025-12-20',
    ruleId: 'rule-one-three',
    playerIds: ['p1', 'p2', 'p3', 'p4'],
    rate: 50,
    chipPrice: 200,
  });
  store.addHalfGame('s-2025', {
    id: 'g-2025-1',
    entries: [
      { playerId: 'p1', seatOrder: 0, rawScore: 45000 },
      { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
      { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
      { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
    ],
  });

  // 2. 2026-04-10（先月 / Mリーグルール: 同点折半・トビOFF / 5人回し p5抜け番0戦）
  store.createSession({
    id: 's-2026-04',
    date: '2026-04-10',
    ruleId: 'rule-mleague',
    playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    rate: 50,
    chipPrice: 200,
  });
  store.addHalfGame('s-2026-04', {
    id: 'g-2026-04-1',
    entries: [
      { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
      { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
      { playerId: 'p3', seatOrder: 2, rawScore: 32000 },
      { playerId: 'p4', seatOrder: 3, rawScore: -2000 },
    ],
  });
  store.updateSessionChips('s-2026-04', { p1: 3, p2: -1, p3: -2, p4: 0, p5: 0 });
  store.updateSessionFeePayment('s-2026-04', 'p1', 4000);

  // 3. 2026-05-08（今月 / 定番ゴットー: 席順優先・トビON 10pt / p1, p2, p3, p5参加・p4不参加）
  store.createSession({
    id: 's-2026-05',
    date: '2026-05-08',
    ruleId: 'rule-gotto',
    playerIds: ['p1', 'p2', 'p3', 'p5'],
    rate: 50,
    chipPrice: 200,
  });
  store.addHalfGame('s-2026-05', {
    id: 'g-2026-05-1',
    entries: [
      { playerId: 'p2', seatOrder: 0, rawScore: 38000 },
      { playerId: 'p1', seatOrder: 1, rawScore: 38000 },
      { playerId: 'p3', seatOrder: 2, rawScore: 26000 },
      { playerId: 'p5', seatOrder: 3, rawScore: -2000, bustedBy: 'p2' },
    ],
  });
}

describe('UI検証: 第1階層共通ヘッダー切替・単一h1・設定画面(00400)戻り先連動・導線集約 (SCN-MJA-008)', () => {
  it('00500と00600の共通ヘッダー切替、00400の直前第1階層画面への戻り連動、第2階層での設定ボタン非配置、および全画面単一h1を検証する', () => {
    const { root } = mountTestApp(seedMultiSessionStatsData, { referenceDate: '2026-05-15' });

    // 1. 00500（対局一覧）初期表示: 単一h1、第1階層タブ、＋新規対局(.btn-primary 1個)、設定ボタン
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);
    const tab00500 = root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]');
    const tab00600 = root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]');
    assert.ok(tab00500);
    assert.ok(tab00600);
    assert.equal(tab00500.getAttribute('aria-current'), 'page');
    assert.equal(tab00600.getAttribute('aria-current'), null);

    // 2. 00500 から 00400（設定）を開くと戻りボタンが「← 対局一覧」(00500) になる
    root.querySelector('.header-actions [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelector('h1').textContent, '設定・台帳管理');
    const backTo00500 = root.querySelector('header [data-action="switch-screen"]');
    assert.equal(backTo00500.dataset.screen, '00500');
    assert.equal(backTo00500.textContent.trim(), '← 対局一覧');
    backTo00500.click();
    assert.ok(root.querySelector('[data-action="open-new-session"]'));

    // 3. 第1階層タブで 00600（通算成績）へ切替: 単一h1、＋新規対局なし、.btn-primary 0個、設定ボタンあり
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelectorAll('.btn-primary').length, 0);
    assert.equal(root.querySelector('[data-action="open-new-session"]'), null);
    assert.equal(
      root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').getAttribute('aria-current'),
      'page'
    );
    assert.ok(root.querySelector('[data-ranking-list-card]'));

    // 4. 00600 から 00400（設定）を開くと戻りボタンが「← 通算成績」(00600) に連動し、クリックで 00600 に復帰する
    root.querySelector('.header-actions [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    const backTo00600 = root.querySelector('header [data-action="switch-screen"]');
    assert.equal(backTo00600.dataset.screen, '00600');
    assert.equal(backTo00600.textContent.trim(), '← 通算成績');
    backTo00600.click();
    assert.ok(root.querySelector('[data-ranking-list-card]'));

    // 5. 00600 から 00700（プレイヤー通算詳細）へ遷移: 単一h1、設定ボタン非配置、← 通算成績で 00600 へ戻る
    root.querySelector('[data-ranking-desktop-table] [data-action="open-player-detail"][data-player-id="p2"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelectorAll('.btn-primary').length, 0);
    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, 'ふじ');
    assert.equal(root.querySelector('header [data-screen="00400"]'), null);
    const backFromDetail = root.querySelector('header [data-action="switch-screen"][data-screen="00600"]');
    assert.ok(backFromDetail);
    assert.equal(backFromDetail.textContent.trim(), '← 通算成績');
    backFromDetail.click();
    assert.ok(root.querySelector('[data-ranking-list-card]'));
  });
});

describe('UI検証: 通算成績・ランキング画面(00600)の絞り込み・規定半荘数・7指標切替・タイブレーク・逆転エラー抑止 (SCN-MJA-010)', () => {
  it('初期実質収支ランキング・自分識別併記・7指標すべてへの切替と同値タイブレーク整列を検証する', () => {
    const { root } = mountTestApp(seedMultiSessionStatsData, { referenceDate: '2026-05-15' });
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();

    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 3対局 / 5人');

    const getDesktopRows = () => root.querySelectorAll('[data-ranking-desktop-table] tbody tr');
    const snapshotRanking = () =>
      getDesktopRows().map((tr) => ({
        playerId: tr.dataset.rankingRow,
        rank: tr.querySelector('[data-ranking-rank]').textContent.trim(),
        label: tr.querySelector('.player-label-wrap').textContent.trim(),
        netProfit: tr.querySelector('[data-ranking-cell="netProfit"]').textContent.trim(),
        totalPoints: tr.querySelector('[data-ranking-cell="totalPoints"]').textContent.trim(),
        averageRank: tr.querySelector('[data-ranking-cell="averageRank"]').textContent.trim(),
        topRate: tr.querySelector('[data-ranking-cell="topRate"]').textContent.trim(),
        rentaiRate: tr.querySelector('[data-ranking-cell="rentaiRate"]').textContent.trim(),
        lastAvoidanceRate: tr.querySelector('[data-ranking-cell="lastAvoidanceRate"]').textContent.trim(),
        gamesPlayed: tr.querySelector('[data-ranking-cell="gamesPlayed"]').textContent.trim(),
      }));

    // 初期指標: 実質収支（降順）、未参加の伊藤(p6)は0戦のため規定1戦以上で除外される
    assert.deepEqual(snapshotRanking(), [
      {
        playerId: 'p1',
        rank: '1位',
        label: '祥吾（自分）',
        netProfit: '+5,250円',
        totalPoints: '+113pt',
        averageRank: '1.50',
        topRate: '66.7%',
        rentaiRate: '100.0%',
        lastAvoidanceRate: '100.0%',
        gamesPlayed: '3戦',
      },
      {
        playerId: 'p2',
        rank: '2位',
        label: 'ふじ',
        netProfit: '+3,200円',
        totalPoints: '+88pt',
        averageRank: '1.50',
        topRate: '66.7%',
        rentaiRate: '100.0%',
        lastAvoidanceRate: '100.0%',
        gamesPlayed: '3戦',
      },
      {
        playerId: 'p5',
        rank: '3位',
        label: '黒瀬',
        netProfit: '-2,600円',
        totalPoints: '-52pt',
        averageRank: '4.00',
        topRate: '0.0%',
        rentaiRate: '0.0%',
        lastAvoidanceRate: '0.0%',
        gamesPlayed: '1戦',
      },
      {
        playerId: 'p3',
        rank: '4位',
        label: '亀井',
        netProfit: '-3,250円',
        totalPoints: '-37pt',
        averageRank: '3.00',
        topRate: '0.0%',
        rentaiRate: '0.0%',
        lastAvoidanceRate: '100.0%',
        gamesPlayed: '3戦',
      },
      {
        playerId: 'p4',
        rank: '5位',
        label: '恵一',
        netProfit: '-6,600円',
        totalPoints: '-112pt',
        averageRank: '4.00',
        topRate: '0.0%',
        rentaiRate: '0.0%',
        lastAvoidanceRate: '0.0%',
        gamesPlayed: '2戦',
      },
    ]);

    // トーンクラス検証: 損益正数は tone-positive、負数は tone-negative、0.0% の百分率は非損益1戦以上のため tone-positive
    const p5Row = root.querySelector('[data-ranking-row="p5"]');
    assert.equal(p5Row.querySelector('[data-ranking-cell="netProfit"]').classList.contains('tone-negative'), true);
    assert.equal(p5Row.querySelector('[data-ranking-cell="topRate"]').classList.contains('tone-positive'), true);
    const p1Row = root.querySelector('[data-ranking-row="p1"]');
    assert.equal(p1Row.querySelector('[data-ranking-cell="netProfit"]').classList.contains('tone-positive'), true);

    // モバイルカードリスト側にも同順位・主指標値が表示されていること
    const mobileCards = root.querySelectorAll('[data-ranking-mobile-list] [data-ranking-card]');
    assert.equal(mobileCards.length, 5);
    assert.equal(mobileCards[0].querySelector('[data-ranking-primary-value]').textContent, '実質収支 +5,250円');

    // 7指標すべての切替と決定論的同値タイブレークの検証
    // 合計pt: p3(-37pt) が p5(-52pt) より上位の3位へ入れ替わる
    root.querySelector('[data-action="select-ranking-metric"][data-metric="totalPoints"]').click();
    assert.deepEqual(
      snapshotRanking().map((r) => `${r.rank}:${r.playerId}`),
      ['1位:p1', '2位:p2', '3位:p3', '4位:p5', '5位:p4']
    );

    // 平均着順（昇順）: p1(1.50) と p2(1.50) が同値1位（合計pt +113 > +88 で p1→p2）、p5(4.00, -52pt) と p4(4.00, -112pt) が同値4位（合計pt -52 > -112 で p5→p4）
    root.querySelector('[data-action="select-ranking-metric"][data-metric="averageRank"]').click();
    assert.deepEqual(
      snapshotRanking().map((r) => `${r.rank}:${r.playerId}`),
      ['1位:p1', '1位:p2', '3位:p3', '4位:p5', '4位:p4']
    );

    // トップ率: p1(66.7%)・p2(66.7%) 同値1位、p3・p5・p4 が全員 0.0% 同値3位（合計pt -37 > -52 > -112 で p3→p5→p4）
    root.querySelector('[data-action="select-ranking-metric"][data-metric="topRate"]').click();
    assert.deepEqual(
      snapshotRanking().map((r) => `${r.rank}:${r.playerId}`),
      ['1位:p1', '1位:p2', '3位:p3', '3位:p5', '3位:p4']
    );

    // 連対率: p1(100.0%)・p2(100.0%) 同値1位、p3・p5・p4(0.0%) 同値3位
    root.querySelector('[data-action="select-ranking-metric"][data-metric="rentaiRate"]').click();
    assert.deepEqual(
      snapshotRanking().map((r) => `${r.rank}:${r.playerId}`),
      ['1位:p1', '1位:p2', '3位:p3', '3位:p5', '3位:p4']
    );

    // ラス回避率: p1・p2・p3 が 100.0% 同値1位（合計pt +113 > +88 > -37）、p5・p4 が 0.0% 同値4位（合計pt -52 > -112）
    root.querySelector('[data-action="select-ranking-metric"][data-metric="lastAvoidanceRate"]').click();
    assert.deepEqual(
      snapshotRanking().map((r) => `${r.rank}:${r.playerId}`),
      ['1位:p1', '1位:p2', '1位:p3', '4位:p5', '4位:p4']
    );

    // 参加半荘数: p1・p2・p3 が 3戦 同値1位、p4 が 2戦 4位、p5 が 1戦 5位
    root.querySelector('[data-action="select-ranking-metric"][data-metric="gamesPlayed"]').click();
    assert.deepEqual(
      snapshotRanking().map((r) => `${r.rank}:${r.playerId}`),
      ['1位:p1', '1位:p2', '1位:p3', '4位:p4', '5位:p5']
    );
  });

  it('期間5種・計算ルール・100人規模同卓メンバー検索・規定半荘数0人案内・期間指定逆転エラー時の集計描画抑止を検証する', () => {
    const { root, doc } = mountTestApp(
      (store) => {
        seedMultiSessionStatsData(store);
        for (let i = 7; i <= 110; i += 1) {
          store.addPlayer({ id: `p${i}`, name: `テスト会員${i}` });
        }
      },
      { referenceDate: '2026-05-15' }
    );
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();

    const changeSelect = (selector, val) => {
      const el = root.querySelector(selector);
      el.value = val;
      el.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    };

    // 1. 期間「今月」(2026-05): s-2026-05 のみ抽出（対象 1対局 / 4人: p2, p1, p3, p5）
    changeSelect('#stats-filter-period', 'thisMonth');
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 1対局 / 4人');
    assert.deepEqual(
      root.querySelectorAll('[data-ranking-desktop-table] tbody tr').map((tr) => tr.dataset.rankingRow),
      ['p2', 'p1', 'p3', 'p5']
    );

    // 2. 期間「先月」(2026-04): s-2026-04 のみ抽出（p5は抜け番0戦のため除外され 4人: p1, p2, p3, p4）
    changeSelect('#stats-filter-period', 'lastMonth');
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 1対局 / 4人');
    assert.deepEqual(
      root.querySelectorAll('[data-ranking-desktop-table] tbody tr').map((tr) => tr.dataset.rankingRow),
      ['p1', 'p2', 'p3', 'p4']
    );

    // 3. 期間「今年」(2026): s-2026-04 と s-2026-05 の 2対局 / 5人
    changeSelect('#stats-filter-period', 'thisYear');
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 2対局 / 5人');

    // 4. 計算ルール絞り込み: Mリーグルール指定で 1対局 / 4人
    changeSelect('#stats-filter-rule', 'rule-mleague');
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 1対局 / 4人');
    changeSelect('#stats-filter-rule', '');

    // 5. 100人以上登録時の同卓メンバー検索（空欄時は直近対局優先上限8人、検索時はフォーカス維持で部分一致上限12件）
    const candidateBtnsInitial = root.querySelectorAll('[data-stats-candidate-area] [data-action="toggle-stats-participant"]');
    assert.equal(candidateBtnsInitial.length, 8);

    const searchInput = root.querySelector('#stats-member-search');
    searchInput.focus();
    searchInput.value = 'テスト会員10';
    searchInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(doc.activeElement, searchInput, '検索入力中もフォーカスが維持される');
    const searchedCandidates = root.querySelectorAll('[data-stats-candidate-area] [data-action="toggle-stats-participant"]');
    assert.ok(searchedCandidates.length > 0 && searchedCandidates.length <= 12);

    root.querySelector('[data-action="clear-stats-member-search"]').click();
    assert.equal(searchInput.value, '');

    // 同卓参加メンバーに p4 と p5 の両方を指定（今年の対局のうち両方参加しているのは s-2026-04 のみ）
    root.querySelector('[data-stats-candidate-area] [data-action="toggle-stats-participant"][data-player-id="p4"]').click();
    root.querySelector('[data-stats-candidate-area] [data-action="toggle-stats-participant"][data-player-id="p5"]').click();
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 1対局 / 4人');

    // 6. 規定半荘数を「5戦以上」へ変更すると該当0人となり、空状態案内が表示される
    changeSelect('#stats-filter-min-games', '5');
    assert.ok(root.querySelector('[data-ranking-empty]'));
    assert.equal(root.querySelector('[data-ranking-desktop-table]'), null);

    // 「条件をリセット」で全条件と規定半荘数が初期値へ戻る
    root.querySelector('[data-action="reset-stats-filter"]').click();
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 3対局 / 5人');

    // 7. 期間指定で開始日 > 終了日の逆転時は検証エラーを表示してランキング描画を抑止する
    changeSelect('#stats-filter-period', 'custom');
    const startInput = root.querySelector('#stats-filter-start-date');
    const endInput = root.querySelector('#stats-filter-end-date');
    assert.ok(startInput && endInput);

    startInput.value = '2026-05-20';
    startInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    root.querySelector('#stats-filter-end-date').value = '2026-05-01';
    root.querySelector('#stats-filter-end-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));

    const errorBanner = root.querySelector('[data-stats-filter-error]');
    assert.ok(errorBanner);
    assert.equal(errorBanner.getAttribute('role'), 'alert');
    assert.match(errorBanner.textContent, /開始日が終了日より後/);
    assert.equal(root.querySelector('[data-ranking-list-card]'), null, '逆転エラー時は集計一覧の描画を抑止する');

    // 終了日を 2026-05-31 に修正するとエラーが解消して集計一覧が再描画される
    root.querySelector('#stats-filter-end-date').value = '2026-05-31';
    root.querySelector('#stats-filter-end-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(root.querySelector('[data-stats-filter-error]'), null);
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 0対局 / 0人');
    assert.ok(root.querySelector('[data-ranking-empty]'));
  });
});

describe('UI検証: プレイヤー通算詳細画面(00700)のサマリー・SVGグラフ2種・月別集計・相手別同卓成績・相手切替 (SCN-MJA-011)', () => {
  it('サマリー全項目・SVG着順分布/累積推移切替・月別0戦月「—」表示・抜け番除外の相手別同卓成績と相手切替・0件空状態・逆転エラー抑止を検証する', () => {
    const { root } = mountTestApp(seedMultiSessionStatsData, { referenceDate: '2026-05-15' });
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();

    // 1. 自分プレイヤー 祥吾(p1) の詳細画面へ遷移して全サマリー項目・トーンを突合
    root.querySelector('[data-ranking-desktop-table] [data-action="open-player-detail"][data-player-id="p1"]').click();
    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, '祥吾（自分）');
    assert.equal(root.querySelector('#stats-filter-min-games'), null, '00700には規定半荘数フィルタを表示しない');

    const fieldText = (key) => root.querySelector(`[data-summary-field="${key}"]`).textContent.trim();
    const fieldHasTone = (key, tone) =>
      root.querySelector(`[data-summary-field="${key}"]`).classList.contains(`tone-${tone}`);

    assert.equal(fieldText('sessionsPlayed'), '3対局');
    assert.equal(fieldHasTone('sessionsPlayed', 'positive'), true);
    assert.equal(fieldText('gamesPlayed'), '3戦');
    assert.equal(fieldHasTone('gamesPlayed', 'positive'), true);
    assert.equal(fieldText('netProfit'), '+5,250円');
    assert.equal(fieldHasTone('netProfit', 'positive'), true);
    assert.equal(fieldText('totalPoints'), '+113pt');
    assert.equal(fieldHasTone('totalPoints', 'positive'), true);
    assert.equal(fieldText('pointMoney'), '+5,650円');
    assert.equal(fieldText('chipMoney'), '+600円');
    assert.equal(fieldText('feeShare'), '1,000円');
    assert.equal(fieldHasTone('feeShare', 'positive'), true);
    assert.equal(fieldText('totalChips'), '+3枚');
    assert.equal(fieldText('averageRank'), '1.50');
    assert.equal(fieldHasTone('averageRank', 'positive'), true);
    assert.equal(fieldText('topRate'), '66.7%');
    assert.equal(fieldText('rentaiRate'), '100.0%');
    assert.equal(fieldText('lastAvoidanceRate'), '100.0%');
    assert.equal(fieldText('tobiCount'), '0回');
    assert.equal(fieldHasTone('tobiCount', 'zero'), true);
    assert.equal(fieldText('tobiRate'), '0.0%');
    assert.equal(fieldHasTone('tobiRate', 'positive'), true);
    assert.equal(fieldText('highestRawScore'), '45,000');
    assert.equal(fieldHasTone('highestRawScore', 'positive'), true);

    assert.equal(root.querySelector('[data-summary-rank-count="1"]').textContent, '2回');
    assert.equal(root.querySelector('[data-summary-rank-share="1"]').textContent, '(66.7%)');
    assert.equal(root.querySelector('[data-summary-rank-count="2"]').textContent, '1回');
    assert.equal(root.querySelector('[data-summary-rank-share="2"]').textContent, '(33.3%)');
    assert.equal(root.querySelector('[data-summary-rank-count="3"]').textContent, '0回');
    assert.equal(root.querySelector('[data-summary-rank-count="3"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-summary-rank-share="3"]').textContent, '(0.0%)');
    assert.equal(root.querySelector('[data-summary-rank-share="3"]').classList.contains('tone-positive'), true);

    // 2. 外部依存ゼロのSVG着順分布グラフとSVG累積推移切替折れ線グラフの検証
    const rankSvg = root.querySelector('svg[data-rank-dist-svg]');
    assert.ok(rankSvg);
    assert.ok(rankSvg.querySelector('[data-rank-bar="1"]'));
    assert.ok(rankSvg.querySelector('[data-rank-bar="2"]'));
    assert.equal(rankSvg.querySelector('[data-rank-bar="3"]'), null);
    assert.equal(rankSvg.querySelector('[data-rank-chart-value="1"]').textContent, '2回 (66.7%)');
    assert.equal(rankSvg.querySelector('[data-rank-chart-value="3"]').textContent, '0回 (0.0%)');

    const trendSvgProfit = root.querySelector('svg[data-trend-line-svg]');
    assert.ok(trendSvgProfit);
    assert.equal(root.querySelector('[data-trend-point-count]').textContent, '対象 3対局');
    assert.equal(root.querySelector('[data-trend-current-value]').textContent, '+5,250円');
    assert.equal(trendSvgProfit.querySelectorAll('circle[data-trend-dot]').length, 3);
    assert.ok(trendSvgProfit.querySelector('polyline[data-trend-polyline]'));

    // 累積合計ptへ切替えるとSVG折れ線と現在値が +113pt に切り替わる
    root.querySelector('[data-action="select-trend-metric"][data-metric="totalPoints"]').click();
    assert.equal(root.querySelector('[data-trend-current-value]').textContent, '+113pt');
    assert.equal(root.querySelector('svg[data-trend-line-svg]').querySelectorAll('circle[data-trend-dot]').length, 3);

    // 3. 月別集計一覧（新しい年月順: 2026-05 -> 2026-04 -> 2025-12）の検証
    const monthlyRows = root.querySelectorAll('[data-monthly-desktop-table] tbody tr');
    assert.deepEqual(
      monthlyRows.map((tr) => tr.dataset.monthlyRow),
      ['2026-05', '2026-04', '2025-12']
    );

    // 4. 対戦相手別同卓成績一覧（同卓半荘数降順 -> 直接pt差降順: p3[3戦,+150pt] -> p2[3戦,+25pt] -> p4[2戦] -> p5[1戦]）
    const oppRows = root.querySelectorAll('[data-opponent-desktop-table] tbody tr');
    assert.deepEqual(
      oppRows.map((tr) => tr.dataset.opponentRow),
      ['p3', 'p2', 'p4', 'p5']
    );
    // p2との同卓: 3戦、同点折半の同着(g-2026-04-1)は先着に含めず先着1回 (33.3%)、直接pt差 +25pt
    const p2OppRow = root.querySelector('[data-opponent-row="p2"]');
    assert.equal(p2OppRow.querySelector('[data-opp-games]').textContent, '3戦');
    assert.equal(p2OppRow.querySelector('[data-opp-avg]').textContent, '1.50');
    assert.equal(p2OppRow.querySelector('[data-opp-points]').textContent, '+113pt');
    assert.equal(p2OppRow.querySelector('[data-opp-diff]').textContent, '+25pt');
    assert.equal(p2OppRow.querySelector('[data-opp-ahead-count]').textContent, '1回');
    assert.equal(p2OppRow.querySelector('[data-opp-ahead-rate]').textContent, '33.3%');
    // p5との同卓: s-2026-04(抜け番)が除外され 1戦のみ計上
    assert.equal(root.querySelector('[data-opponent-row="p5"] [data-opp-games]').textContent, '1戦');

    // 5. 相手行クリックによる表示対象プレイヤー切替: p4(恵一: トビOFFでのマイナス素点はトビ0回) → p5(黒瀬: トビONでのマイナス素点でトビ1回、2026-04抜け番0戦月「—」、抜け番p4との同卓除外)
    root.querySelector('[data-opponent-desktop-table] [data-action="switch-detail-player"][data-player-id="p4"]').click();
    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, '恵一');
    assert.equal(fieldText('tobiCount'), '0回');
    assert.equal(fieldText('tobiRate'), '0.0%');
    // 恵一から見た祥吾には「（自分）」テキスト識別が併記される
    assert.equal(root.querySelector('[data-opponent-row="p1"] .player-label-wrap').textContent.trim(), '祥吾（自分）');

    // 続けて祥吾へ戻し、黒瀬(p5)へ相手切替
    root.querySelector('[data-opponent-mobile-list] [data-action="switch-detail-player"][data-player-id="p1"]').click();
    root.querySelector('[data-opponent-desktop-table] [data-action="switch-detail-player"][data-player-id="p5"]').click();
    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, '黒瀬');
    assert.equal(fieldText('sessionsPlayed'), '2対局');
    assert.equal(fieldText('gamesPlayed'), '1戦');
    assert.equal(fieldText('tobiCount'), '1回');
    assert.equal(fieldHasTone('tobiCount', 'positive'), true);
    assert.equal(fieldText('tobiRate'), '100.0%');
    assert.equal(fieldText('highestRawScore'), '-2,000');
    assert.equal(fieldHasTone('highestRawScore', 'negative'), true);

    // 黒瀬(p5)の月別集計: 2026-04 は参加1対局・0戦のため平均着順が「—」かつ補助文字色 tone-zero
    const p5AprilRow = root.querySelector('[data-monthly-row="2026-04"]');
    assert.equal(p5AprilRow.querySelector('[data-monthly-sessions]').textContent, '1対局');
    assert.equal(p5AprilRow.querySelector('[data-monthly-games]').textContent, '0戦');
    assert.equal(p5AprilRow.querySelector('[data-monthly-games]').classList.contains('tone-zero'), true);
    assert.equal(p5AprilRow.querySelector('[data-monthly-avg]').textContent, '—');
    assert.equal(p5AprilRow.querySelector('[data-monthly-avg]').classList.contains('tone-zero'), true);

    // 黒瀬(p5)の対戦相手一覧には、s-2026-04で抜け番すれ違いだった恵一(p4)が含まれず、直接pt差降順 (-43pt > -65pt > -100pt) で p3 -> p1 -> p2 と整列される
    assert.equal(root.querySelector('[data-opponent-row="p4"]'), null);
    assert.deepEqual(
      root.querySelectorAll('[data-opponent-desktop-table] tbody tr').map((tr) => tr.dataset.opponentRow),
      ['p3', 'p1', 'p2']
    );
    assert.equal(root.querySelector('[data-opponent-row="p3"] [data-opp-diff]').textContent, '-43pt');
    assert.equal(root.querySelector('[data-opponent-row="p1"] [data-opp-diff]').textContent, '-65pt');
    assert.equal(root.querySelector('[data-opponent-row="p2"] [data-opp-diff]').textContent, '-100pt');

    // 6. 00700上で期間を「先月」(2026-04) に変更すると、黒瀬(p5)は参加1対局・0戦となり着順グラフ・相手別が空案内、サマリー平均着順・率・最高素点が「—」(tone-zero)になる
    const periodSelect = root.querySelector('#stats-filter-period');
    periodSelect.value = 'lastMonth';
    periodSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(fieldText('sessionsPlayed'), '1対局');
    assert.equal(fieldText('gamesPlayed'), '0戦');
    assert.equal(fieldHasTone('gamesPlayed', 'zero'), true);
    assert.equal(fieldText('averageRank'), '—');
    assert.equal(fieldHasTone('averageRank', 'zero'), true);
    assert.equal(fieldText('topRate'), '—');
    assert.equal(fieldHasTone('topRate', 'zero'), true);
    assert.equal(fieldText('tobiRate'), '—');
    assert.equal(fieldHasTone('tobiRate', 'zero'), true);
    assert.equal(fieldText('highestRawScore'), '—');
    assert.equal(fieldHasTone('highestRawScore', 'zero'), true);
    assert.ok(root.querySelector('[data-rank-chart-empty]'));
    assert.ok(root.querySelector('[data-opponent-empty]'));
    // 1対局のデータ点での折れ線グラフ（単一点プロット）
    assert.equal(root.querySelectorAll('svg[data-trend-line-svg] circle[data-trend-dot]').length, 1);

    // さらに 00700 上で計算ルールを「定番ワンスリー」（2026-04には0件）にすると 0対局・0戦となり全4領域すべてが空状態案内になる
    const ruleSelect = root.querySelector('#stats-filter-rule');
    ruleSelect.value = 'rule-one-three';
    ruleSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(fieldText('sessionsPlayed'), '0対局');
    assert.ok(root.querySelector('[data-rank-chart-empty]'));
    assert.ok(root.querySelector('[data-trend-chart-empty]'));
    assert.ok(root.querySelector('[data-monthly-empty]'));
    assert.ok(root.querySelector('[data-opponent-empty]'));

    // 7. 00700 上での期間指定逆転エラー時も全集計・グラフカードの描画を抑止する
    root.querySelector('#stats-filter-period').value = 'custom';
    root.querySelector('#stats-filter-period').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    root.querySelector('#stats-filter-start-date').value = '2026-06-10';
    root.querySelector('#stats-filter-start-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    root.querySelector('#stats-filter-end-date').value = '2026-06-01';
    root.querySelector('#stats-filter-end-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.ok(root.querySelector('[data-stats-filter-error]'));
    assert.equal(root.querySelector('[data-career-summary-card]'), null);
    assert.equal(root.querySelector('[data-rank-chart-card]'), null);
    assert.equal(root.querySelector('[data-trend-chart-card]'), null);
    assert.equal(root.querySelector('[data-monthly-stats-card]'), null);
    assert.equal(root.querySelector('[data-opponent-stats-card]'), null);

    // 00700 上で期間を「今月」に変更して「← 通算成績」で 00600 へ戻ると、変更後の条件が 00600 に引き継がれている
    root.querySelector('#stats-filter-rule').value = '';
    root.querySelector('#stats-filter-rule').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    root.querySelector('#stats-filter-period').value = 'thisMonth';
    root.querySelector('#stats-filter-period').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    root.querySelector('header [data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelector('#stats-filter-period').value, 'thisMonth');
    assert.equal(root.querySelector('[data-ranking-meta]').textContent, '対象 1対局 / 4人');
  });

  it('00600・00700のレスポンシブ一覧・タップ領域44x44px・間隔8px以上・入力16px以上・tabular-nums・prefers-reduced-motionを検証する', () => {
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');

    // 入力要素 16px 以上・44px 以上
    const inputRule = cssSource.match(/(?:\r?\n){2}input,\s*select,\s*textarea\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(inputRule, /font-size:\s*16px;/);
    assert.match(inputRule, /min-height:\s*44px;/);

    // 数値 tabular-nums と prefers-reduced-motion
    assert.match(cssSource, /\.num\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/);
    assert.match(cssSource, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

    // < 768px カードリストと >= 768px 左端固定テーブル (.sticky-col) のレスポンシブ切替
    assert.match(cssSource, /\.desktop-table-wrap\s*\{\s*display:\s*none;\s*\}/);
    assert.match(cssSource, /\.mobile-breakdown-list\s*\{\s*display:\s*flex;\s*\}/);
    assert.match(cssSource, /@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*?\.desktop-table-wrap\s*\{\s*display:\s*block;/);
    assert.match(cssSource, /\.sticky-col\s*\{[^}]*position:\s*sticky;[^}]*left:\s*0;/s);

    // ランキング・相手別テーブルの行リンクボタンとモバイルカードボタンの 44x44px 以上 & 上下隣接間隔 8px 以上 (4px + 1px border + 4px = 9px)
    const tableLinkBlock = cssSource.match(/\.table-row-link-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(tableLinkBlock, /min-height:\s*44px;/);
    assert.match(tableLinkBlock, /min-width:\s*44px;/);
    const stickyActionBlock = cssSource.match(/\.data-table\s+th\.sticky-action-cell\s*\{([^}]*)\}/)?.[1] ?? '';
    const cellPadY = Number(stickyActionBlock.match(/padding:\s*(\d+)px/)?.[1]);
    assert.ok(cellPadY * 2 + 1 >= 8, 'テーブル行ボタン間の上下間隔が8px以上確保されている');

    const cardBtnBlock = cssSource.match(/\.flat-card-row-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(cardBtnBlock, /min-height:\s*52px;/);
    assert.match(cardBtnBlock, /min-width:\s*44px;/);
    const flatRowWrapBlock = cssSource.match(/(?:\r?\n){2}\.flat-row-wrap\s*\{([^}]*)\}/)?.[1] ?? '';
    const wrapPadY = Number(flatRowWrapBlock.match(/padding:\s*(\d+)px/)?.[1]);
    assert.ok(wrapPadY * 2 + 1 >= 8, 'モバイルカードボタン間の上下間隔が8px以上確保されている');

    // 16文字長名時のモバイル見出し柔軟幅制御 (.flat-breakdown-player / .player-label-wrap / .self-label-suffix / .player-games-suffix) と .kv-pair .num 折り返し抑止
    const breakdownNameBlock = cssSource.match(/\.flat-breakdown-name\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(breakdownNameBlock, /flex:\s*1\s+1\s+0;/);

    const breakdownPlayerBlock = cssSource.match(/\.flat-breakdown-player\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(breakdownPlayerBlock, /display:\s*flex;/);
    assert.match(breakdownPlayerBlock, /flex:\s*1\s+1\s+0;/);
    assert.match(breakdownPlayerBlock, /min-width:\s*0;/);
    assert.match(breakdownPlayerBlock, /overflow:\s*hidden;/);

    const labelWrapBlock = cssSource.match(/\.player-label-wrap\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(labelWrapBlock, /flex:\s*0\s+1\s+auto;/);
    assert.match(labelWrapBlock, /min-width:\s*0;/);
    assert.match(labelWrapBlock, /overflow:\s*hidden;/);

    const selfSuffixBlock = cssSource.match(/\.self-label-suffix\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(selfSuffixBlock, /flex-shrink:\s*0;/);

    const gamesSuffixBlock = cssSource.match(/\.player-games-suffix\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(gamesSuffixBlock, /flex-shrink:\s*0;/);
    assert.match(gamesSuffixBlock, /white-space:\s*nowrap;/);

    const kvNumBlock = cssSource.match(/\.kv-pair\s+\.num\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(kvNumBlock, /flex-shrink:\s*0;/);
    assert.match(kvNumBlock, /white-space:\s*nowrap;/);
  });

  it('最大16文字プレイヤー名登録時に00600・00700モバイルカード見出しで（自分）・戦数が分離保持され、00700相手別モバイル項目ラベルが正本と統一されていることを検証する', () => {
    const longSelfName = '十六文字の最大長プレイヤー名確認';
    assert.equal(longSelfName.length, 16);

    const { root } = mountTestApp(
      (store) => {
        seedMultiSessionStatsData(store);
        store.renamePlayer('p1', longSelfName);
      },
      { referenceDate: '2026-05-15' }
    );

    // 1. 00600 モバイルカード見出しの長名柔軟幅構造を検証
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    const p1MobileCard = root.querySelector('[data-ranking-mobile-list] [data-ranking-card="p1"]');
    assert.ok(p1MobileCard);
    const rankingHead = p1MobileCard.querySelector('[data-mobile-player-head]');
    assert.ok(rankingHead);
    assert.equal(rankingHead.classList.contains('flat-breakdown-player'), true);
    assert.equal(rankingHead.querySelector('[data-mobile-ranking-rank]').textContent, '1位');
    assert.equal(rankingHead.querySelector('.player-label-wrap .ellipsis-text').textContent, longSelfName);
    assert.equal(rankingHead.querySelector('.player-label-wrap .self-label-suffix').textContent, '（自分）');
    assert.equal(rankingHead.querySelector('[data-mobile-games-suffix]').textContent, '(3戦)');

    // 2. 他プレイヤー ふじ(p2) の 00700 詳細画面へ遷移し、対戦相手別モバイルカードの16文字自分名構造および正本統一ラベルを検証
    root.querySelector('[data-ranking-mobile-list] [data-action="open-player-detail"][data-player-id="p2"]').click();
    const oppP1Card = root.querySelector('[data-opponent-mobile-list] [data-opponent-card="p1"]');
    assert.ok(oppP1Card);

    const oppHead = oppP1Card.querySelector('[data-mobile-opponent-head]');
    assert.ok(oppHead);
    assert.equal(oppHead.classList.contains('flat-breakdown-player'), true);
    assert.equal(oppHead.querySelector('.player-label-wrap .ellipsis-text').textContent, longSelfName);
    assert.equal(oppHead.querySelector('.player-label-wrap .self-label-suffix').textContent, '（自分）');
    assert.equal(oppHead.querySelector('[data-mobile-games-suffix]').textContent, '(3戦)');
    assert.equal(oppP1Card.querySelector('[data-mobile-opp-diff]').textContent, '直接pt差 -25pt');

    const mobileKvLabels = oppP1Card
      .querySelectorAll('.flat-breakdown-grid .kv-pair .muted')
      .map((el) => el.textContent.trim());
    assert.deepEqual(mobileKvLabels, ['同卓時平均着順', '同卓時合計pt', '先着回数', '先着率']);
  });
});

/**
 * `sw.js` をサブパス配備相当の隔離コンテキスト上で評価・実行するテストハーネスを構築する。
 * `install`・`activate`・`fetch` イベントの発火、プリキャッシュ状態の検証、およびキャッシュ障害注入に対応する。
 * @param {{
 *   swUrl?: string,
 *   failAddAll?: boolean,
 *   failOpenOnFetch?: boolean,
 *   networkFetch?: (request: object) => Promise<object>
 * }} [options] ハーネス設定オプション
 * @returns {{
 *   cachesMap: Map<string, Map<string, object>>,
 *   postedMessages: Array<object>,
 *   state: { skipWaitingCount: number, claimCount: number },
 *   dispatchInstall: () => Promise<void>,
 *   dispatchActivate: () => Promise<void>,
 *   dispatchFetch: (request: { url: string, method?: string, mode?: string }) => Promise<object|undefined>
 * }} Service Worker テストハーネス
 */
function createServiceWorkerHarness(options = {}) {
  const {
    swUrl = 'https://example.local/janbo-subpath/sw.js',
    failAddAll = false,
    failOpenOnFetch = false,
    networkFetch = async (req) => ({
      ok: true,
      status: 200,
      url: req.url,
      body: `network:${req.url}`,
      clone() {
        return { ...this };
      },
    }),
  } = options;

  const swLocation = new URL(swUrl);
  /** @type {Map<string, Map<string, object>>} */
  const cachesMap = new Map();
  /** @type {Array<object>} */
  const postedMessages = [];
  const listeners = new Map();
  const state = {
    skipWaitingCount: 0,
    claimCount: 0,
    inFetchPhase: false,
  };

  const resolveAssetKey = (reqOrUrl, matchOptions = {}) => {
    const rawUrl = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
    const u = new URL(rawUrl, swLocation.href);
    if (matchOptions.ignoreSearch) {
      u.search = '';
    }
    return u.href;
  };

  const cachesApi = {
    async open(cacheName) {
      if (state.inFetchPhase && failOpenOnFetch) {
        throw new Error('CacheStorage open failed during fetch');
      }
      if (!cachesMap.has(cacheName)) {
        cachesMap.set(cacheName, new Map());
      }
      const store = cachesMap.get(cacheName);
      return {
        async addAll(urls) {
          if (failAddAll) {
            throw new Error('プリキャッシュ対象資産の取得に失敗しました');
          }
          for (const rel of urls) {
            const key = resolveAssetKey(rel);
            store.set(key, {
              ok: true,
              status: 200,
              url: key,
              asset: rel,
              body: `precached:${rel}`,
              clone() {
                return { ...this };
              },
            });
          }
        },
        async match(reqOrUrl, matchOptions = {}) {
          const key = resolveAssetKey(reqOrUrl, matchOptions);
          return store.get(key) ?? undefined;
        },
        async put(reqOrUrl, response) {
          const key = resolveAssetKey(reqOrUrl);
          store.set(key, response);
        },
      };
    },
    async keys() {
      return [...cachesMap.keys()];
    },
    async delete(cacheName) {
      return cachesMap.delete(cacheName);
    },
  };

  const selfObj = {
    location: {
      href: swLocation.href,
      origin: swLocation.origin,
      pathname: swLocation.pathname,
    },
    clients: {
      async matchAll() {
        return [
          {
            postMessage(payload) {
              postedMessages.push(payload);
            },
          },
        ];
      },
      async claim() {
        state.claimCount += 1;
      },
    },
    async skipWaiting() {
      state.skipWaitingCount += 1;
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
  };

  const swSource = readFileSync(resolve(rootDir, 'sw.js'), 'utf8');
  const context = vm.createContext({
    self: selfObj,
    caches: cachesApi,
    fetch: (req) => networkFetch(req),
    URL,
  });
  new vm.Script(swSource, { filename: 'sw.js' }).runInContext(context);

  return {
    cachesMap,
    postedMessages,
    state,
    async dispatchInstall() {
      let waitPromise = Promise.resolve();
      listeners.get('install')({
        waitUntil(p) {
          waitPromise = p;
        },
      });
      await waitPromise;
    },
    async dispatchActivate() {
      let waitPromise = Promise.resolve();
      listeners.get('activate')({
        waitUntil(p) {
          waitPromise = p;
        },
      });
      await waitPromise;
    },
    async dispatchFetch(requestInit) {
      const request = {
        method: requestInit.method ?? 'GET',
        mode: requestInit.mode ?? 'cors',
        url: new URL(requestInit.url, swLocation.href).href,
      };
      let responsePromise;
      state.inFetchPhase = true;
      try {
        listeners.get('fetch')({
          request,
          respondWith(p) {
            responsePromise = p;
          },
        });
        return responsePromise ? await responsePromise : undefined;
      } finally {
        state.inFetchPhase = false;
      }
    },
  };
}

describe('UI/PWA検証: 相対パスPWA対応・オフラインキャッシュ・異常時明示通知・file://単一HTML起動互換 (RULE-CMN-004 / SCN-MJA-012)', () => {
  it('http:/https: 配信時は相対パス ./sw.js (scope: "./") を登録し、登録失敗やキャッシュ失敗時はエラーバナーとトーストの双方で明示通知する', async () => {
    // 1. https: および http: プロトコルでの正常登録検証
    for (const protocol of ['https:', 'http:']) {
      const calls = [];
      const messageListeners = [];
      const fakeNavigator = {
        serviceWorker: {
          addEventListener(type, fn) {
            if (type === 'message') messageListeners.push(fn);
          },
          async register(scriptUrl, options) {
            calls.push({ scriptUrl, options });
            return { scope: 'https://example.local/janbo-subpath/' };
          },
        },
      };

      const { app, root, toastRoot } = mountTestApp(undefined, {
        location: { protocol },
        navigator: fakeNavigator,
      });
      const regRes = await app.pwaRegistrationResult();
      assert.equal(regRes.status, 'registered');
      assert.deepEqual(calls, [{ scriptUrl: './sw.js', options: { scope: './' } }]);
      assert.equal(root.querySelector('.banner-error'), null);
      assert.equal(toastRoot.querySelector('.toast-box.is-error'), null);

      // 2. Service Worker からキャッシュ失敗メッセージが届いた際、バナーとトースト双方で明示通知されること
      assert.equal(messageListeners.length, 1);
      messageListeners[0]({
        data: {
          type: 'JANBO_SW_CACHE_ERROR',
          phase: 'install',
          message: 'QuotaExceededError',
        },
      });
      const cacheErrBanner = root.querySelector('.banner-error[role="alert"]');
      const cacheErrToast = toastRoot.querySelector('.toast-box.is-error[role="alert"]');
      assert.ok(cacheErrBanner);
      assert.ok(cacheErrToast);
      assert.match(cacheErrBanner.textContent, /オフラインキャッシュエラー: QuotaExceededError/);
      assert.match(cacheErrToast.textContent, /オフラインキャッシュエラー: QuotaExceededError/);
    }

    // 3. http:/https: で Service Worker 登録自体が失敗した際、例外を握り潰さずバナーとトーストで明示通知すること
    const failingNavigator = {
      serviceWorker: {
        addEventListener() {},
        async register() {
          throw new Error('SecurityError: Failed to register a ServiceWorker');
        },
      },
    };
    const failEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      navigator: failingNavigator,
    });
    const failRes = await failEnv.app.pwaRegistrationResult();
    assert.equal(failRes.status, 'failed');
    const regErrBanner = failEnv.root.querySelector('.banner-error[role="alert"]');
    const regErrToast = failEnv.toastRoot.querySelector('.toast-box.is-error[role="alert"]');
    assert.ok(regErrBanner);
    assert.ok(regErrToast);
    assert.match(regErrBanner.textContent, /Service Worker の登録に失敗しました/);
    assert.match(regErrToast.textContent, /Service Worker の登録に失敗しました/);

    // 4. register 解決後に installing ワーカーが redundant（初回インストール失敗）へ遷移した際もバナーとトーストで通知されること
    const installingListeners = [];
    const installingWorker = {
      state: 'installing',
      addEventListener(type, fn) {
        if (type === 'statechange') installingListeners.push(fn);
      },
    };
    const redundantReg = {
      installing: installingWorker,
      waiting: null,
      active: null,
    };
    const redundantEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      navigator: {
        serviceWorker: {
          addEventListener() {},
          async register() {
            return redundantReg;
          },
        },
      },
    });
    await redundantEnv.app.pwaRegistrationResult();
    installingWorker.state = 'redundant';
    for (const fn of installingListeners) {
      fn();
    }
    assert.match(
      redundantEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /オフラインキャッシュの初期構築に失敗/
    );
    assert.match(
      redundantEnv.toastRoot.querySelector('.toast-box.is-error[role="alert"]').textContent,
      /オフラインキャッシュの初期構築に失敗/
    );
  });

  it('file: プロトコル直接実行時は Service Worker 非登録と判定してエラー停止せず、全画面操作とローカルストレージ保存が単一HTMLで動作する', async () => {
    let registerCallCount = 0;
    const fakeNavigator = {
      serviceWorker: {
        addEventListener() {},
        async register() {
          registerCallCount += 1;
          throw new Error('file: プロトコルでは呼ばれてはならない');
        },
      },
    };

    const { app, storage, root, modalRoot, toastRoot } = mountTestApp(undefined, {
      location: { protocol: 'file:' },
      navigator: fakeNavigator,
      referenceDate: '2026-05-15',
    });

    const pwaRes = await app.pwaRegistrationResult();
    assert.deepEqual(pwaRes, { status: 'skipped-protocol' });
    assert.equal(registerCallCount, 0);
    assert.equal(root.querySelector('.banner-error'), null);
    assert.equal(toastRoot.querySelector('.toast-box.is-error'), null);

    // file: 環境での新規対局作成・半荘記録・精算(00200)・通算成績(00600)・通算詳細(00700)・設定(00400)およびローカルストレージ永続化の検証
    root.querySelector('[data-action="open-new-session"]').click();
    const createForm = modalRoot.querySelector('form[data-modal-form="session"]');
    assert.equal(createForm.querySelector('#session-title-input'), null);
    createForm.querySelector('#session-date-input').value = '2026-05-15';
    createForm.querySelector('#session-memo-input').value = 'ローカルHTML直接実行対局';
    createForm.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    assert.equal(root.querySelector('.session-header-title').textContent, '2026-05-15');

    // 半荘1戦をキーパッドで記録 (400 / 300 / 200 -> 4人目100自動計算 -> 確定)
    root.querySelector('[data-action="open-new-game-modal"]').click();
    const pressKey = (k) => modalRoot.querySelector(`[data-keypad-key="${k}"]`).click();
    pressKey('4');
    pressKey('0');
    pressKey('0');
    pressKey('next');
    pressKey('3');
    pressKey('0');
    pressKey('0');
    pressKey('next');
    pressKey('2');
    pressKey('0');
    pressKey('0');
    pressKey('submit');
    assert.equal(root.querySelectorAll('.game-row').length, 1);

    // 精算画面 (00200) -> 対局一覧 (00500) -> 通算成績 (00600) -> 通算詳細 (00700) -> 設定 (00400) の全画面遷移が動作する
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.ok(root.querySelector('#rate-input'));
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.ok(root.querySelector('[data-ranking-desktop-table]'));
    root.querySelector('[data-ranking-desktop-table] [data-action="open-player-detail"][data-player-id="p1"]').click();
    assert.ok(root.querySelector('svg[data-rank-dist-svg]'));
    root.querySelector('header [data-action="switch-screen"][data-screen="00600"]').click();
    root.querySelector('.header-actions [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelector('h1').textContent, '設定・台帳管理');

    // ローカルストレージに作成した対局と半荘が確実に永続化されていること
    const savedRaw = storage.getItem('janbo_auto_state_v1');
    assert.ok(savedRaw);
    const savedPayload = JSON.parse(savedRaw);
    assert.equal(
      savedPayload.sessions.some(
        (s) => s.date === '2026-05-15' && s.memo === 'ローカルHTML直接実行対局' && !('title' in s)
      ),
      true
    );
  });

  it('sw.js のサブパス相対プリキャッシュ・旧キャッシュ削除・オフライン応答・空catch不在とキャッシュ障害時の通知再送出を検証する', async () => {
    const swSource = readFileSync(resolve(rootDir, 'sw.js'), 'utf8');
    // 空 catch による異常隠蔽が存在しないことを検証
    assert.equal(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(swSource), false);

    // 1. サブパス環境で install -> activate -> オフライン fetch を検証
    let networkOnline = false;
    const sw = createServiceWorkerHarness({
      swUrl: 'https://example.local/janbo-subpath/sw.js',
      networkFetch: async (req) => {
        if (!networkOnline) {
          throw new Error('Offline network error');
        }
        return {
          ok: true,
          status: 200,
          url: req.url,
          body: `online:${req.url}`,
          clone() {
            return { ...this };
          },
        };
      },
    });

    sw.cachesMap.set('janbo-auto-shell-legacy', new Map([['old', {}]]));
    await sw.dispatchInstall();
    assert.equal(sw.state.skipWaitingCount, 1);

    const activeCache = sw.cachesMap.get('janbo-auto-shell-v1');
    assert.ok(activeCache);
    assert.deepEqual(
      [...activeCache.keys()],
      [
        'https://example.local/janbo-subpath/',
        'https://example.local/janbo-subpath/index.html',
        'https://example.local/janbo-subpath/manifest.webmanifest',
        'https://example.local/janbo-subpath/icon.svg',
      ]
    );

    await sw.dispatchActivate();
    assert.equal(sw.cachesMap.has('janbo-auto-shell-legacy'), false);
    assert.equal(sw.cachesMap.has('janbo-auto-shell-v1'), true);
    assert.equal(sw.state.claimCount, 1);

    // オフライン状態でもプリキャッシュ資産一式とクエリ付きスタンドアロン起動ナビゲーションがキャッシュから応答される
    const iconRes = await sw.dispatchFetch({ url: './icon.svg' });
    assert.equal(iconRes.body, 'precached:./icon.svg');

    const manifestRes = await sw.dispatchFetch({ url: './manifest.webmanifest' });
    assert.equal(manifestRes.body, 'precached:./manifest.webmanifest');

    const navRes = await sw.dispatchFetch({
      url: 'https://example.local/janbo-subpath/?source=pwa',
      mode: 'navigate',
    });
    assert.equal(navRes.body, 'precached:./');

    // POST リクエスト・外部オリジン・sw.js 自身はインターセプトしない (undefined)
    assert.equal(await sw.dispatchFetch({ url: './index.html', method: 'POST' }), undefined);
    assert.equal(await sw.dispatchFetch({ url: 'https://other.origin.example/data.json' }), undefined);
    assert.equal(await sw.dispatchFetch({ url: './sw.js' }), undefined);

    // 2. install でのプリキャッシュ失敗時はクライアントへ JANBO_SW_CACHE_ERROR を通知した上で reject する
    const brokenInstallSw = createServiceWorkerHarness({ failAddAll: true });
    await assert.rejects(() => brokenInstallSw.dispatchInstall(), /プリキャッシュ対象資産の取得に失敗/);
    assert.equal(brokenInstallSw.postedMessages.length, 1);
    assert.equal(brokenInstallSw.postedMessages[0].type, 'JANBO_SW_CACHE_ERROR');
    assert.equal(brokenInstallSw.postedMessages[0].phase, 'install');

    // 3. fetch でのキャッシュ読取障害時もクライアントへ JANBO_SW_CACHE_ERROR を通知した上で reject する
    const brokenFetchSw = createServiceWorkerHarness({ failOpenOnFetch: true });
    await assert.rejects(
      () => brokenFetchSw.dispatchFetch({ url: './index.html' }),
      /CacheStorage open failed/
    );
    assert.equal(brokenFetchSw.postedMessages.length, 1);
    assert.equal(brokenFetchSw.postedMessages[0].type, 'JANBO_SW_CACHE_ERROR');
    assert.equal(brokenFetchSw.postedMessages[0].phase, 'fetch');
  });

  it('manifest.webmanifest・icon.svg・ビルド出力HTMLの相対パス構成と外部スクリプト非依存を検証する', () => {
    const manifestPath = resolve(rootDir, 'manifest.webmanifest');
    const iconPath = resolve(rootDir, 'icon.svg');
    const swPath = resolve(rootDir, 'sw.js');
    assert.equal(existsSync(manifestPath), true);
    assert.equal(existsSync(iconPath), true);
    assert.equal(existsSync(swPath), true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.scope, './');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
    for (const icon of manifest.icons) {
      assert.equal(icon.src.startsWith('./'), true, 'アイコンパスはサブパス対応の相対パス ./ で始まる');
      assert.equal(existsSync(resolve(rootDir, icon.src)), true);
    }

    const iconSvg = readFileSync(iconPath, 'utf8');
    assert.match(iconSvg, /^<svg[\s>]/);
    assert.equal(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(iconSvg), false, 'アイコンSVGに外部通信URLを含まない');

    const builtHtml = new SingleFileHtmlBuilder(rootDir).buildHtmlString();
    assert.equal(/<script[^>]+src\s*=/i.test(builtHtml), false, '外部 script src を含まない');
    assert.match(builtHtml, /<link\s+rel="manifest"\s+href="\.\/manifest\.webmanifest"\s*\/>/);
    assert.match(builtHtml, /<link\s+rel="icon"\s+href="\.\/icon\.svg"\s+type="image\/svg\+xml"\s*\/>/);
    assert.match(builtHtml, /<link\s+rel="apple-touch-icon"\s+href="\.\/icon\.svg"\s*\/>/);
    assert.match(builtHtml, /<meta\s+name="theme-color"/);
    assert.match(builtHtml, /location:\s*window\.location/);
    assert.match(builtHtml, /navigator:\s*window\.navigator/);
  });
});

/**
 * `translate3d(Xpx, 0, 0)` 文字列から水平オフセット数値（px）を抽出する。
 * 空文字（静止位置）は `0` として返す。
 * @param {string} transformText `element.style.transform` 文字列
 * @returns {number} 水平オフセット（px）
 */
function parseTranslateX(transformText) {
  const raw = String(transformText ?? '').trim();
  if (raw === '') return 0;
  const matched = raw.match(/translate3d\(\s*(-?\d+(?:\.\d+)?)px/);
  assert.ok(matched, `想定外の transform 文字列である: ${raw}`);
  return Number(matched[1]);
}

describe('UI検証: 対局一覧画面 (00500) の対局カード横スワイプ削除・排他状態遷移・物理挙動・アクセシビリティ (RULE-00500-001 / RULE-00100-014 / SCN-MJA-007 / SCN-MJA-008)', () => {
  it('RULE-00500-001の縦スクロール非阻害ヒステリシス・同時露出上限1件・右スワイプ閉鎖・露出中カード存在時の誤遷移抑止・非露出時の誤Tab抑止を検証する', () => {
    const { doc, root, modalRoot } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-card-1',
        date: '2026-06-12',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
      store.createSession({
        id: 's-card-2',
        date: '2026-06-11',
        ruleId: 'rule-one-two',
        playerIds: ['p1', 'p2', 'p3', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
      store.createSession({
        id: 's-card-3',
        date: '2026-06-10',
        ruleId: 'rule-gotto',
        playerIds: ['p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
    });

    const cardOf = (id) => root.querySelector(`[data-session-card="${id}"]`);
    const bodyOf = (id) => root.querySelector(`.session-card-body[data-session-id="${id}"]`);
    const deleteBtnOf = (id) => cardOf(id).querySelector('.session-card-delete-btn');
    const openCardIds = () =>
      root
        .querySelectorAll('.session-card[data-swipe-open="true"]')
        .map((el) => el.dataset.sessionCard);

    // 1. 初期非露出状態では全削除ボタンが tabindex="-1" かつ aria-hidden="true" で誤Tabフォーカスを抑止し、非露出クリックも無視する
    assert.deepEqual(openCardIds(), []);
    for (const id of ['s-card-1', 's-card-2', 's-card-3']) {
      const btn = deleteBtnOf(id);
      assert.equal(btn.textContent.trim(), '削除');
      assert.equal(btn.getAttribute('tabindex'), '-1');
      assert.equal(btn.getAttribute('aria-hidden'), 'true');
      assert.equal(parseTranslateX(bodyOf(id).style.transform), 0);
    }
    deleteBtnOf('s-card-1').click();
    assert.equal(modalRoot.innerHTML, '');
    assert.equal(root.querySelectorAll('.session-card').length, 3);

    // 2. 10px未満の微小移動および垂直優勢移動（縦スクロール）では水平スワイプをロックせず preventDefault も発火しない
    const b1 = bodyOf('s-card-1');
    b1.dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 240, clientY: 40, pointerId: 11, timeStamp: 100 })
    );
    const smallMove = new FakeEvent('pointermove', {
      clientX: 233,
      clientY: 45,
      pointerId: 11,
      timeStamp: 116,
    });
    b1.dispatchEvent(smallMove);
    assert.equal(smallMove.defaultPrevented, false);
    assert.equal(b1.hasPointerCapture(11), false);
    assert.equal(parseTranslateX(b1.style.transform), 0);

    const verticalMove = new FakeEvent('pointermove', {
      clientX: 228,
      clientY: 76,
      pointerId: 11,
      timeStamp: 132,
    });
    b1.dispatchEvent(verticalMove);
    assert.equal(verticalMove.defaultPrevented, false, '縦スクロール時は preventDefault しない');
    assert.equal(b1.hasPointerCapture(11), false);
    assert.equal(parseTranslateX(b1.style.transform), 0);
    b1.dispatchEvent(
      new FakeEvent('pointerup', { clientX: 228, clientY: 76, pointerId: 11, timeStamp: 150 })
    );
    b1.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 151 }));
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto', '縦スクロール解除後に00100へ誤遷移しない');
    assert.deepEqual(openCardIds(), []);

    // 3. 未成立の浅い水平移動（18px・低速停止）では操作中および解除直後の 00100 遷移を抑止し、閉鎖のみを行う
    b1.dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 240, clientY: 40, pointerId: 12, timeStamp: 200 })
    );
    const shallowHorizontal = new FakeEvent('pointermove', {
      clientX: 212,
      clientY: 42,
      pointerId: 12,
      timeStamp: 420,
    });
    b1.dispatchEvent(shallowHorizontal);
    assert.equal(shallowHorizontal.defaultPrevented, true);
    assert.equal(b1.hasPointerCapture(12), true);
    assert.equal(parseTranslateX(b1.style.transform), -18);
    // 水平スワイプ操作中のクリックでも 00100 へ遷移しない
    b1.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 450 }));
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');

    b1.dispatchEvent(
      new FakeEvent('pointerup', { clientX: 212, clientY: 42, pointerId: 12, timeStamp: 540 })
    );
    assert.equal(b1.hasPointerCapture(12), false);
    b1.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 542 }));
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto', '未成立水平スワイプ解除直後に00100へ遷移しない');
    assert.deepEqual(openCardIds(), []);
    assert.equal(parseTranslateX(b1.style.transform), 0);
    assert.equal(deleteBtnOf('s-card-1').getAttribute('tabindex'), '-1');
    assert.equal(deleteBtnOf('s-card-1').getAttribute('aria-hidden'), 'true');

    // 4. 左スワイプ成立時は露出確定のみを行い、終了直後の互換クリックでも露出維持かつ 00100 遷移を抑止し、削除ボタンをフォーカス可能にする
    const swipeLeftOpen = (id, startTime) => {
      const targetBody = bodyOf(id);
      targetBody.dispatchEvent(
        new FakeEvent('pointerdown', {
          clientX: 250,
          clientY: 40,
          pointerId: 20,
          timeStamp: startTime,
        })
      );
      targetBody.dispatchEvent(
        new FakeEvent('pointermove', {
          clientX: 160,
          clientY: 42,
          pointerId: 20,
          timeStamp: startTime + 80,
        })
      );
      targetBody.dispatchEvent(
        new FakeEvent('pointerup', {
          clientX: 160,
          clientY: 42,
          pointerId: 20,
          timeStamp: startTime + 120,
        })
      );
      targetBody.dispatchEvent(
        new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: startTime + 121 })
      );
    };

    swipeLeftOpen('s-card-1', 1000);
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');
    assert.deepEqual(openCardIds(), ['s-card-1']);
    assert.equal(parseTranslateX(bodyOf('s-card-1').style.transform), -80);
    assert.equal(deleteBtnOf('s-card-1').getAttribute('tabindex'), '0');
    assert.equal(deleteBtnOf('s-card-1').getAttribute('aria-hidden'), null);

    // 5. 別カード（s-card-2）を左スワイプしたときは、既存の露出カード（s-card-1）を閉鎖したうえで s-card-2 のみ露出する（同時上限1件）
    const b2 = bodyOf('s-card-2');
    b2.dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 250, clientY: 40, pointerId: 21, timeStamp: 1300 })
    );
    b2.dispatchEvent(
      new FakeEvent('pointermove', { clientX: 220, clientY: 41, pointerId: 21, timeStamp: 1330 })
    );
    // s-card-2 の水平ロック時点で既に s-card-1 は閉鎖される
    assert.equal(cardOf('s-card-1').getAttribute('data-swipe-open'), 'false');
    assert.equal(parseTranslateX(bodyOf('s-card-1').style.transform), 0);
    assert.equal(deleteBtnOf('s-card-1').getAttribute('tabindex'), '-1');
    assert.equal(deleteBtnOf('s-card-1').getAttribute('aria-hidden'), 'true');

    b2.dispatchEvent(
      new FakeEvent('pointermove', { clientX: 155, clientY: 41, pointerId: 21, timeStamp: 1380 })
    );
    b2.dispatchEvent(
      new FakeEvent('pointerup', { clientX: 155, clientY: 41, pointerId: 21, timeStamp: 1410 })
    );
    b2.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 1412 }));
    assert.deepEqual(openCardIds(), ['s-card-2']);
    assert.equal(parseTranslateX(bodyOf('s-card-2').style.transform), -80);
    assert.equal(deleteBtnOf('s-card-2').getAttribute('tabindex'), '0');
    assert.equal(deleteBtnOf('s-card-2').getAttribute('aria-hidden'), null);
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');

    // 6. 露出中カード（s-card-2）の右スワイプ時は 00100 遷移を抑止して閉鎖のみを行う
    b2.dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 150, clientY: 40, pointerId: 22, timeStamp: 1600 })
    );
    b2.dispatchEvent(
      new FakeEvent('pointermove', { clientX: 195, clientY: 40, pointerId: 22, timeStamp: 1700 })
    );
    b2.dispatchEvent(
      new FakeEvent('pointerup', { clientX: 195, clientY: 40, pointerId: 22, timeStamp: 1760 })
    );
    b2.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 1762 }));
    assert.deepEqual(openCardIds(), []);
    assert.equal(parseTranslateX(bodyOf('s-card-2').style.transform), 0);
    assert.equal(deleteBtnOf('s-card-2').getAttribute('tabindex'), '-1');
    assert.equal(deleteBtnOf('s-card-2').getAttribute('aria-hidden'), 'true');
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');

    // 7. 露出中カードが存在する状態で露出中カード本体を選択したときは 00100 遷移を抑止して閉鎖のみを行う
    swipeLeftOpen('s-card-1', 2000);
    assert.deepEqual(openCardIds(), ['s-card-1']);
    bodyOf('s-card-1').dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 180, clientY: 40, pointerId: 23, timeStamp: 2300 })
    );
    bodyOf('s-card-1').dispatchEvent(
      new FakeEvent('pointerup', { clientX: 180, clientY: 40, pointerId: 23, timeStamp: 2330 })
    );
    bodyOf('s-card-1').dispatchEvent(
      new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 2331 })
    );
    assert.deepEqual(openCardIds(), []);
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');

    // 8. 露出中カード（s-card-1）が存在する状態で別カード本体（s-card-3）を選択したときも 00100 遷移を抑止して閉鎖のみを行う（合成 click 単独発火を含む）
    swipeLeftOpen('s-card-1', 2500);
    assert.deepEqual(openCardIds(), ['s-card-1']);
    bodyOf('s-card-3').dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 180, clientY: 40, pointerId: 24, timeStamp: 2800 })
    );
    bodyOf('s-card-3').dispatchEvent(
      new FakeEvent('pointerup', { clientX: 180, clientY: 40, pointerId: 24, timeStamp: 2830 })
    );
    bodyOf('s-card-3').dispatchEvent(
      new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 2831 })
    );
    assert.deepEqual(openCardIds(), []);
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');

    swipeLeftOpen('s-card-1', 2850);
    bodyOf('s-card-1').click();
    assert.deepEqual(openCardIds(), []);
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');

    // 8b. pointercancel 発生時は論理静止位置（非露出時は 0px、露出中は -80px）へ復帰し 00100 誤遷移も抑止する
    b1.dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 240, clientY: 40, pointerId: 28, timeStamp: 2900 })
    );
    b1.dispatchEvent(
      new FakeEvent('pointermove', { clientX: 205, clientY: 40, pointerId: 28, timeStamp: 2920 })
    );
    assert.equal(parseTranslateX(b1.style.transform), -25);
    b1.dispatchEvent(new FakeEvent('pointercancel', { pointerId: 28, timeStamp: 2930 }));
    b1.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 2931 }));
    assert.equal(parseTranslateX(b1.style.transform), 0);
    assert.deepEqual(openCardIds(), []);
    assert.equal(root.querySelector('h1').textContent, '雀簿Auto');

    swipeLeftOpen('s-card-1', 2940);
    b1.dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 160, clientY: 40, pointerId: 29, timeStamp: 2970 })
    );
    b1.dispatchEvent(
      new FakeEvent('pointermove', { clientX: 185, clientY: 40, pointerId: 29, timeStamp: 2980 })
    );
    b1.dispatchEvent(new FakeEvent('pointercancel', { pointerId: 29, timeStamp: 2990 }));
    assert.equal(parseTranslateX(b1.style.transform), -80);
    assert.deepEqual(openCardIds(), ['s-card-1']);
    b1.click();
    assert.deepEqual(openCardIds(), []);

    // 9. Escape キー押下でも露出中カードを閉鎖できること
    swipeLeftOpen('s-card-2', 3000);
    assert.deepEqual(openCardIds(), ['s-card-2']);
    const escEv = new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    doc.body.dispatchEvent(escEv);
    assert.equal(escEv.defaultPrevented, true);
    assert.deepEqual(openCardIds(), []);

    // 10. 露出カード不在かつ非スワイプのカード選択時のみ、当該対局の 00100 スコア帳画面へ遷移する
    bodyOf('s-card-3').dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 180, clientY: 40, pointerId: 25, timeStamp: 3400 })
    );
    bodyOf('s-card-3').dispatchEvent(
      new FakeEvent('pointerup', { clientX: 180, clientY: 40, pointerId: 25, timeStamp: 3430 })
    );
    bodyOf('s-card-3').dispatchEvent(
      new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 3431 })
    );
    assert.equal(root.querySelector('.session-header-title').textContent, '2026-06-10');
  });

  it('1:1追従・境界ラバーバンド抵抗・高速フリック運動量投影スナップ・スプリング速度引き継ぎと途中割り込み・prefers-reduced-motion適応を検証する', () => {
    const { root } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-phys-1',
        date: '2026-06-15',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });

    // 決定論的な requestAnimationFrame キューを構築
    let nextRafId = 1;
    let rafNow = 5000;
    /** @type {Map<number, (t: number) => void>} */
    const rafQueue = new Map();
    globalThis.window.requestAnimationFrame = (cb) => {
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.set(id, cb);
      return id;
    };
    globalThis.window.cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };
    let reducedMotion = false;
    globalThis.window.matchMedia = (query) => ({
      matches: query.includes('prefers-reduced-motion: reduce') ? reducedMotion : false,
    });

    const stepFrames = (count, dtMs = 16) => {
      const history = [];
      for (let i = 0; i < count; i += 1) {
        if (rafQueue.size === 0) break;
        rafNow += dtMs;
        const entries = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, fn] of entries) {
          fn(rafNow);
        }
        history.push(parseTranslateX(bodyEl().style.transform));
      }
      return history;
    };

    const cardEl = () => root.querySelector('[data-session-card="s-phys-1"]');
    const bodyEl = () => root.querySelector('.session-card-body[data-session-id="s-phys-1"]');
    const actionsEl = () => cardEl().querySelector('.session-card-actions');

    // 1. 可動域内の1:1追従と左境界（-80px超過）・右境界（0px超過）の双方でのラバーバンド減衰検証
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 300, clientY: 30, pointerId: 1, timeStamp: 100 })
    );
    // dx = -40 -> ヒステリシス10px差し引き後 -30px の1:1追従
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 260, clientY: 30, pointerId: 1, timeStamp: 120 })
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), -30);
    // dx = -75 -> -65px の1:1追従（35px移動に対し正確に35px追従）
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 225, clientY: 30, pointerId: 1, timeStamp: 140 })
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), -65);

    // 左端超過: dx = -150 (effectiveDx = -140, -80pxを60px超過) -> ラバーバンド減衰で -80 より小さく -140 より大きい (-103.36px)
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 150, clientY: 30, pointerId: 1, timeStamp: 160 })
    );
    const leftRubberX = parseTranslateX(bodyEl().style.transform);
    assert.ok(leftRubberX < -80 && leftRubberX > -115, `左ラバーバンド減衰値: ${leftRubberX}`);
    assert.equal(actionsEl().classList.contains('is-visible'), true);
    assert.ok(Number.parseInt(actionsEl().style.width, 10) >= 119, '背面赤色領域が超過幅に追従拡張される');

    // 右端超過: dx = +50 (effectiveDx = +40, 0pxを40px超過) -> 右ラバーバンド抵抗 (+7.27px) かつ背面赤色領域は非表示
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 350, clientY: 30, pointerId: 1, timeStamp: 280 })
    );
    const rightRubberX = parseTranslateX(bodyEl().style.transform);
    assert.ok(rightRubberX > 0 && rightRubberX < 12, `右ラバーバンド減衰値: ${rightRubberX}`);
    assert.equal(actionsEl().classList.contains('is-visible'), false);

    // 静止解除するとスプリングで 0px へ滑らかに収束する
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 350, clientY: 30, pointerId: 1, timeStamp: 380 })
    );
    assert.ok(rafQueue.size > 0);
    stepFrames(40);
    assert.equal(rafQueue.size, 0);
    assert.equal(parseTranslateX(bodyEl().style.transform), 0);

    // 2. 短い高速左フリック（移動位置 -18px > 中間点 -40px だが高初速）での運動量投影オープンと速度引き継ぎバウンス検証
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 250, clientY: 30, pointerId: 2, timeStamp: 500 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 222, clientY: 30, pointerId: 2, timeStamp: 520 })
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), -18);
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 222, clientY: 30, pointerId: 2, timeStamp: 525 })
    );
    // 離脱位置 -18px でも運動量投影によりオープン確定となる
    assert.equal(cardEl().getAttribute('data-swipe-open'), 'true');
    const flickOpenFrames = stepFrames(45);
    assert.equal(rafQueue.size, 0);
    assert.ok(
      flickOpenFrames.some((x) => x < -80),
      '高速フリック時は離脱速度を引き継いだスプリングの微小オーバーシュートが発生する'
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), -80);

    // 3. スプリングアニメーション途中の割り込み捕捉（ジャンプなし）と逆方向への引き戻し検証
    // 露出状態(-80px)からタップで閉鎖スプリングを開始し、3フレーム後の途中位置で pointerdown 割り込み
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 160, clientY: 30, pointerId: 3, timeStamp: 1000 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 160, clientY: 30, pointerId: 3, timeStamp: 1020 })
    );
    stepFrames(3);
    const midFlightX = parseTranslateX(bodyEl().style.transform);
    assert.ok(midFlightX < -15 && midFlightX > -75, `閉鎖途中のライブ位置: ${midFlightX}`);
    assert.ok(rafQueue.size > 0);

    // 途中位置で掴むと即座にスプリングが停止し、ターゲット値(0)へジャンプせず midFlightX を維持する
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 200, clientY: 30, pointerId: 4, timeStamp: 1080 })
    );
    assert.equal(rafQueue.size, 0);
    assert.equal(parseTranslateX(bodyEl().style.transform), midFlightX);

    // そのまま左へ -30px (effectiveDx = -20px) 引き戻すと midFlightX - 20px に1:1追従し、離すと再度 -80px へ開く
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 170, clientY: 30, pointerId: 4, timeStamp: 1110 })
    );
    assert.equal(
      Math.abs(parseTranslateX(bodyEl().style.transform) - (midFlightX - 20)) < 0.05,
      true
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 170, clientY: 30, pointerId: 4, timeStamp: 1200 })
    );
    assert.equal(cardEl().getAttribute('data-swipe-open'), 'true');
    stepFrames(40);
    assert.equal(parseTranslateX(bodyEl().style.transform), -80);

    // 露出中カードへの短い高速右フリックによる運動量投影クローズ検証
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 150, clientY: 30, pointerId: 5, timeStamp: 1400 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 174, clientY: 30, pointerId: 5, timeStamp: 1420 })
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), -66);
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 174, clientY: 30, pointerId: 5, timeStamp: 1424 })
    );
    assert.equal(cardEl().getAttribute('data-swipe-open'), 'false');
    stepFrames(45);
    assert.equal(parseTranslateX(bodyEl().style.transform), 0);

    // 4. prefers-reduced-motion: reduce 環境ではドラッグ中のスライド・バウンスおよびスプリングRAFを実行せず即時切替する
    reducedMotion = true;
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 250, clientY: 30, pointerId: 6, timeStamp: 2000 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 140, clientY: 30, pointerId: 6, timeStamp: 2050 })
    );
    assert.equal(
      parseTranslateX(bodyEl().style.transform),
      0,
      'モーション軽減時はドラッグ途中の連続スライド移動を行わない'
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 140, clientY: 30, pointerId: 6, timeStamp: 2080 })
    );
    assert.equal(rafQueue.size, 0, 'モーション軽減時はスプリングアニメーションを起動しない');
    assert.equal(cardEl().getAttribute('data-swipe-open'), 'true');
    assert.equal(parseTranslateX(bodyEl().style.transform), -80);

    // モーション軽減時の右スワイプ閉鎖もスプリングなしで即時切替される
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 140, clientY: 30, pointerId: 7, timeStamp: 2200 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 200, clientY: 30, pointerId: 7, timeStamp: 2250 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 200, clientY: 30, pointerId: 7, timeStamp: 2280 })
    );
    assert.equal(rafQueue.size, 0);
    assert.equal(cardEl().getAttribute('data-swipe-open'), 'false');
    assert.equal(parseTranslateX(bodyEl().style.transform), 0);
  });

  it('スワイプ削除と対局設定モーダル削除の共通確認モーダル集約・キャンセル時データ維持・5ストア一括削除・00100特例機能の維持を検証する', () => {
    const { storage, root, modalRoot, toastRoot } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });

      // 削除検証用セッション1（5人・半荘2戦・チップ・立替場代・3区分精算完了チェックすべて保持）
      store.createSession({
        id: 's-del-swipe',
        date: '2026-05-20',
        memo: 'スワイプ削除対象',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
      store.addHalfGame('s-del-swipe', {
        id: 'g-sw-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 45000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 15000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
      store.addHalfGame('s-del-swipe', {
        id: 'g-sw-2',
        entries: [
          { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
          { playerId: 'p3', seatOrder: 1, rawScore: 28000 },
          { playerId: 'p5', seatOrder: 2, rawScore: 22000 },
          { playerId: 'p1', seatOrder: 3, rawScore: 10000 },
        ],
      });
      store.updateSessionChips('s-del-swipe', { p1: 3, p2: -1, p3: -2, p4: 0, p5: 0 });
      store.updateSessionFeePayment('s-del-swipe', 'p1', 5000);
      const swSettlement = store.settleSession('s-del-swipe');
      for (const cat of ['total', 'score', 'fee']) {
        const catRes = swSettlement.categorySettlement(cat);
        for (const item of catRes) {
          store.toggleTransferSettled('s-del-swipe', cat, item.fromPlayerId(), item.toPlayerId());
          break;
        }
      }

      // 削除検証用セッション2（対局設定モーダル削除導線 & 残存データ非破壊の検証用）
      store.createSession({
        id: 's-del-modal',
        date: '2026-05-18',
        memo: 'モーダル削除対象',
        ruleId: 'rule-gotto',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
      store.addHalfGame('s-del-modal', {
        id: 'g-md-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 38000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 27000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 15000 },
        ],
      });
      store.updateSessionFeePayment('s-del-modal', 'p2', 4000);
      const mdTotalFirst = [...store.settleSession('s-del-modal').categorySettlement('total')][0];
      store.toggleTransferSettled(
        's-del-modal',
        'total',
        mdTotalFirst.fromPlayerId(),
        mdTotalFirst.toPlayerId()
      );
    });

    const snapshotBeforeCancel = storage.getItem('janbo_auto_state_v1');
    const parsedBefore = JSON.parse(snapshotBeforeCancel);
    assert.equal(parsedBefore.sessions.length, 2);
    assert.equal(
      parsedBefore.sessionParticipants.filter((p) => p.sessionId === 's-del-swipe').length,
      5
    );
    assert.equal(
      parsedBefore.halfGames.filter((g) => g.sessionId === 's-del-swipe').length,
      2
    );
    assert.equal(
      parsedBefore.halfGameEntries.filter(
        (e) => e.halfGameId === 'g-sw-1' || e.halfGameId === 'g-sw-2'
      ).length,
      8
    );
    assert.equal(
      parsedBefore.settledTransfers.filter((t) => t.sessionId === 's-del-swipe').length,
      3
    );

    const revealBySwipe = (sessionId) => {
      const body = root.querySelector(`.session-card-body[data-session-id="${sessionId}"]`);
      body.dispatchEvent(
        new FakeEvent('pointerdown', { clientX: 260, clientY: 36, pointerId: 31, timeStamp: 100 })
      );
      body.dispatchEvent(
        new FakeEvent('pointermove', { clientX: 150, clientY: 36, pointerId: 31, timeStamp: 180 })
      );
      body.dispatchEvent(
        new FakeEvent('pointerup', { clientX: 150, clientY: 36, pointerId: 31, timeStamp: 220 })
      );
    };

    // 1. 左スワイプから削除ボタン押下 -> 共通確認モーダル表示 -> キャンセル時は5ストア全データが完全維持されること
    revealBySwipe('s-del-swipe');
    const swipeDeleteBtn = root.querySelector(
      '[data-session-card="s-del-swipe"] .session-card-delete-btn'
    );
    swipeDeleteBtn.click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '対局セッションを削除');
    assert.equal(
      modalRoot.querySelector('.modal-message').textContent,
      '「2026-05-20」の対局とすべての半荘・精算記録を削除します。よろしいですか？'
    );
    assert.equal(
      modalRoot.querySelector('[data-action="confirm-modal-ok"]').textContent,
      '対局を削除する'
    );

    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(modalRoot.innerHTML, '');
    assert.equal(root.querySelectorAll('.session-card').length, 2);
    assert.equal(storage.getItem('janbo_auto_state_v1'), snapshotBeforeCancel);

    // キャンセル直後にカード本体を通常タップすると 00100 へ遷移でき、特例の符計算・役一覧・トップへ戻るボタンも正常動作する
    root.querySelector('.session-card-body[data-session-id="s-del-swipe"]').click();
    assert.equal(root.querySelector('.session-header-title').textContent, '2026-05-20');
    assert.ok(root.querySelector('[data-score-guide-actions]'));
    root.querySelector('[data-action="open-fu-guide"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '符計算・点数表');
    modalRoot.querySelector('[data-action="close-modal"]').click();
    root.querySelector('[data-action="open-yaku-guide"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '役一覧');
    modalRoot.querySelector('[data-action="close-modal"]').click();
    globalThis.window.scrollY = 180;
    root.querySelector('[data-action="scroll-to-top"]').click();
    assert.equal(globalThis.window.scrollY, 0);

    // 00500へ戻り、再度左スワイプ -> 削除 -> 承認で対象対局と関連5ストア（セッション・参加者・半荘・半荘明細・送金精算）を一括削除
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    revealBySwipe('s-del-swipe');
    root.querySelector('[data-session-card="s-del-swipe"] .session-card-delete-btn').click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();

    assert.match(toastRoot.textContent, /対局セッションを削除しました/);
    assert.deepEqual(
      root.querySelectorAll('.session-card').map((el) => el.dataset.sessionCard),
      ['s-del-modal']
    );
    const afterSwipeDel = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    assert.deepEqual(
      afterSwipeDel.sessions.map((s) => s.id),
      ['s-del-modal']
    );
    assert.equal(
      afterSwipeDel.sessionParticipants.some((p) => p.sessionId === 's-del-swipe'),
      false
    );
    assert.equal(afterSwipeDel.sessionParticipants.length, 4);
    assert.deepEqual(
      afterSwipeDel.halfGames.map((g) => g.id),
      ['g-md-1']
    );
    assert.equal(
      afterSwipeDel.halfGameEntries.every((e) => e.halfGameId === 'g-md-1'),
      true
    );
    assert.equal(afterSwipeDel.halfGameEntries.length, 4);
    assert.equal(
      afterSwipeDel.settledTransfers.every((t) => t.sessionId === 's-del-modal'),
      true
    );
    assert.equal(afterSwipeDel.settledTransfers.length, 1);
    assert.equal(afterSwipeDel.players.length, 5, 'プレイヤー台帳は削除されない');
    assert.equal(afterSwipeDel.rules.length, 5, '計算ルール台帳は削除されない');

    // 2. 00200（精算画面）の共通ヘッダー「対局設定」モーダル内削除導線も維持され、同一の確認モーダル文言・一括削除で 00500 空状態へ遷移する
    root.querySelector('.session-card-body[data-session-id="s-del-modal"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    root.querySelector('header [data-action="open-edit-session"]').click();
    modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '対局セッションを削除');
    assert.equal(
      modalRoot.querySelector('.modal-message').textContent,
      '「2026-05-18」の対局とすべての半荘・精算記録を削除します。よろしいですか？'
    );
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(root.querySelectorAll('.session-card').length, 0);
    assert.match(root.querySelector('.empty-state').textContent, /対局がありません/);
    const afterAllDel = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    assert.equal(afterAllDel.sessions.length, 0);
    assert.equal(afterAllDel.sessionParticipants.length, 0);
    assert.equal(afterAllDel.halfGames.length, 0);
    assert.equal(afterAllDel.halfGameEntries.length, 0);
    assert.equal(afterAllDel.settledTransfers.length, 0);
  });

  it('00500横スワイプ削除UIのCSS定量基準（touch-action: pan-y・削除ボタン44x44px以上・transformのCSSトランジション非競合・prefers-reduced-motion）を検証する', () => {
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');

    const sessionCardBlock = cssSource.match(/\.session-card\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(sessionCardBlock, /position:\s*relative;/);
    assert.match(sessionCardBlock, /overflow:\s*hidden;/);

    const sessionBodyBlock = cssSource.match(/\.session-card-body\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(sessionBodyBlock, /touch-action:\s*pan-y;/);
    assert.match(sessionBodyBlock, /background:\s*var\(--surface\);/);
    const bodyTransition = sessionBodyBlock.match(/transition:\s*([^;]+);/)?.[1] ?? '';
    assert.equal(
      /transform|all/.test(bodyTransition),
      false,
      '途中割り込み可能なスプリング追従を阻害する CSS transform transition を設けない'
    );

    const deleteBtnBlock = cssSource.match(/\.session-card-delete-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    const minWidthPx = Number(deleteBtnBlock.match(/min-width:\s*(\d+)px;/)?.[1]);
    const minHeightPx = Number(deleteBtnBlock.match(/min-height:\s*(\d+)px;/)?.[1]);
    const widthPx = Number(deleteBtnBlock.match(/(?:^|\s)width:\s*(\d+)px;/)?.[1]);
    assert.ok(minWidthPx >= 44, '背面削除ボタンの最小幅が44px以上である');
    assert.ok(minHeightPx >= 44, '背面削除ボタンの最小高さが44px以上である');
    assert.ok(widthPx >= 44, '背面削除ボタンの露出幅が44px以上である');

    assert.match(
      cssSource,
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.session-card-actions\s*\{\s*transition:\s*opacity/
    );
  });
});
