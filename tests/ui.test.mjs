import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { inflateSync } from 'node:zlib';
import { SingleFileHtmlBuilder } from '../scripts/build-index.mjs';
import { IosAssetGenerator } from '../scripts/generate-ios-assets.mjs';
import { JanboStore } from '../src/domain/index.js';
import { BackupFileExporter } from '../src/ui/BackupFileExporter.js';
import { CloudSyncClient } from '../src/ui/CloudSyncClient.js';
import { JanboApp } from '../src/ui/JanboApp.js';
import { MahjongHandDiagram } from '../src/ui/MahjongHandDiagram.js';
import { MahjongTile } from '../src/ui/MahjongTile.js';
import { NativeFileStorage } from '../src/ui/NativeFileStorage.js';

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

/**
 * `JanboApp` をマウントした独立テストハーネス環境を構築して返す。
 * グローバル `window`・`document`・`CSS.escape`・`FormData` を差し替え、初期ストア状態の投入に対応する。
 * @param {(store: JanboStore) => void} [seedFn] マウント前の初期データ投入コールバック
 * @param {{ referenceDate?: Date|string|(() => Date|string), location?: object|null, navigator?: object|null }} [appOptions] JanboApp追加オプション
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
  const windowListeners = new Map();
  globalThis.window = {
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
      return !event.defaultPrevented;
    },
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

/**
 * 共通テスト事前データとしてプリセット5種と5人のプレイヤー（`p1`: 山田＝自分、`p2`〜`p5`）を登録する。
 * 初回0人仕様のもとで対局・精算・スワイプ・通算成績を検証する各テストの標準台帳として用いる。
 * @param {JanboStore} store 初期データ投入先ストア
 */
function seedFivePlayersWithSelf(store) {
  store.initializeEmpty({ confirmed: true });
  store.registerInitialSelfPlayer({ id: 'p1', name: '山田' });
  store.addPlayer({ id: 'p2', name: '佐藤' });
  store.addPlayer({ id: 'p3', name: '鈴木' });
  store.addPlayer({ id: 'p4', name: '高橋' });
  store.addPlayer({ id: 'p5', name: '田中' });
}

describe('UI検証: 初回自分登録モーダル・その場JSON取込・4人未満新規対局起動・サンプル復元廃止・自分設定と場代なし収支表示 (00500 / 00400)', () => {
  it('初回起動0人時の初回自分登録モーダル（検証拒否・その場JSON自動判別取込・0人案内再起動）・4人未満新規対局作成・00400自分切替と0人初期化を検証する', async () => {
    const { root, modalRoot, toastRoot, storage, pressPhysicalKey } = mountTestApp(undefined, {
      referenceDate: '2026-06-01',
    });

    // 1. 初回起動直後（保存データ不在 → プレイヤー0人・対局0件）は 00500 上で初回自分登録モーダルが自動表示される
    assert.equal(root.querySelector('[data-average-rank-section]'), null);
    assert.ok(root.querySelector('[data-initial-self-guide]'));
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);

    const initModalForm = modalRoot.querySelector('form[data-modal-form="initial-self"]');
    assert.ok(initModalForm);
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '自分のプレイヤー登録');
    assert.equal(modalRoot.querySelectorAll('.btn-primary').length, 1);

    // 空文字（空白のみ）での登録送信は RULE-00500-003 により拒否されモーダル内にエラーバナーが表示される
    modalRoot.querySelector('#initial-self-name-input').value = '   ';
    initModalForm.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    assert.ok(modalRoot.querySelector('[data-initial-self-error]'));
    assert.match(toastRoot.textContent, /プレイヤー名/);

    // 17文字超過での登録送信も拒否される
    modalRoot.querySelector('#initial-self-name-input').value = 'あいうえおかきくけこさしすせそたち';
    modalRoot.querySelector('form[data-modal-form="initial-self"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(modalRoot.querySelector('[data-initial-self-error]'));

    // 2. 初回自分登録モーダル内には設定画面へ遷移する旧ボタンがなく、その場でJSONファイルを選択する導線があること
    assert.equal(modalRoot.querySelector('[data-action="open-settings-for-restore"]'), null);
    const modalImportLabel = modalRoot.querySelector('label[for="initial-self-json-import"]');
    const modalImportInput = modalRoot.querySelector('#initial-self-json-import');
    assert.ok(modalImportLabel);
    assert.equal(modalImportLabel.textContent.trim(), 'JSONデータ取込');
    assert.ok(modalImportInput);

    // 不正JSONを初回モーダルから選択すると設定画面へ移動せずモーダル内エラーバナーのみ表示し、背面画面へ重複エラーバナーを出さず既存0人状態を維持する
    modalImportInput.files = [{ name: 'broken.json', text: async () => '{"exportType":"unknown"}' }];
    modalImportInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    assert.ok(modalRoot.querySelector('[data-initial-self-error]'));
    assert.match(modalRoot.querySelector('[data-initial-self-error]').textContent, /JSONインポート失敗/);
    assert.equal(root.querySelector('.banner-error'), null, '背面画面へエラーバナーが二重表示されないこと');
    assert.equal(root.querySelector('h1').textContent, '雀卓');

    // モーダルを閉じて設定画面を開くとプレイヤー0人・エラーバナー残留なし・サンプルデータ復元ボタンが存在しないことを確認する
    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('.banner-error'), null, 'モーダル閉鎖後に背面エラーバナーが残留しないこと');
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelector('h1').textContent, '雀卓');
    assert.equal(
      root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').getAttribute('aria-current'),
      'page'
    );
    assert.equal(
      root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').getAttribute('aria-selected'),
      'true'
    );
    assert.equal(root.querySelector('[data-ledger-player-count]').textContent, '全0人');
    assert.match(root.querySelector('[data-ledger-player-list]').textContent, /プレイヤーが登録されていません/);
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    assert.ok(root.querySelector('[data-ledger-panel="data"]'));
    assert.equal(root.querySelector('[data-action="open-confirm-sample"]'), null);
    assert.equal(root.textContent.includes('サンプルデータ'), false);

    // 00400 から「← 対局一覧」で 00500 へ戻ると、まだ登録0人のため初回自分登録モーダルが再表示される
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    assert.ok(modalRoot.querySelector('form[data-modal-form="initial-self"]'));

    // モーダルを一度閉じても 00500 上の0人時案内バナーから再起動でき、かつ0人状態のまま「＋ 新規対局」も開けること
    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);

    // 3. 0人・対局0件状態で「＋ 新規対局」を開くと計算ルール初期値は先頭ルールであり、4人未満確定拒否を確認する
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '新規対局');
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-one-three');
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（0人）');
    assert.equal(modalRoot.querySelector('#session-title-input'), null);
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(modalRoot.querySelector('form[data-modal-form="session"]'), '0人での確定は拒否されモーダルが維持される');
    assert.match(toastRoot.textContent, /4人以上6人以下/);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 4. 00500 の0人時案内バナーから初回自分登録モーダルを再起動し、「山田」を登録＋自分設定する
    root.querySelector('[data-action="open-initial-self-modal"]').click();
    assert.ok(modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    modalRoot.querySelector('#initial-self-name-input').value = '山田';
    modalRoot.querySelector('form[data-modal-form="initial-self"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('[data-self-unset-guide]'), null);

    // 5. 登録プレイヤー1人（自分=山田）状態で「＋ 新規対局」を開くと山田が初期選択されており、別モーダル（変更・追加）からの新規追加（ボタン＋Enterキー）で4人にして対局作成できる
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（1人）');
    assert.match(modalRoot.querySelector('[data-session-selected-list]').textContent, /山田/);

    modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    const searchInput = modalRoot.querySelector('[data-session-member-search]');
    searchInput.value = '佐藤';
    searchInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    modalRoot.querySelector('[data-action="quick-add-member-from-search"]').click();
    searchInput.value = '鈴木';
    searchInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    modalRoot.querySelector('[data-action="quick-add-member-from-search"]').click();
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（3人）');
    modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（3人）');

    // 3人での確定もエラー拒否される
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(modalRoot.querySelector('form[data-modal-form="session"]'));

    // 4人目をメンバー選択モーダルの検索入力欄 Enter キーで即時追加し、計算ルールを Mリーグルール に変更して作成確定すると 00100 スコア帳画面へ遷移する
    modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    const searchInput2 = modalRoot.querySelector('[data-session-member-search]');
    searchInput2.value = '高橋';
    searchInput2.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    const enterAddEv = pressPhysicalKey(searchInput2, 'Enter');
    assert.equal(enterAddEv.defaultPrevented, true);
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（4人）');
    modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    modalRoot.querySelector('#session-rule-input').value = 'rule-mleague';

    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('.session-header-title').textContent, '2026-06-01');
    assert.equal(
      root.querySelector('.session-header-sub').textContent,
      '0半荘 / Mリーグルール (0.1pt・トビなし)'
    );
    assert.equal(root.querySelector('[data-action="toggle-self-player"]'), null);

    // 6. 00500 に戻って再度「＋ 新規対局」を開くと直近対局の計算ルール（Mリーグルール）が初期選択されること、および 00400 プレイヤー台帳1箇所での「自分」切替・解除の検証
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-mleague');
    modalRoot.querySelector('[data-action="close-modal"]').click();
    const selfPlayerId = JSON.parse(storage.getItem('janbo_auto_state_v1')).selfPlayerId;
    assert.ok(selfPlayerId);
    assert.ok(root.querySelector('[data-session-self]'));

    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    const ledgerSelfBtns = () => root.querySelectorAll('[data-action="toggle-self-player"]');
    assert.equal(ledgerSelfBtns().length, 4);
    assert.equal(ledgerSelfBtns()[0].getAttribute('aria-pressed'), 'true');
    assert.equal(ledgerSelfBtns()[1].getAttribute('aria-pressed'), 'false');

    // 2人目（佐藤）へ切り替え → 再度クリックで未設定(null)へ解除 → 00500で設定案内バナー表示
    const secondPlayerId = ledgerSelfBtns()[1].dataset.playerId;
    root.querySelector(`[data-action="toggle-self-player"][data-player-id="${secondPlayerId}"]`).click();
    assert.equal(ledgerSelfBtns()[0].getAttribute('aria-pressed'), 'false');
    assert.equal(ledgerSelfBtns()[1].getAttribute('aria-pressed'), 'true');

    root.querySelector(`[data-action="toggle-self-player"][data-player-id="${secondPlayerId}"]`).click();
    assert.equal(ledgerSelfBtns()[1].getAttribute('aria-pressed'), 'false');

    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    const guide = root.querySelector('[data-self-unset-guide]');
    assert.ok(guide);
    assert.equal(guide.hasAttribute('data-initial-self-guide'), false);
    assert.equal(root.querySelectorAll('[data-session-self]').length, 0);

    // 案内導線から 00400 を開き、未対局メンバーを追加して自分に設定後に削除すると null へ連動解除される
    guide.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('#new-player-name').value = '未対局メンバー';
    root.querySelector('form[data-form="add-player"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const allBtnsAfterAdd = ledgerSelfBtns();
    const addedPid = allBtnsAfterAdd[allBtnsAfterAdd.length - 1].dataset.playerId;
    root.querySelector(`[data-action="toggle-self-player"][data-player-id="${addedPid}"]`).click();
    assert.equal(
      root.querySelector(`[data-action="toggle-self-player"][data-player-id="${addedPid}"]`).getAttribute('aria-pressed'),
      'true'
    );
    root.querySelector(`[data-action="open-edit-player"][data-player-id="${addedPid}"]`).click();
    modalRoot.querySelector(`[data-action="confirm-delete-player"][data-player-id="${addedPid}"]`).click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(
      ledgerSelfBtns().every((btn) => btn.getAttribute('aria-pressed') === 'false'),
      true
    );

    // 全データ初期化の確認文言（固定メンバー名なし・0人0件明記）と初期化後の0人・0件・00500初回自分登録モーダル再起動を検証
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    root.querySelector('[data-action="open-confirm-init"]').click();
    assert.equal(
      modalRoot.querySelector('.modal-message').textContent,
      'すべての対局・カスタムルール・登録プレイヤーを削除し、プリセット計算ルール10種（4人用5種・3人用3種・フリー用2種）のみ（プレイヤー0人・対局0件）の状態へ初期化します。よろしいですか？'
    );
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="players"]').click();
    assert.equal(root.querySelector('[data-ledger-player-count]').textContent, '全0人');

    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(root.querySelectorAll('.session-card').length, 0);
    assert.ok(modalRoot.querySelector('form[data-modal-form="initial-self"]'));
  });

  it('初回自分登録モーダルから設定画面へ移動せずその場で全バックアップJSONの上書き復元および対局JSONの自動判別インポートを実行できること (RULE-00500-003 / RULE-00400-011)', async () => {
    const seedStore = new JanboStore();
    seedStore.initializeEmpty({ confirmed: true });
    seedStore.addPlayer({ id: 'p-imp-1', name: '山田' });
    seedStore.addPlayer({ id: 'p-imp-2', name: '佐藤' });
    seedStore.addPlayer({ id: 'p-imp-3', name: '鈴木' });
    seedStore.addPlayer({ id: 'p-imp-4', name: '高橋' });
    seedStore.setSelfPlayer('p-imp-1');
    seedStore.createSession({
      id: 'sess-imp-1',
      date: '2026-05-20',
      ruleId: 'rule-one-three',
      playerIds: ['p-imp-1', 'p-imp-2', 'p-imp-3', 'p-imp-4'],
      rate: 50,
      chipPrice: 100,
    });
    const backupJsonForInitial = seedStore.exportJson();
    const sessionJsonForInitial = seedStore.exportSessionJson('sess-imp-1');

    // 1. 全バックアップJSONを初回モーダルからその場で上書き復元できる（失敗後に続けて正常復元しても背面エラーバナーが残留せず 00500 に反映）
    const backupEnv = mountTestApp(undefined, { referenceDate: '2026-06-01' });
    const badBackupInput = backupEnv.modalRoot.querySelector('#initial-self-json-import');
    assert.ok(badBackupInput);
    badBackupInput.files = [{ name: 'bad.json', text: async () => '{invalid' }];
    badBackupInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(backupEnv.modalRoot.querySelector('[data-initial-self-error]'));
    assert.equal(backupEnv.root.querySelector('.banner-error'), null);

    const backupInput = backupEnv.modalRoot.querySelector('#initial-self-json-import');
    assert.ok(backupInput);
    backupInput.files = [{ name: 'janbo-auto-backup-2026-05-20.json', text: async () => backupJsonForInitial }];
    backupInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(backupEnv.modalRoot.querySelector('#janbo-modal-title').textContent, 'JSONバックアップをインポート');
    backupEnv.modalRoot.querySelector('[data-action="confirm-backup-overwrite"]').click();
    assert.equal(backupEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(backupEnv.root.querySelector('.banner-error'), null);
    assert.equal(backupEnv.root.querySelector('h1').textContent, '雀卓');
    assert.equal(backupEnv.root.querySelectorAll('[data-session-card]').length, 1);
    const savedBackupState = JSON.parse(backupEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(savedBackupState.players.length, 4);
    assert.equal(savedBackupState.selfPlayerId, 'p-imp-1');

    // 2. 対局JSONも初回モーダルからその場で自動判別インポートできる（00400へ移動せず 00500 に反映）
    const sessionEnv = mountTestApp(undefined, { referenceDate: '2026-06-01' });
    const sessionInput = sessionEnv.modalRoot.querySelector('#initial-self-json-import');
    assert.ok(sessionInput);
    sessionInput.files = [
      { name: 'janbo-auto-session-2026-05-20-sess-imp-1.json', text: async () => sessionJsonForInitial },
    ];
    sessionInput.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(sessionEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '対局JSONをインポート');
    sessionEnv.modalRoot.querySelector('[data-action="confirm-session-import"]').click();
    assert.equal(sessionEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(sessionEnv.root.querySelector('h1').textContent, '雀卓');
    assert.equal(sessionEnv.root.querySelectorAll('[data-session-card]').length, 1);
    const savedSessionState = JSON.parse(sessionEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(savedSessionState.players.length, 4);
    assert.equal(savedSessionState.sessions.length, 1);
  });

  it('00500の同日複数対局を含む1対局1独立カード分離・左右2カラム・場代を含まない収支表示・破損データ停止とリカバリ画面を検証する', () => {
    const { root } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);

      // s-win: 2026-05-10（先登録）・p1 参加・2戦（合計pt=+15pt=+750円, チップ+2枚=+400円 -> 場代なし収支 +1,150円 / 立替場代4,000円は収支に含めない）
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

      // s-same-day-2: 同日 2026-05-10（後登録）・p1 不参加
      store.createSession({
        id: 's-same-day-2',
        date: '2026-05-10',
        ruleId: 'rule-gotto',
        playerIds: ['p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });

      // s-bench: p1 参加メンバーだが0戦・場代8,000円均等割り -> 場代なし収支は 0円 (tone-zero)、平均着順は「—」(tone-zero)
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
    assert.equal(root.textContent.includes('実質収支'), false);

    // 4対局すべてが1対局1独立カードとして新しい日付順・同日新しい登録順で並び、多重枠入れ子を持たないこと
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
    for (const card of sessionCards) {
      assert.equal(card.querySelectorAll('.card').length, 0);
    }

    // s-absent: 自分不参加のため自分成績欄を表示しない
    const absentCard = root.querySelector('[data-action="open-session"][data-session-id="s-absent"]');
    assert.equal(absentCard.querySelector('.session-card-left .session-card-members').textContent, '佐藤・鈴木・高橋・田中');
    assert.equal(absentCard.querySelector('[data-session-self]'), null);
    assert.equal(absentCard.querySelector('[data-session-self-ranks]'), null);

    // s-win: 左カラム下段2行（平均着順 2.25・場代を含まない収支 +1,150円）と右カラム下段縦4行（1着1回・2着0回・3着1回・4着0回）
    const winCard = root.querySelector('[data-action="open-session"][data-session-id="s-win"]');
    const winLeftSelf = winCard.querySelector('.session-card-left [data-session-self]');
    const winRightRanks = winCard.querySelector('.session-card-right [data-session-self-ranks]');
    assert.ok(winLeftSelf);
    assert.ok(winRightRanks);
    assert.deepEqual(
      winLeftSelf.querySelectorAll('.session-self-label').map((el) => el.textContent.trim()),
      ['平均着順', '合計P']
    );
    const winAvg = winLeftSelf.querySelector('[data-session-self-avg]');
    const winBalance = winLeftSelf.querySelector('[data-session-self-balance]');
    assert.equal(winAvg.textContent, '2.25');
    assert.equal(winAvg.classList.contains('tone-positive'), true);
    assert.equal(winBalance.textContent, '+1,150P');
    assert.equal(winBalance.classList.contains('tone-positive'), true);

    const expectedWinRanks = [
      { rank: '1', label: '1着', count: '1', tone: 'tone-positive' },
      { rank: '2', label: '2着', count: '0', tone: 'tone-zero' },
      { rank: '3', label: '3着', count: '1', tone: 'tone-positive' },
      { rank: '4', label: '4着', count: '0', tone: 'tone-zero' },
    ];
    const winRankRows = winRightRanks.querySelectorAll('[data-session-self-rank-row]');
    assert.equal(winRankRows.length, 4);
    for (let idx = 0; idx < expectedWinRanks.length; idx += 1) {
      const exp = expectedWinRanks[idx];
      const row = winRankRows[idx];
      assert.equal(row.querySelector('.session-rank-label').textContent, exp.label);
      const countEl = row.querySelector(`[data-session-self-rank="${exp.rank}"]`);
      assert.equal(countEl.textContent, exp.count);
      assert.equal(countEl.classList.contains(exp.tone), true);
      assert.equal(row.querySelector('.session-rank-unit').textContent, '回');
    }

    // s-bench: 0戦時の平均着順「—」(tone-zero)、場代負担2,000円があっても場代なし収支は「0円」(tone-zero)
    const benchCard = root.querySelector('[data-action="open-session"][data-session-id="s-bench"]');
    const benchAvg = benchCard.querySelector('[data-session-self-avg]');
    const benchBalance = benchCard.querySelector('[data-session-self-balance]');
    assert.equal(benchAvg.textContent, '—');
    assert.equal(benchAvg.classList.contains('tone-zero'), true);
    assert.equal(benchBalance.textContent, '0P');
    assert.equal(benchBalance.classList.contains('tone-zero'), true);

    // s-win を開くと 00100 フッター「収支」行も場代を含まない +1,150 になること
    winCard.click();
    assert.equal(root.querySelector('[data-score-footer-balance="p1"]').textContent, '+1,150');

    // 破損した自分プレイヤーID保存時は暗黙上書きせずデータ整合性エラー画面で停止し、サンプル復元ボタンを表示せず全データ初期化から復旧できること
    const brokenEnv = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
    });
    const tampered = JSON.parse(brokenEnv.storage.getItem('janbo_auto_state_v1'));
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
    assert.equal(bRoot.querySelector('[data-action="open-confirm-sample"]'), null);
    assert.equal(brokenEnv.storage.getItem('janbo_auto_state_v1'), tamperedText);

    // エラー画面から「全データを初期化」承認直後に 00500 へ復帰し、0人のため初回自分登録モーダルが自動表示される
    bRoot.querySelector('[data-action="open-confirm-init"]').click();
    bModal.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.ok(bModal.querySelector('form[data-modal-form="initial-self"]'));
  });
});

describe('UI検証: 対局スコア帳(00100)の単価設定集約・チップ行起動集約と対局精算(00200)の単一最終精算送金リスト・7項目内訳 (RULE-00100-015〜018 / RULE-00200-002〜007)', () => {
  it('00100のツールバー内レート・チップ単価設定集約（縦2段コンパクト・モーダルなし下部固定キーパッド・不正値拒否）とチップ行起動集約、および00200の単価撤去と7項目内訳全件突合を検証する', () => {
    const { root, modalRoot, toastRoot, storage, pressPhysicalKey } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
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

    // 1. 00100 スコア帳画面の構成: 上部に対局スコア帳（ツールバー内にレート枠・チップ枠・＋半荘追加を横1列配置）、下部に符計算・役一覧
    root.querySelector('[data-action="open-session"][data-session-id="s-settle"]').click();
    const mainChildren00100 = root.querySelector('#main-content').children;
    assert.equal(mainChildren00100.length, 3);
    assert.equal(mainChildren00100[0].classList.contains('session-header-info'), true);
    assert.equal(mainChildren00100[1].classList.contains('score-card'), true);
    assert.equal(mainChildren00100[2].hasAttribute('data-score-guide-actions'), true);
    assert.equal(mainChildren00100[1].querySelectorAll('.card').length, 0);
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);

    // 1日の対局画面（00100・00200）も他画面と同一の1行固定ヘッダーと1行対局情報バー構成であること
    assert.ok(root.querySelector('.app-shell.has-fixed-header.has-session-fab'));
    assert.ok(root.querySelector('header.app-header.app-header-fixed .session-fixed-header-row'));
    const backToSessionsBtn = root.querySelector('header .header-back-btn[data-action="switch-screen"][data-screen="00500"]');
    assert.ok(backToSessionsBtn);
    assert.equal(backToSessionsBtn.textContent.trim(), '←');
    assert.equal(backToSessionsBtn.getAttribute('aria-label'), '対局一覧へ戻る');
    const fabAddGameBtn = root.querySelector('.session-fab-btn[data-action="open-new-game-modal"]');
    assert.ok(fabAddGameBtn);
    assert.equal(fabAddGameBtn.textContent.trim(), '＋');
    assert.equal(fabAddGameBtn.getAttribute('aria-label'), '半荘を追加');

    // スコア帳カード上部ツールバーにはレート・チップ単価設定枠の2要素のみを集約し、操作ボタンは置かないこと
    const toolbar = root.querySelector('[data-score-toolbar]');
    assert.ok(toolbar);
    assert.equal(toolbar.querySelectorAll('button').length, 0);
    const allChipTriggers = root.querySelectorAll('[data-action="open-chip-modal"]');
    assert.ok(allChipTriggers.length > 0);
    for (const trigger of allChipTriggers) {
      assert.ok(trigger.closest('tfoot tr.chip-row'), 'チップ起動要素はすべて表フッターのチップ行内に集約される');
    }

    // レート・チップ単価設定欄（ツールバー内の縦2段コンパクト2枠、見出し・プリセットなし、inputmode="none"、role="group"）
    const unitPriceGroup = toolbar.querySelector('[data-unit-price-card]');
    assert.ok(unitPriceGroup);
    assert.equal(unitPriceGroup.getAttribute('role'), 'group');
    assert.equal(unitPriceGroup.classList.contains('card'), false);
    assert.equal(unitPriceGroup.querySelector('h2'), null);
    assert.equal(unitPriceGroup.querySelectorAll('button').length, 0);
    assert.equal(root.querySelectorAll('[data-action="set-rate-preset"]').length, 0);
    assert.equal(root.querySelectorAll('[data-action="set-chip-price-preset"]').length, 0);
    assert.equal(unitPriceGroup.children.length, 2);

    const rateBox = unitPriceGroup.querySelector('[data-unit-price-box="rate"]');
    const chipPriceBox = unitPriceGroup.querySelector('[data-unit-price-box="chip-price"]');
    assert.ok(rateBox);
    assert.ok(chipPriceBox);
    assert.equal(unitPriceGroup.children[0], rateBox);
    assert.equal(unitPriceGroup.children[1], chipPriceBox);
    assert.equal(rateBox.querySelector('label').getAttribute('for'), 'rate-input');
    assert.equal(rateBox.querySelector('label').textContent.trim(), '換算');
    assert.equal(rateBox.querySelector('.unit-price-unit').textContent.trim(), 'P/pt');
    assert.equal(chipPriceBox.querySelector('label').getAttribute('for'), 'chip-price-input');
    assert.equal(chipPriceBox.querySelector('label').textContent.trim(), 'チップ');
    assert.equal(chipPriceBox.querySelector('.unit-price-unit').textContent.trim(), 'P/枚');

    const rateInput = root.querySelector('#rate-input');
    const chipPriceInput = root.querySelector('#chip-price-input');
    assert.ok(rateInput);
    assert.ok(chipPriceInput);
    assert.equal(rateInput.getAttribute('inputmode'), 'none');
    assert.equal(chipPriceInput.getAttribute('inputmode'), 'none');
    assert.equal(rateInput.value, '50');
    assert.equal(chipPriceInput.value, '200');
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);

    // 枠クリックでモーダルを開かず下部固定アプリ内数値キーパッドが起動し、カーソルが末尾へ移動し、±キーは無効であること
    rateInput.selectionStart = 0;
    rateBox.click();
    assert.equal(modalRoot.innerHTML, '');
    const unitDock = root.querySelector('[data-unit-price-keypad]');
    assert.ok(unitDock);
    assert.equal(root.querySelector('[data-unit-price-box="rate"]').classList.contains('is-keypad-active'), true);
    assert.equal(root.ownerDocument.activeElement, root.querySelector('#rate-input'));
    assert.equal(root.querySelector('#rate-input').selectionStart, 2);
    assert.equal(unitDock.querySelector('[data-keypad-key="sign"]').disabled, true);

    // ▶移動でチップ枠へ移った際もカーソルが末尾へ来ること
    root.querySelector('#chip-price-input').selectionStart = 0;
    unitDock.querySelector('[data-keypad-key="next"]').click();
    assert.equal(root.querySelector('#chip-price-input').selectionStart, 3);
    unitDock.querySelector('[data-keypad-key="prev"]').click();
    assert.equal(root.querySelector('#rate-input').selectionStart, 2);

    // 選択直後1打鍵上書き・2打鍵目以降追記・±無効・確定でレート100円へ反映されること
    const pressUnitKey = (key) => {
      const btn = root.querySelector(`[data-unit-price-keypad] [data-keypad-key="${key}"]`);
      assert.ok(btn, `単価キーパッドキー ${key} が存在すること`);
      btn.click();
    };
    pressUnitKey('1');
    pressUnitKey('0');
    pressUnitKey('0');
    pressUnitKey('sign');
    assert.equal(root.querySelector('#rate-input').value, '100');
    pressUnitKey('submit');
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '100');
    assert.equal(root.querySelector('[data-score-footer-balance="p1"]').textContent, '+3,500');

    // 空欄確定エラー拒否（キーパッド維持・保存値維持）および外側タップによる未確定値破棄閉鎖
    root.querySelector('[data-unit-price-box="rate"]').click();
    pressUnitKey('clear');
    assert.equal(root.querySelector('#rate-input').value, '');
    pressUnitKey('submit');
    assert.match(toastRoot.textContent, /換算/);
    assert.ok(root.querySelector('[data-unit-price-keypad]'));
    pressUnitKey('9');
    assert.equal(root.querySelector('#rate-input').value, '9');
    root.querySelector('.score-table').click();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '100');

    // 物理キーボード併用（許可外キー抑止・1打鍵上書き・Enter確定・Escape破棄）および ◀ / ▶ 移動
    root.querySelector('[data-unit-price-box="rate"]').click();
    const activeRateInput = root.querySelector('#rate-input');
    const blockedMinus = pressPhysicalKey(activeRateInput, '-');
    assert.equal(blockedMinus.defaultPrevented, true);
    const blockedAlpha = pressPhysicalKey(activeRateInput, 'x');
    assert.equal(blockedAlpha.defaultPrevented, true);
    pressUnitKey('5');
    pressUnitKey('0');
    pressUnitKey('next');
    assert.equal(root.querySelector('[data-unit-price-box="chip-price"]').classList.contains('is-keypad-active'), true);
    pressUnitKey('5');
    pressUnitKey('0');
    pressUnitKey('0');
    pressPhysicalKey(root.querySelector('#chip-price-input'), 'Enter');
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '50');
    assert.equal(root.querySelector('#chip-price-input').value, '500');
    assert.equal(root.querySelector('[data-score-footer-balance="p1"]').textContent, '+1,750');

    // Escapeキーで未確定編集を破棄して閉じ、チップ単価を200へ復元する
    root.querySelector('[data-unit-price-box="chip-price"]').click();
    pressUnitKey('9');
    pressUnitKey('9');
    pressPhysicalKey(root.querySelector('#chip-price-input'), 'Escape');
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#chip-price-input').value, '500');

    root.querySelector('[data-unit-price-box="chip-price"]').click();
    pressUnitKey('2');
    pressUnitKey('0');
    pressUnitKey('0');
    pressUnitKey('submit');
    assert.equal(root.querySelector('#chip-price-input').value, '200');

    // 単価編集中に他操作（＋ 半荘追加）を押してモーダルをキャンセルしても、未確定値と下部固定キーパッドが残留しないこと
    root.querySelector('[data-unit-price-box="rate"]').click();
    pressUnitKey('7');
    pressUnitKey('7');
    assert.equal(root.querySelector('#rate-input').value, '77');
    root.querySelector('[data-action="open-new-game-modal"]').click();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '50');
    assert.equal(root.querySelector('[data-unit-price-box="rate"]').classList.contains('is-keypad-active'), false);
    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '50');

    // #rate-input への直接 focus()（focusin経路）でキーパッドが起動しフォーカスが維持され物理1打鍵上書きできること
    const directRateInput = root.querySelector('#rate-input');
    directRateInput.focus();
    assert.ok(root.querySelector('[data-unit-price-keypad]'));
    assert.equal(root.ownerDocument.activeElement, directRateInput);
    pressPhysicalKey(directRateInput, '8');
    assert.equal(directRateInput.value, '8');

    // #app 外側の document.body クリックでも未確定値を破棄してキーパッドが閉じること
    root.ownerDocument.body.click();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '50');

    // チップ単価が安全整数超過の場合はレートのみ部分保存されず双方の確定が拒否されること
    root.querySelector('[data-unit-price-box="rate"]').click();
    pressUnitKey('8');
    pressUnitKey('0');
    pressUnitKey('next');
    const hugeChipInput = root.querySelector('#chip-price-input');
    hugeChipInput.value = '99999999999999999999';
    hugeChipInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    pressUnitKey('submit');
    assert.match(toastRoot.textContent, /チップ換算/);
    assert.ok(root.querySelector('[data-unit-price-keypad]'));
    const savedState = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    const savedSession = savedState.sessions.find((item) => item.id === 's-settle');
    assert.equal(savedSession.rate, 50);
    assert.equal(savedSession.chipPrice, 200);
    root.ownerDocument.body.click();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '50');
    assert.equal(root.querySelector('#chip-price-input').value, '200');

    // 単価編集中に 00200 タブへ切り替えても未確定値が破棄され、戻ったときにキーパッドが残らないこと
    root.querySelector('[data-unit-price-box="rate"]').click();
    pressUnitKey('9');
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '50');

    // フッター行見出しと各メンバー枚数セルの双方からチップ入力ポップアップが開くこと
    root.querySelector('.chip-row-trigger').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title')?.textContent, 'チップ');
    assert.equal(modalRoot.querySelector('[data-chip-wrap="p1"]').classList.contains('is-keypad-active'), true);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    root.querySelector('.chip-cell-btn[data-player-id="p3"]').click();
    assert.equal(modalRoot.querySelector('[data-chip-wrap="p3"]').classList.contains('is-keypad-active'), true);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 00100 スコア帳フッターは「合計pt・チップ・合計P」の3行で平均着順は非表示
    const scoreFooterHeaders = root
      .querySelectorAll('.score-table tfoot th')
      .map((th) => th.textContent.trim());
    assert.deepEqual(scoreFooterHeaders, ['合計pt', 'チップ', '合計P']);
    assert.equal(root.textContent.includes('平均着順'), false);
    assert.equal(root.textContent.includes('実質収支'), false);

    // 対局設定モーダルにも換算設定欄が存在しないこと
    root.querySelector('header [data-action="open-edit-session"]').click();
    assert.equal(modalRoot.querySelector('#rate-input'), null);
    assert.equal(modalRoot.querySelector('#chip-price-input'), null);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 2. 00200 対局集計画面へタブ切替: 換算設定欄と旧場代精算列が撤去され、メンバー別集計内訳7項目で構成されること
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-unit-price-card]'), null);
    assert.equal(root.querySelector('#rate-input'), null);
    assert.equal(root.querySelector('#chip-price-input'), null);
    assert.equal(root.querySelector('[data-numeric-keypad]'), null);
    assert.equal(root.textContent.includes('実質収支'), false);
    assert.equal(root.textContent.includes('点棒+チップ'), false);
    assert.equal(root.textContent.includes('場代精算'), false);

    const desktopHeaders = root
      .querySelectorAll('.desktop-table-wrap .data-table thead th')
      .map((th) => th.textContent.trim());
    assert.deepEqual(desktopHeaders, [
      'プレイヤー',
      '参加半荘',
      '平均着順',
      '合計pt',
      '合計P',
      '場代負担',
      '場代立替',
      '差引',
    ]);

    const firstMobileRow = root.querySelector('.mobile-breakdown-list .flat-breakdown-row');
    assert.equal(firstMobileRow.querySelector('.flat-breakdown-metric-label').textContent.trim(), '差引');
    const firstMobileLabels = firstMobileRow
      .querySelectorAll('.kv-pair .muted')
      .map((el) => el.textContent.trim());
    assert.deepEqual(firstMobileLabels, ['参加半荘', '平均着順', '合計pt', '合計P', '場代負担', '場代立替']);

    // 全5メンバーのデスクトップ・モバイル7項目値およびトーンクラス全件突合
    const expectedRows = [
      { id: 'p1', name: '山田', games: '1戦', gTone: 'tone-positive', avg: '1.50', aTone: 'tone-positive', pt: '+35', bal: '+1,750P', bTone: 'tone-positive', share: '0P', paid: '0P', net: '+1,750P', nTone: 'tone-positive' },
      { id: 'p2', name: '佐藤', games: '1戦', gTone: 'tone-positive', avg: '1.50', aTone: 'tone-positive', pt: '+35', bal: '+1,750P', bTone: 'tone-positive', share: '0P', paid: '0P', net: '+1,750P', nTone: 'tone-positive' },
      { id: 'p3', name: '鈴木', games: '1戦', gTone: 'tone-positive', avg: '3.00', aTone: 'tone-negative', pt: '-20', bal: '-1,000P', bTone: 'tone-negative', share: '0P', paid: '0P', net: '-1,000P', nTone: 'tone-negative' },
      { id: 'p4', name: '高橋', games: '1戦', gTone: 'tone-positive', avg: '4.00', aTone: 'tone-negative', pt: '-50', bal: '-2,500P', bTone: 'tone-negative', share: '0P', paid: '0P', net: '-2,500P', nTone: 'tone-negative' },
      { id: 'p5', name: '田中', games: '0戦', gTone: 'tone-zero', avg: '—', aTone: 'tone-zero', pt: '0', bal: '0P', bTone: 'tone-zero', share: '0P', paid: '0P', net: '0P', nTone: 'tone-zero' },
    ];
    for (const exp of expectedRows) {
      const tr = root.querySelector(`[data-settlement-row="${exp.id}"]`);
      assert.equal(tr.querySelector('th').textContent, exp.name);
      assert.equal(root.querySelector(`[data-settlement-games="${exp.id}"]`).textContent, exp.games);
      assert.equal(root.querySelector(`[data-settlement-games="${exp.id}"]`).classList.contains(exp.gTone), true);
      assert.equal(root.querySelector(`[data-settlement-avg-rank="${exp.id}"]`).textContent, exp.avg);
      assert.equal(root.querySelector(`[data-settlement-avg-rank="${exp.id}"]`).classList.contains(exp.aTone), true);
      assert.equal(root.querySelector(`[data-settlement-points="${exp.id}"]`).textContent, exp.pt);
      assert.equal(root.querySelector(`[data-settlement-balance="${exp.id}"]`).textContent, exp.bal);
      assert.equal(root.querySelector(`[data-settlement-balance="${exp.id}"]`).classList.contains(exp.bTone), true);
      assert.equal(root.querySelector(`[data-settlement-fee-share="${exp.id}"]`).textContent, exp.share);
      assert.equal(root.querySelector(`[data-settlement-fee-paid="${exp.id}"]`).textContent, exp.paid);
      assert.equal(root.querySelector(`[data-settlement-net="${exp.id}"]`).textContent, exp.net);
      assert.equal(root.querySelector(`[data-settlement-net="${exp.id}"]`).classList.contains(exp.nTone), true);

      assert.equal(root.querySelector(`[data-mobile-games="${exp.id}"]`).textContent, exp.games);
      assert.equal(root.querySelector(`[data-mobile-games="${exp.id}"]`).classList.contains(exp.gTone), true);
      assert.equal(root.querySelector(`[data-mobile-avg-rank="${exp.id}"]`).textContent, exp.avg);
      assert.equal(root.querySelector(`[data-mobile-avg-rank="${exp.id}"]`).classList.contains(exp.aTone), true);
      assert.equal(root.querySelector(`[data-mobile-points="${exp.id}"]`).textContent, exp.pt);
      assert.equal(root.querySelector(`[data-mobile-balance="${exp.id}"]`).textContent, exp.bal);
      assert.equal(root.querySelector(`[data-mobile-fee-share="${exp.id}"]`).textContent, exp.share);
      assert.equal(root.querySelector(`[data-mobile-fee-paid="${exp.id}"]`).textContent, exp.paid);
      assert.equal(root.querySelector(`[data-mobile-net="${exp.id}"]`).textContent, exp.net);
      assert.equal(root.querySelector(`[data-mobile-net="${exp.id}"]`).classList.contains(exp.nTone), true);
    }

    const zeroTotalFeeEl = root.querySelector('[data-settlement-total-fee]');
    assert.equal(zeroTotalFeeEl.textContent, '場代総額: 0P');
    assert.equal(zeroTotalFeeEl.classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('#fee-paid-p1').getAttribute('inputmode'), 'none');
    assert.equal(root.querySelector('#fee-paid-p1').dataset.numericMode, 'signed-int');
  });

  it('00200の立替場代5方式・単一「最終精算送金リスト」カード・完了チェックと条件変更クリア・不一致抑止・精算テキスト全行一致・旧データ互換と異常停止を検証する', () => {
    const { root, modalRoot, storage } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 's-single-ui',
        date: '2026-05-22',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 200,
      });
      // 第1戦: p1=40000(+60pt=+3000), p2=30000(+10pt=+500), p3=20000(-20pt=-1000), p4=10000(-50pt=-2500), p5抜け番0戦
      store.addHalfGame('s-single-ui', {
        id: 'g1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
      // 場代: p2が4000円立替、初期方式は5人対局のため参加半荘数按分（p1..p4各1000円負担、p5は0円負担）
      store.updateSessionFeePayment('s-single-ui', 'p2', 4000);
    });

    root.querySelector('[data-action="open-session"][data-session-id="s-single-ui"]').click();
    assert.equal(root.querySelector('[data-score-footer-balance="p1"]').textContent, '+3,000');

    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();

    // 1. 単一の「ポイント移動リスト」カードのみが表示され、旧3区分カードや多重枠入れ子が存在せず、プライマリボタンは1箇所のみ
    assert.equal(root.querySelectorAll('[data-settlement-card]').length, 0);
    const finalCards = root.querySelectorAll('[data-final-settlement-card]');
    assert.equal(finalCards.length, 1);
    assert.equal(finalCards[0].querySelector('.card-title').textContent.trim(), 'ポイント移動リスト');
    assert.equal(finalCards[0].querySelectorAll('.card').length, 0);
    assert.equal(finalCards[0].querySelectorAll('.empty-state').length, 0);
    const primaryBtns = root.querySelectorAll('.btn-primary');
    assert.equal(primaryBtns.length, 1);
    assert.equal(primaryBtns[0].dataset.action, 'copy-settlement-text');
    assert.equal(primaryBtns[0].disabled, false);

    // 2. 場代除外の「合計P」と一括相殺後の「差引」および最小移動明細2件の全件突合
    assert.equal(root.querySelector('[data-settlement-balance="p1"]').textContent, '+3,000P');
    assert.equal(root.querySelector('[data-settlement-fee-share="p1"]').textContent, '1,000P');
    assert.equal(root.querySelector('[data-settlement-fee-paid="p2"]').textContent, '4,000P');
    assert.equal(root.querySelector('[data-settlement-net="p1"]').textContent, '+2,000P');
    assert.equal(root.querySelector('[data-settlement-net="p2"]').textContent, '+3,500P');
    assert.equal(root.querySelector('[data-settlement-net="p3"]').textContent, '-2,000P');
    assert.equal(root.querySelector('[data-settlement-net="p4"]').textContent, '-3,500P');
    assert.equal(root.querySelector('[data-settlement-net="p5"]').textContent, '0P');

    const snapshotTransfers = () =>
      root.querySelectorAll('[data-action="toggle-transfer-settled"]').map((btn) => ({
        fromId: btn.dataset.fromId,
        toId: btn.dataset.toId,
        hasCategoryAttr: btn.hasAttribute('data-category'),
        label: btn.querySelector('.transfer-label').textContent.trim(),
        amount: btn.querySelector('.transfer-amount').textContent.trim(),
        pressed: btn.getAttribute('aria-pressed'),
      }));

    assert.deepEqual(snapshotTransfers(), [
      { fromId: 'p4', toId: 'p2', hasCategoryAttr: false, label: '☐ 高橋 → 佐藤', amount: '3,500P', pressed: 'false' },
      { fromId: 'p3', toId: 'p1', hasCategoryAttr: false, label: '☐ 鈴木 → 山田', amount: '2,000P', pressed: 'false' },
    ]);

    // 3. 移動完了チェック記録（toggleTransferSettled 3引数）と集計テキストコピー全行突合
    root.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p2"]').click();
    assert.equal(
      root.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p2"]').getAttribute('aria-pressed'),
      'true'
    );
    const savedSettled = JSON.parse(storage.getItem('janbo_auto_state_v1')).settledTransfers;
    assert.deepEqual(savedSettled, [
      { sessionId: 's-single-ui', fromPlayerId: 'p4', toPlayerId: 'p2', amount: 3500 },
    ]);

    root.querySelector('[data-action="copy-settlement-text"]').click();
    const copyText = modalRoot.querySelector('[data-copy-textarea]').value;
    assert.equal(
      copyText,
      [
        '【雀卓 集計】2026-05-22',
        '■ ポイント移動リスト',
        '・高橋 → 佐藤: 3,500P [済]',
        '・鈴木 → 山田: 2,000P',
        '■ メンバー集計',
        '・山田: 平均着順 1.00 / +60pt / 合計P +3,000P',
        '・佐藤: 平均着順 2.00 / +10pt / 合計P +500P',
        '・鈴木: 平均着順 3.00 / -20pt / 合計P -1,000P',
        '・高橋: 平均着順 4.00 / -50pt / 合計P -2,500P',
        '・田中: 平均着順 — / 0pt / 合計P 0P',
      ].join('\n')
    );
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 4. 場代割り勘5方式すべての切替と移動変化時の完了状態自動クリア検証
    const changeSplitMode = (mode) => {
      const sel = root.querySelector('#fee-split-select');
      sel.value = mode;
      sel.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    };

    // equal（全員で均等割り: 5人各800P負担）-> 移動ポイント変化により完了チェックがクリアされる
    changeSplitMode('equal');
    assert.equal(root.querySelector('[data-settlement-fee-share="p5"]').textContent, '800P');
    assert.equal(root.querySelector('[data-settlement-net="p5"]').textContent, '-800P');
    assert.equal(
      root.querySelectorAll('[data-action="toggle-transfer-settled"]').every((b) => b.getAttribute('aria-pressed') === 'false'),
      true
    );

    // last（ラス払い: 最下位p4が4,000P全額負担）
    changeSplitMode('last');
    assert.equal(root.querySelector('[data-settlement-fee-share="p4"]').textContent, '4,000P');
    assert.equal(root.querySelector('[data-settlement-fee-share="p1"]').textContent, '0P');
    assert.equal(root.querySelector('[data-settlement-net="p4"]').textContent, '-6,500P');

    // top（トップ払い: 最上位p1が4,000P全額負担）
    changeSplitMode('top');
    assert.equal(root.querySelector('[data-settlement-fee-share="p1"]').textContent, '4,000P');
    assert.equal(root.querySelector('[data-settlement-net="p1"]').textContent, '-1,000P');

    // manual（手動指定）: 初期合計0円で不一致抑止 -> 合計4,000円入力で抑止解除
    changeSplitMode('manual');
    assert.ok(root.querySelector('[data-manual-fee-warning]'));
    assert.ok(root.querySelector('[data-transfer-suppressed]'));
    assert.equal(root.querySelectorAll('[data-action="toggle-transfer-settled"]').length, 0);
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, true);

    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      const inp = root.querySelector(`#manual-fee-${pid}`);
      assert.equal(inp.getAttribute('inputmode'), 'numeric');
      inp.value = '1000';
      inp.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    }
    assert.ok(root.querySelector('[data-manual-fee-ok]'));
    assert.equal(root.querySelector('[data-transfer-suppressed]'), null);
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, false);
    assert.equal(root.querySelectorAll('[data-action="toggle-transfer-settled"]').length, 2);

    // 同一ペア・同一金額（p4 -> p2: 3,500円）で完了チェック後、games方式へ切り替えても同一ペア・同一金額が維持されるため完了状態が保持される（RULE-00100-015）
    root.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p2"]').click();
    changeSplitMode('games');
    assert.equal(
      root.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p2"]').getAttribute('aria-pressed'),
      'true'
    );

    // 5. チップ合計不一致時の単一送金リスト抑止、チップ単価0円時の抑止解除、および全員精算差額0円時の「送金なし」表示
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    root.querySelector('.chip-cell-btn[data-player-id="p1"]').click();
    modalRoot.querySelector('[data-action="toggle-chip-autocalc"]').click();
    modalRoot.querySelector('[data-keypad-key="3"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();

    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.ok(root.querySelector('[data-transfer-suppressed]'));
    assert.match(root.querySelector('[data-transfer-suppressed]').textContent, /チップ合計が0枚と一致しない/);
    assert.equal(root.querySelectorAll('[data-action="toggle-transfer-settled"]').length, 0);
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, true);

    // 00100 でチップ単価を 0円 に変更するとチップ合計不一致でも抑止が解除される
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    root.querySelector('[data-unit-price-box="chip-price"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-transfer-suppressed]'), null);
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, false);

    // さらに 00100 で換算を 0P、00200 で場代立替をキーパッド操作で 0P にすると全員差引0Pとなり移動なし案内になる
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    root.querySelector('[data-unit-price-box="rate"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    root.querySelector('[data-fee-paid-row="p2"]').click();
    root.querySelector('[data-fee-paid-keypad] [data-keypad-key="0"]').click();
    root.querySelector('[data-fee-paid-keypad] [data-keypad-key="submit"]').click();
    assert.ok(root.querySelector('[data-transfer-empty]'));
    assert.equal(root.querySelector('[data-transfer-empty]').textContent, '移動はありません（全員の差引が0Pです）。');

    // 6. 旧精算区分レコード（score/fee除外・total保持）の互換読込、未定義区分エラー停止、および重複送金ペアエラー停止（RULE-CMN-001）
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    root.querySelector('[data-unit-price-box="rate"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="5"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    const basePayload = JSON.parse(storage.getItem('janbo_auto_state_v1'));

    // 6-a: 旧 total/score/fee 混在データは score/fee を除外し total の完了チェックを保持して互換起動する
    const legacyCompatPayload = {
      ...basePayload,
      settledTransfers: [
        { sessionId: 's-single-ui', category: 'score', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2500 },
        { sessionId: 's-single-ui', category: 'fee', fromPlayerId: 'p1', toPlayerId: 'p2', amount: 1000 },
        { sessionId: 's-single-ui', category: 'total', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2500 },
      ],
    };
    storage.setItem('janbo_auto_state_v1', JSON.stringify(legacyCompatPayload));
    const compatDoc = new FakeDocument();
    const cRoot = compatDoc.createElement('div');
    const cModal = compatDoc.createElement('div');
    const cToast = compatDoc.createElement('div');
    compatDoc.body.appendChild(cRoot);
    compatDoc.body.appendChild(cModal);
    compatDoc.body.appendChild(cToast);
    globalThis.document = compatDoc;
    const compatApp = new JanboApp({ root: cRoot, modalRoot: cModal, toastRoot: cToast, storage });
    compatApp.mount();
    cRoot.querySelector('[data-action="open-session"][data-session-id="s-single-ui"]').click();
    cRoot.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(
      cRoot.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p1"]').getAttribute('aria-pressed'),
      'true'
    );

    // 6-b: 未定義の旧精算区分値が混入していた場合は暗黙上書きせず整合性エラー画面で停止する
    const invalidCatPayload = {
      ...basePayload,
      settledTransfers: [
        { sessionId: 's-single-ui', category: 'corrupted-category', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2500 },
      ],
    };
    const corruptedRaw = JSON.stringify(invalidCatPayload);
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
    assert.match(errRoot.textContent, /未定義の旧区分値/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), corruptedRaw);

    // 6-c: 廃止区分除外後に同一セッション内で送金ペアが重複していた場合も第2段階検証で整合性エラー停止する
    const dupPairPayload = {
      ...basePayload,
      settledTransfers: [
        { sessionId: 's-single-ui', category: 'total', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2500 },
        { sessionId: 's-single-ui', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2500 },
      ],
    };
    const dupRaw = JSON.stringify(dupPairPayload);
    storage.setItem('janbo_auto_state_v1', dupRaw);
    const dupDoc = new FakeDocument();
    const dupRoot = dupDoc.createElement('div');
    const dupModal = dupDoc.createElement('div');
    const dupToast = dupDoc.createElement('div');
    dupDoc.body.appendChild(dupRoot);
    dupDoc.body.appendChild(dupModal);
    dupDoc.body.appendChild(dupToast);
    globalThis.document = dupDoc;
    const dupApp = new JanboApp({ root: dupRoot, modalRoot: dupModal, toastRoot: dupToast, storage });
    dupApp.mount();
    assert.match(dupRoot.textContent, /データ整合性エラー/);
    assert.match(dupRoot.textContent, /移動ペアが重複/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), dupRaw);
  });
});

describe('UI検証: 半荘・チップポップアップのアプリ内数値キーパッドと高さ固定 (RULE-00100-016)', () => {
  it('半荘追加・編集ポップアップでOSキーボード抑止・select()非呼出・1打鍵上書き・自動計算連動・物理キーボード併用・主操作1箇所限定を検証する', () => {
    const { root, modalRoot, pressPhysicalKey } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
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

    const primaryButtons = dialog.querySelectorAll('.btn-primary');
    assert.equal(primaryButtons.length, 1);
    assert.equal(primaryButtons[0].dataset.keypadKey, 'submit');
    assert.equal(primaryButtons[0].textContent.trim(), '確定');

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

    assert.equal(wrapOf('p1').classList.contains('is-keypad-active'), true);
    assert.equal(wrapOf('p2').classList.contains('is-keypad-active'), false);

    pressKey('4');
    pressKey('2');
    pressKey('3');
    assert.equal(inputOf('p1').value, '423');
    assert.equal(inputOf('p1').selectionStart, 3);

    // 選択中（1人目）の枠を再タップ・再フォーカスしても入力状態を壊さずキャレットが末尾へ復帰すること
    inputOf('p1').selectionStart = 0;
    wrapOf('p1').click();
    assert.equal(inputOf('p1').selectionStart, 3);
    inputOf('p1').selectionStart = 0;
    inputOf('p1').focus();
    assert.equal(inputOf('p1').selectionStart, 3);

    pressKey('next');
    assert.equal(wrapOf('p2').classList.contains('is-keypad-active'), true);
    pressKey('2');
    pressKey('8');
    pressKey('4');
    assert.equal(inputOf('p2').value, '284');

    pressKey('next');
    pressKey('1');
    pressKey('9');
    pressKey('8');
    assert.equal(inputOf('p3').value, '198');
    assert.equal(inputOf('p4').value, '95');
    assert.equal(wrapOf('p4').classList.contains('is-autofilled'), true);

    pressKey('next');
    pressKey('1');
    assert.equal(inputOf('p4').value, '1');
    pressKey('0');
    assert.equal(inputOf('p4').value, '10');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '合計差 -8,500点');

    pressKey('submit');
    assert.ok(modalRoot.querySelector('[role="dialog"]'));
    assert.equal(root.querySelectorAll('.game-row').length, 0);

    pressKey('sign');
    assert.equal(inputOf('p4').value, '-10');
    pressKey('backspace');
    assert.equal(inputOf('p4').value, '-1');
    pressKey('clear');
    assert.equal(inputOf('p4').value, '');

    pressKey('sign');
    pressKey('5');
    assert.equal(inputOf('p4').value, '-5');
    pressKey('next');
    assert.equal(inputOf('p1').value, '523');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '');

    for (const inp of scoreInputs) {
      assert.equal(inp.selectCallCount, 0);
    }

    pressKey('submit');
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelectorAll('.game-row').length, 1);

    root.querySelector('.game-row-trigger').click();
    const editDialog = modalRoot.querySelector('[role="dialog"]');
    assert.equal(editDialog.querySelector('#janbo-modal-title').textContent, '#1 半荘編集');

    const editP1 = editDialog.querySelector('[data-inline-score="p1"]');
    const editP4 = editDialog.querySelector('[data-inline-score="p4"]');
    pressPhysicalKey(editP1, '4');
    pressPhysicalKey(editP1, '0');
    pressPhysicalKey(editP1, '0');
    assert.equal(editP1.value, '400');

    const rejectedKey = pressPhysicalKey(editP1, 'a');
    assert.equal(rejectedKey.defaultPrevented, true);
    assert.equal(editP1.value, '400');

    editDialog.querySelector('[data-keypad-key="prev"]').click();
    assert.equal(editP4.value, '118');
    assert.equal(editP1.selectCallCount, 0);
    assert.equal(editP4.selectCallCount, 0);

    pressPhysicalKey(editP4, '-');
    pressPhysicalKey(editP4, '1');
    pressPhysicalKey(editP4, '0');
    assert.equal(editP4.value, '-10');
    editDialog.querySelector('[data-keypad-key="next"]').click();
    assert.equal(editP1.value, '528');

    const enterEvent = pressPhysicalKey(editP1, 'Enter');
    assert.equal(enterEvent.defaultPrevented, true);
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.textContent.includes('52,800'), true);
  });

  it('チップ入力ポップアップでOSキーボード抑止・select()非呼出・1打鍵上書き・自動計算ON/OFF・未入力拒否・確定保存・設定画面省略境界を検証する', () => {
    const { root, modalRoot } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 's-chip',
        date: '2026-05-16',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });

    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    root.querySelector('[data-action="open-new-rule"]').click();
    assert.equal(modalRoot.querySelector('[data-numeric-keypad]'), null);
    assert.equal(modalRoot.querySelector('#rule-start-input').getAttribute('inputmode'), 'numeric');
    modalRoot.querySelector('[data-action="close-modal"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();

    root.querySelector('[data-action="open-session"][data-session-id="s-chip"]').click();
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

    pressKey('clear');
    assert.equal(chipInputOf('p2').value, '');
    pressKey('submit');
    assert.ok(modalRoot.querySelector('[role="dialog"]'));
    assert.match(sumLine.textContent, /整数で入力/);

    assert.equal(chipWrapOf('p2').classList.contains('is-keypad-active'), true);
    pressKey('5');
    assert.equal(chipInputOf('p2').value, '5');
    assert.equal(sumLine.textContent, '合計ズレ +5枚');

    const autoCalcToggle = dialog.querySelector('[data-action="toggle-chip-autocalc"]');
    autoCalcToggle.click();
    assert.equal(autoCalcToggle.checked, false);
    pressKey('next');
    assert.equal(chipInputOf('p3').value, '0');

    autoCalcToggle.click();
    assert.equal(autoCalcToggle.checked, true);
    pressKey('prev');
    pressKey('next');
    assert.equal(chipInputOf('p3').value, '-5');
    assert.equal(sumLine.textContent, '');

    pressKey('2');
    pressKey('sign');
    assert.equal(chipInputOf('p3').value, '-2');
    assert.equal(chipInputOf('p3').selectionStart, 2);

    // チップ入力モーダルで選択中枠を再タップ・再フォーカスした際もキャレットが末尾へ復帰すること
    chipInputOf('p3').selectionStart = 0;
    dialog.querySelector('[data-action="select-keypad-field"][data-player-id="p3"]').click();
    assert.equal(chipInputOf('p3').selectionStart, 2);
    chipInputOf('p3').selectionStart = 0;
    chipInputOf('p3').focus();
    assert.equal(chipInputOf('p3').selectionStart, 2);

    pressKey('next');
    assert.equal(chipInputOf('p4').value, '-3');
    assert.equal(chipInputOf('p4').selectionStart, 2);
    assert.equal(sumLine.textContent, '');

    for (const inp of chipInputs) {
      assert.equal(inp.selectCallCount, 0);
    }

    pressKey('submit');
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('[data-action="open-chip-modal"][data-player-id="p2"]').textContent.trim(), '+5');
    assert.equal(root.querySelector('[data-action="open-chip-modal"][data-player-id="p3"]').textContent.trim(), '-2');
    assert.equal(root.querySelector('[data-action="open-chip-modal"][data-player-id="p4"]').textContent.trim(), '-3');
  });

  it('スタイルシートとUIコードから旧ランキング・旧実質収支・旧サンプル復元が撤去され、44x44px・8px間隔・固定高さが定義されていることを検証する', () => {
    const jsSource = readFileSync(resolve(rootDir, 'src/ui/JanboApp.js'), 'utf8');
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    const builderSource = readFileSync(resolve(rootDir, 'scripts/build-index.mjs'), 'utf8');

    assert.equal(jsSource.includes('--vv-height'), false);
    assert.equal(jsSource.includes('visualViewport'), false);
    assert.equal(cssSource.includes('--vv-height'), false);

    // 旧クラス・旧メソッド・旧用語・サンプルデータ復元が完全に撤去されていること
    for (const legacyToken of [
      'SettlementCategory',
      'CategorySettlement',
      'PlayerRankingEntry',
      'PlayerRankingList',
      'CumulativeTrendPoint',
      'CumulativeTrendList',
    ]) {
      assert.equal(builderSource.includes(legacyToken), false, `ビルダーに ${legacyToken} が残存しない`);
    }
    for (const removedUiToken of [
      'SettlementCategory',
      'CategorySettlement',
      'categorySettlement',
      'renderCategorySettlementCardHtml',
      'isShareTextSuppressed',
      'feeSettlement',
      '場代精算',
      '合計の精算',
      '点数の精算',
      '場代の精算',
      'netProfit',
      '実質収支',
      '点棒+チップ',
      'resetToSample',
      'open-confirm-sample',
      'playerRankings',
      'rankingMinGames',
      'rankingMetric',
      'detailTrendMetric',
      'playerAverageRanks',
      'session-title-input',
    ]) {
      assert.equal(jsSource.includes(removedUiToken), false, `JanboApp.js に ${removedUiToken} が残存しない`);
    }
    assert.equal(cssSource.includes('.ranking-rank-badge'), false);
    assert.equal(cssSource.includes('.svg-rank-fill-'), false);

    // 00500 1対局1独立カードが多重枠・縦罫線を持たず水平区切り線のみで幅360pxに収容されること
    const sessionCardBodyBlock = cssSource.match(/\.session-card-body\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionCardHeadBlock = cssSource.match(/\.session-card-head\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionColsBlock = cssSource.match(/\.session-card-columns\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionLeftBlock = cssSource.match(/\.session-card-left\s*\{([^}]*)\}/)?.[1] ?? '';
    const sessionRightBlock = cssSource.match(/\.session-card-right\s*\{([^}]*)\}/)?.[1] ?? '';

    assert.match(sessionCardBodyBlock, /border:\s*none;/);
    assert.match(sessionCardHeadBlock, /border-bottom:\s*1px\s+solid/);
    assert.match(sessionColsBlock, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/);
    assert.equal(/border-(?:left|right)\s*:/.test(sessionLeftBlock), false);
    assert.equal(/border-(?:left|right)\s*:/.test(sessionRightBlock), false);

    const sessionBodyPadX = Number(sessionCardBodyBlock.match(/padding:\s*\d+px\s+(\d+)px;/)?.[1]);
    const sessionColGap = Number(sessionColsBlock.match(/column-gap:\s*(\d+)px;/)?.[1]);
    const rightColMinW = Number(sessionRightBlock.match(/min-width:\s*(\d+)px;/)?.[1]);
    const cardInnerWidth360 = 360 - 12 * 2 - 1 * 2 - sessionBodyPadX * 2;
    const leftColWidth360 = cardInnerWidth360 - sessionColGap - rightColMinW;
    assert.ok(leftColWidth360 >= 180, '幅360pxでも左カラムに180px以上が確保され横はみ出ししない');

    // キーパッド・幅360px6人チップ入力ポップアップの定量検証
    assert.match(cssSource, /\.numeric-keypad-grid\s*\{[^}]*gap:\s*8px;/);
    assert.match(cssSource, /\.keypad-btn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
    assert.match(cssSource, /\.numeric-keypad-dock\s*\{[^}]*height:\s*calc\(220px/s);

    const backdropBlock = cssSource.match(/\.modal-backdrop-keypad\s*\{([^}]*)\}/)?.[1] ?? '';
    const panelBlock = cssSource.match(/\.modal-panel\s*\{([^}]*)\}/)?.[1] ?? '';
    const chipPanelBlock = cssSource.match(/\.modal-panel-chip\s*\{([^}]*)\}/)?.[1] ?? '';
    const labelColBlock = cssSource.match(/\.chip-sheet-label-col,\s*\.chip-sheet-row-label\s*\{([^}]*)\}/)?.[1] ?? '';
    const editCellBlock = cssSource.match(/\.chip-sheet-edit-cell\s*\{([^}]*)\}/)?.[1] ?? '';

    const backdropPadX = Number(backdropBlock.match(/padding:\s*\d+px\s+(\d+)px/)?.[1]);
    const panelBorder = Number(panelBlock.match(/border:\s*(\d+)px\s+solid/)?.[1]);
    const chipPanelPadX = Number(chipPanelBlock.match(/padding:\s*\d+px\s+(\d+)px/)?.[1]);
    const labelColWidth = Number(labelColBlock.match(/width:\s*(\d+)px/)?.[1]);
    const editCellPadX = Number(editCellBlock.match(/padding:\s*\d+px\s+(\d+)px/)?.[1]);

    const tableWidth = 360 - backdropPadX * 2 - panelBorder * 2 - chipPanelPadX * 2;
    assert.equal(tableWidth, 348);
    const perMemberColWidth = (tableWidth - labelColWidth) / 6;
    const adjacentTapGap = editCellPadX * 2;
    assert.equal(perMemberColWidth - adjacentTapGap, 44);
    assert.equal(adjacentTapGap, 8);

    // 00100 スコア帳テーブルの行見出し・チップセルボタンの44x44px以上と幅360pxでの6人収容検証
    const chipRowTriggerBlock = cssSource.match(/\.chip-row-trigger\s*\{([^}]*)\}/)?.[1] ?? '';
    const chipCellBtnBlock = cssSource.match(/\.chip-cell-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    const scoreCardBlock = cssSource.match(/\.score-card\s*\{([^}]*)\}/)?.[1] ?? '';
    const scoreStickyBlock = cssSource.match(/\.score-table\s+\.sticky-col\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(chipRowTriggerBlock, /min-height:\s*44px;/);
    assert.match(chipRowTriggerBlock, /min-width:\s*44px;/);
    assert.match(chipCellBtnBlock, /min-height:\s*44px;/);
    assert.match(chipCellBtnBlock, /min-width:\s*44px;/);
    const scoreCardPadX = Number(scoreCardBlock.match(/padding:\s*\d+px\s+(\d+)px;/)?.[1]);
    const scoreStickyWidth = Number(scoreStickyBlock.match(/width:\s*(\d+)px;/)?.[1]);
    const scoreTableWidth360 = 360 - 12 * 2 - 1 * 2 - scoreCardPadX * 2 - 1 * 2;
    assert.ok(scoreTableWidth360 >= scoreStickyWidth + 44 * 6, '幅360pxで6人参加時も全7列が44px以上で収容される');
  });

  it('単一HTMLビルド成果物 index.html が外部依存なしで実行起動し、初回自分登録・0人からの対局作成・00100単価設定・牌姿図解・単一最終精算・通算成績を描画できることを検証する', () => {
    const html = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
    assert.equal(/<script[^>]+src\s*=/i.test(html), false);
    const scriptMatch = html.match(/<script id="janbo-app-bundle">\r?\n([\s\S]*?)\r?\n  <\/script>/);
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
      location: { protocol: 'file:' },
      navigator: {},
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
      navigator: win.navigator,
      FormData: globalThis.FormData,
    });

    vm.runInContext(scriptMatch[1], context);

    // 初回起動で0人のため初回自分登録モーダルが開く
    assert.ok(modalEl.querySelector('form[data-modal-form="initial-self"]'));
    modalEl.querySelector('#initial-self-name-input').value = '山田';
    modalEl.querySelector('form[data-modal-form="initial-self"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalEl.querySelector('[role="dialog"]'), null);

    // 新規対局でメンバー選択サブモーダルから3人追加して4人対局を作成
    appEl.querySelector('[data-action="open-new-session"]').click();
    modalEl.querySelector('[data-action="open-session-member-picker"]').click();
    for (const memberName of ['佐藤', '鈴木', '高橋']) {
      const pickerInput = modalEl.querySelector('[data-session-member-search]');
      pickerInput.value = memberName;
      pickerInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
      modalEl.querySelector('[data-action="quick-add-member-from-search"]').click();
    }
    modalEl.querySelector('[data-action="apply-session-member-picker"]').click();
    modalEl.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );

    // 00100 単価設定と右下丸型＋ボタン・役一覧SVG図解・00200 単一最終精算送金リスト・00600 4人戦成績が単一HTMLバンドルで動作する
    assert.ok(appEl.querySelector('[data-unit-price-card] #rate-input'));
    assert.equal(appEl.querySelectorAll('[data-score-toolbar] button').length, 0);
    assert.equal(appEl.querySelectorAll('.session-fab-btn[data-action="open-new-game-modal"]').length, 1);
    appEl.querySelector('[data-action="open-yaku-guide"]').click();
    assert.equal(modalEl.querySelectorAll('[data-mj-sprite]').length, 1);
    assert.equal(modalEl.querySelectorAll('[data-mj-diagram]').length, 28);
    modalEl.querySelector('[data-action="close-modal"]').click();

    appEl.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(appEl.querySelector('#rate-input'), null);
    const finalCards = appEl.querySelectorAll('[data-final-settlement-card]');
    assert.equal(finalCards.length, 1);
    assert.equal(finalCards[0].querySelector('.card-title').textContent.trim(), 'ポイント移動リスト');

    appEl.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(appEl.querySelectorAll('.card.session-card').length, 1);
    appEl.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.ok(appEl.querySelector('[data-four-player-stats-card]'));
  });

  it('00100のスコア表下のみに符計算・役一覧ボタンを表示して各モーダル操作でき、00400等の他画面には表示されず、トップへ戻るボタンで先頭へスクロールできることを検証する', () => {
    const { root, modalRoot } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 'sess-guide-1',
        date: '2026-05-10',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });

    // 00500・00400・00600・00700 には [data-score-guide-actions] が配置されないこと
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('[data-action="open-opponent-stats"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('header [data-action="switch-screen"][data-screen="00600"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]').click();

    // 対局を開き、00100で1行対局情報バー・スコア表(.score-card、ツールバー内に単価設定を収容)・その直下の符計算/役一覧ボタンが配置され、00200（精算）では非表示であること
    root.querySelector('[data-action="open-session"][data-session-id="sess-guide-1"]').click();
    const mainChildren = root.querySelector('#main-content').children;
    assert.equal(mainChildren.length, 3);
    assert.equal(mainChildren[0].classList.contains('session-header-info'), true);
    assert.equal(mainChildren[1].classList.contains('score-card'), true);
    assert.ok(mainChildren[1].querySelector('[data-score-toolbar] [data-unit-price-card]'));
    assert.equal(mainChildren[2].hasAttribute('data-score-guide-actions'), true);
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);

    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-score-guide-actions]'), null);
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    assert.ok(root.querySelector('[data-score-guide-actions]'));

    // 符計算モーダルを開き、子の点数・親の点数・符の数え方タブと牌姿SVG図解を検証する
    root.querySelector('[data-action="open-fu-guide"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '符計算・点数表');
    assert.ok(modalRoot.querySelector('[data-fu-score-table="child"]'));
    assert.equal(modalRoot.querySelector('[data-mj-sprite]'), null);
    assert.equal(modalRoot.textContent.includes('3900'), true);
    assert.equal(modalRoot.textContent.includes('1000/2000'), true);

    modalRoot.querySelector('[data-action="switch-fu-tab"][data-fu-tab="dealer"]').click();
    assert.ok(modalRoot.querySelector('[data-fu-score-table="dealer"]'));
    assert.equal(modalRoot.querySelector('[data-mj-sprite]'), null);
    assert.equal(modalRoot.textContent.includes('5800'), true);
    assert.equal(modalRoot.textContent.includes('2000全'), true);

    modalRoot.querySelector('[data-action="switch-fu-tab"][data-fu-tab="fu"]').click();
    assert.ok(modalRoot.querySelector('[data-fu-rule-list]'));
    assert.equal(modalRoot.textContent.includes('基本符'), true);
    assert.equal(modalRoot.textContent.includes('+20符'), true);

    const fuSprites = modalRoot.querySelectorAll('[data-mj-sprite]');
    assert.equal(fuSprites.length, 1);
    const fuSymbolIds = new Set(
      fuSprites[0].querySelectorAll('symbol').map((sym) => sym.id)
    );
    assert.equal(fuSymbolIds.size, 33);

    const fuDiagrams = modalRoot.querySelectorAll('[data-fu-rule-list] [data-mj-diagram]');
    assert.equal(fuDiagrams.length, 14);
    assert.ok(modalRoot.querySelector('[data-fu-rule-list] .mj-tile.is-sideways'));
    assert.ok(modalRoot.querySelector('[data-fu-rule-list] .mj-tile.is-back'));
    assert.ok(modalRoot.querySelector('[data-fu-rule-list] .mj-tile.is-winning'));
    const calcExample = modalRoot.querySelector('[data-fu-calc-example]');
    assert.ok(calcExample);
    assert.equal(calcExample.querySelectorAll('.mj-tile').length, 14);
    assert.equal(calcExample.textContent.includes('40符'), true);

    for (const useEl of modalRoot.querySelectorAll('[data-fu-rule-list] use')) {
      const href = useEl.getAttribute('href');
      assert.equal(href.startsWith('#mjt-'), true);
      assert.equal(fuSymbolIds.has(href.slice(1)), true);
      assert.equal(useEl.getAttribute('width'), '300');
      assert.equal(useEl.getAttribute('height'), '400');
    }

    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);

    // 役一覧モーダルを開き、手牌構成役27項目の牌姿図解（規定枚数・4枚上限・シンボル参照）と飜数フィルタを検証する
    root.querySelector('[data-action="open-yaku-guide"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '役一覧');
    const yakuRows = modalRoot.querySelectorAll('[data-yaku-item]');
    const allCount = yakuRows.length;
    assert.equal(allCount, 35);
    assert.equal(modalRoot.textContent.includes('立直（リーチ）'), true);
    assert.equal(modalRoot.textContent.includes('国士無双'), true);

    const yakuSprites = modalRoot.querySelectorAll('[data-mj-sprite]');
    assert.equal(yakuSprites.length, 1);
    const yakuSymbolIds = new Set(
      yakuSprites[0].querySelectorAll('symbol').map((sym) => sym.id)
    );
    assert.equal(yakuSymbolIds.size, 33);

    const situationOnlyYakuNames = new Set([
      '立直（リーチ）',
      '一発',
      '門前清自摸和',
      '嶺上開花',
      '槍槓',
      '海底摸月 / 河底撈魚',
      'ダブル立直',
      '天和 / 地和',
    ]);

    let totalYakuDiagrams = 0;
    for (const rowEl of yakuRows) {
      const nameText = rowEl.querySelector('.guide-yaku-name').textContent;
      const rowDiagrams = rowEl.querySelectorAll('[data-mj-diagram]');
      if (situationOnlyYakuNames.has(nameText)) {
        assert.equal(rowDiagrams.length, 0, `${nameText} は状況役のためダミー牌姿を持たない`);
      } else {
        const expectedDiagrams = nameText === '小四喜 / 大四喜' ? 2 : 1;
        assert.equal(rowDiagrams.length, expectedDiagrams, `${nameText} の牌姿図解件数`);
        const expectedTileCount =
          nameText === '三槓子' ? 17 : nameText === '四槓子' ? 18 : 14;
        for (const diagEl of rowDiagrams) {
          totalYakuDiagrams += 1;
          assert.equal(diagEl.getAttribute('role'), 'img');
          assert.ok(diagEl.getAttribute('aria-label').length > 0);
          const tileEls = diagEl.querySelectorAll('.mj-tile');
          assert.equal(tileEls.length, expectedTileCount, `${nameText} の牌枚数`);
          const codeCounts = new Map();
          for (const tileEl of tileEls) {
            const code = tileEl.getAttribute('data-tile-code');
            if (code !== 'back') {
              const next = (codeCounts.get(code) ?? 0) + 1;
              assert.ok(next <= 4, `${nameText} で同一牌 ${code} が4枚以下であること`);
              codeCounts.set(code, next);
            }
          }
        }
      }
    }
    assert.equal(totalYakuDiagrams, 28);

    for (const useEl of modalRoot.querySelectorAll('[data-yaku-list] use')) {
      const href = useEl.getAttribute('href');
      assert.equal(href.startsWith('#mjt-'), true);
      assert.equal(yakuSymbolIds.has(href.slice(1)), true);
      assert.equal(useEl.getAttribute('width'), '300');
      assert.equal(useEl.getAttribute('height'), '400');
    }

    for (const group of ['1', '2', '36', 'yakuman']) {
      modalRoot
        .querySelector(`[data-action="filter-yaku-han"][data-yaku-group="${group}"]`)
        .click();
      assert.equal(modalRoot.querySelectorAll('[data-mj-sprite]').length, 1);
      assert.ok(modalRoot.querySelectorAll('[data-yaku-list] [data-mj-diagram]').length > 0);
    }

    const yakumanCount = modalRoot.querySelectorAll('[data-yaku-item]').length;
    assert.ok(yakumanCount > 0 && yakumanCount < allCount);
    assert.equal(modalRoot.textContent.includes('国士無双'), true);
    assert.equal(modalRoot.textContent.includes('立直（リーチ）'), false);

    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('[data-mj-sprite]'), null);

    globalThis.window.scrollY = 480;
    root.querySelector('[data-action="scroll-to-top"]').click();
    assert.equal(globalThis.window.scrollY, 0);
  });

  it('MahjongTileとMahjongHandDiagramの全35牌定義・描画属性・読み上げラベル・異常系例外を検証する', () => {
    const allTiles = Array.from(MahjongTile);
    assert.equal(allTiles.length, 35);

    let nonEmptySymbolCount = 0;
    for (const tile of allTiles) {
      assert.equal(MahjongTile.of(tile.code()), tile);
      assert.equal(MahjongTile.of(tile), tile);
      const symHtml = tile.toSymbolDefHtml();
      const uprightHtml = tile.toTileHtml();
      const sidewaysHtml = tile.toTileHtml({ sideways: true });
      if (tile.code() === '5z' || tile.code() === 'back') {
        assert.equal(symHtml, '');
        assert.equal(/<use\b/i.test(uprightHtml), false);
        assert.equal(/<use\b/i.test(sidewaysHtml), false);
      } else {
        nonEmptySymbolCount += 1;
        assert.match(symHtml, new RegExp(`^<symbol id="mjt-${tile.code()}" viewBox="0 0 300 400">`));
        assert.equal(/<use\b/i.test(symHtml), false);
        assert.equal(/https?:\/\//i.test(symHtml), false);
        assert.equal(
          uprightHtml.includes(
            `<g transform="translate(12,6) scale(0.92)"><use href="#mjt-${tile.code()}" width="300" height="400"/></g>`
          ),
          true
        );
        assert.equal(
          sidewaysHtml.includes(
            `<g transform="translate(200,141) rotate(-90) scale(0.88) translate(-150,-200)"><use href="#mjt-${tile.code()}" width="300" height="400"/></g>`
          ),
          true
        );
      }
    }
    assert.equal(nonEmptySymbolCount, 33);

    const sampleDiagram = new MahjongHandDiagram({
      caption: '明槓と嵌張',
      notation: '~6s 6s 6s 6s | back 7z 7z back | 4p 6p +5p',
    });
    assert.equal(sampleDiagram.caption(), '明槓と嵌張');
    assert.equal(sampleDiagram.tileCount(), 11);
    assert.equal(sampleDiagram.maxSameTileCount(), 4);
    assert.equal(
      sampleDiagram.ariaLabel(),
      '明槓と嵌張: 横向き六索 六索 六索 六索 / 裏牌 中 中 裏牌 / 四筒 六筒 和了五筒'
    );
    const html = sampleDiagram.toHtml();
    assert.match(html, /class="mj-tile is-sideways"/);
    assert.match(html, /class="mj-tile is-back"/);
    assert.match(html, /class="mj-tile is-winning"/);
    assert.match(html, /viewBox="0 0 400 300"/);
    assert.match(html, /viewBox="0 0 300 400"/);

    assert.throws(() => new MahjongTile({ code: '1m', label: '一萬', svgBody: '' }), /MahjongTile\.of/);
    assert.throws(() => MahjongTile.of('0m'), /未定義の麻雀牌コード/);
    assert.throws(() => MahjongTile.of('8z'), /未定義の麻雀牌コード/);
    assert.throws(() => MahjongTile.of(null), /未定義の麻雀牌コード/);
    assert.throws(() => MahjongTile.of('1m').toTileHtml(null), /オブジェクト/);
    assert.throws(() => MahjongTile.of('1m').toTileHtml({ sideways: 'yes' }), /真偽値/);
    assert.throws(() => new MahjongHandDiagram(null), /オブジェクト/);
    assert.throws(() => new MahjongHandDiagram({ notation: '   ' }), /非空文字列/);
    assert.throws(() => new MahjongHandDiagram({ notation: '1m 2m', caption: '' }), /非空文字列/);
    assert.throws(() => new MahjongHandDiagram({ notation: '1m 2m | | 3m' }), /空の面子グループ/);
    assert.throws(() => new MahjongHandDiagram({ notation: '~~1m 1m 1m' }), /重複/);
    assert.throws(() => new MahjongHandDiagram({ notation: '++1m' }), /重複/);
    assert.throws(() => new MahjongHandDiagram({ notation: '~' }), /欠落/);
    assert.throws(() => new MahjongHandDiagram({ notation: '1m 1m 1m 1m | 1m' }), /5枚以上/);
  });
});

/**
 * 通算成績画面（`00600`）および対戦相手別成績画面（`00700`）検証用の複数対局データを投入する。
 * 前年・先月・今月の3期間、複数計算ルール（トビON/OFF、同点折半/席順優先）、5人回し抜け番、チップ・立替場代網羅データを作成する。
 * @param {JanboStore} store 初期データ投入先ストア
 */
function seedMultiSessionStatsData(store) {
  seedFivePlayersWithSelf(store);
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

  // 2. 2026-04-10（先月 / Mリーグルール: 同点折半・トビOFF / 5人回し p5抜け番0回）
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

describe('UI検証: 第1階層共通ヘッダー切替・単一h1・設定画面(00400)同一ヘッダー維持・導線集約 (SCN-MJA-008)', () => {
  it('00500・00600・00400の共通1行ヘッダー切替、第2階層(00700)での設定・ユーザ変更非配置、および全画面単一h1を検証する', () => {
    const { root } = mountTestApp(seedMultiSessionStatsData, { referenceDate: '2026-05-15' });

    // 1. 00500（対局一覧）初期表示: 単一h1、第1階層3ボタン（対局一覧・通算成績・設定）、＋新規対局(.btn-primary 1個)
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);
    const tab00500 = root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00500"]');
    const tab00600 = root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]');
    const tab00400 = root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00400"]');
    assert.equal(tab00500.getAttribute('aria-current'), 'page');
    assert.equal(tab00600.getAttribute('aria-current'), null);
    assert.equal(tab00400.getAttribute('aria-current'), null);

    // 2. 00500 から 00400（設定）を開いても同じ1行ヘッダー（雀卓 + 3ボタン）を維持し「設定」が選択状態になる
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelector('h1').textContent, '雀卓');
    assert.ok(root.querySelector('header.app-header-first-tier'));
    assert.equal(
      root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').getAttribute('aria-current'),
      'page'
    );
    assert.equal(
      root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00500"]').getAttribute('aria-current'),
      null
    );
    assert.ok(root.querySelector('.ledger-subtabs[role="tablist"]'));
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00500"]').click();
    assert.ok(root.querySelector('[data-action="open-new-session"]'));

    // 3. 第1階層タブで 00600（通算成績）へ切替: 単一h1、＋新規対局なし、同一1行ヘッダー維持
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelectorAll('.btn-primary').length, 0);
    assert.equal(root.querySelector('[data-action="open-new-session"]'), null);
    assert.equal(
      root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').getAttribute('aria-current'),
      'page'
    );
    assert.ok(root.querySelector('[data-four-player-stats-card]'));

    // 4. 00600 から 00400（設定）を開いても同一1行ヘッダーを維持し、ヘッダーの「通算成績」で直接 00600 へ切り替えられる
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelector('h1').textContent, '雀卓');
    assert.equal(
      root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').getAttribute('aria-current'),
      'page'
    );
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00600"]').click();
    assert.ok(root.querySelector('[data-four-player-stats-card]'));

    // 5. 00600 の「相手毎成績を表示」から 00700（対戦相手別成績）へ遷移: 単一h1、設定・ユーザ変更ボタン非配置、「← 通算成績」で 00600 へ戻る
    root.querySelector('[data-action="open-opponent-stats"]').click();
    assert.equal(root.querySelectorAll('h1').length, 1);
    assert.equal(root.querySelectorAll('.btn-primary').length, 0);
    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, '山田（自分）');
    assert.equal(root.querySelector('header [data-screen="00400"]'), null);
    assert.equal(root.querySelector('[data-action="open-career-user-modal"]'), null);
    const backFromOpponents = root.querySelector('header [data-action="switch-screen"][data-screen="00600"]');
    assert.ok(backFromOpponents);
    assert.equal(backFromOpponents.textContent.trim(), '←');
    assert.equal(backFromOpponents.getAttribute('aria-label'), '通算成績へ戻る');
    backFromOpponents.click();
    assert.ok(root.querySelector('[data-four-player-stats-card]'));
  });
});

describe('UI検証: 通算成績画面(00600)のユーザ変更・開閉絞り込み・4人戦成績カード・複合SVGグラフ・月別集計一覧 (RULE-00600-001〜004 / SCN-MJA-010)', () => {
  it('0人時の未登録案内・自分未設定時の台帳先頭初期選択・100人超ユーザ変更モーダルの検索と段階表示を検証する', () => {
    // 1. 登録プレイヤー0人のとき 00600 は未登録案内を表示する
    const zeroEnv = mountTestApp(undefined, { referenceDate: '2026-05-15' });
    zeroEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    zeroEnv.root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.ok(zeroEnv.root.querySelector('[data-career-no-player]'));
    assert.equal(zeroEnv.root.querySelector('[data-career-user-bar]'), null);
    assert.equal(zeroEnv.root.querySelector('[data-four-player-stats-card]'), null);

    // 2. 自分未設定かつ110人登録時: 台帳先頭プレイヤーが初期表示され、ユーザ変更モーダルで20件段階表示＋フォーカス維持検索切替が動作する
    const { root, modalRoot, doc } = mountTestApp(
      (store) => {
        seedMultiSessionStatsData(store);
        store.setSelfPlayer(null);
        for (let i = 7; i <= 110; i += 1) {
          store.addPlayer({ id: `p${i}`, name: `テスト会員${i}` });
        }
      },
      { referenceDate: '2026-05-15' }
    );
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();

    // 自分未設定のため台帳先頭「山田」（自分表記なし）が初期選択される
    assert.equal(root.querySelector('[data-career-target-name]').textContent.trim(), '山田');

    // ユーザ変更モーダルを開く（初期20件＋さらに表示ボタン）
    root.querySelector('[data-action="open-career-user-modal"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, 'ユーザ変更');
    assert.equal(modalRoot.querySelector('[data-career-user-count]').textContent, '全110人');
    assert.equal(modalRoot.querySelectorAll('[data-action="select-career-user"]').length, 20);
    const loadMoreBtn = modalRoot.querySelector('[data-action="load-more-career-users"]');
    assert.ok(loadMoreBtn);
    assert.match(loadMoreBtn.textContent, /残り 90人/);

    loadMoreBtn.click();
    assert.equal(modalRoot.querySelectorAll('[data-action="select-career-user"]').length, 40);

    // 名前検索時にフォーカスを維持したまま部分一致で絞り込み、108人目のプレイヤーへ切り替えられる
    const userSearch = modalRoot.querySelector('[data-career-user-search]');
    userSearch.focus();
    userSearch.value = 'テスト会員108';
    userSearch.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(doc.activeElement, userSearch, 'ユーザ変更モーダル検索中もフォーカスが維持される');
    assert.equal(modalRoot.querySelector('[data-career-user-count]').textContent, '1 / 110人');
    const matchedBtn = modalRoot.querySelector('[data-action="select-career-user"][data-player-id="p108"]');
    assert.ok(matchedBtn);
    matchedBtn.click();

    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('[data-career-target-name]').textContent.trim(), 'テスト会員108');

    // 未参加の p108（対局数 0回）では平均着順・構成比・連対率・飛び率が補助文字色 tone-zero の「—」となり、グラフと月別一覧が空案内になる
    assert.equal(root.querySelector('[data-summary-field="gamesPlayed"]').textContent, '0回');
    assert.equal(root.querySelector('[data-summary-field="gamesPlayed"]').classList.contains('tone-zero'), true);
    for (const key of ['rentaiRate', 'averageRank', 'tobiRate']) {
      const el = root.querySelector(`[data-summary-field="${key}"]`);
      assert.equal(el.textContent, '—');
      assert.equal(el.classList.contains('tone-zero'), true);
    }
    for (const rank of ['1', '2', '3', '4']) {
      const shareEl = root.querySelector(`[data-summary-rank-share="${rank}"]`);
      assert.equal(shareEl.textContent, '—');
      assert.equal(shareEl.classList.contains('tone-zero'), true);
      assert.equal(root.querySelector(`[data-summary-rank-count="${rank}"]`).textContent, '0回');
    }
    assert.equal(root.querySelector('[data-career-total-balance]').textContent, '0P');
    assert.equal(root.querySelector('[data-career-total-balance]').classList.contains('tone-zero'), true);
    assert.ok(root.querySelector('[data-combo-chart-empty]'));
    assert.ok(root.querySelector('[data-monthly-empty]'));
  });

  it('4人戦成績カード全項目と開閉・単月収支上下棒と期間内累積収支折れ線の複合SVGグラフ・月別集計一覧・共通絞り込みと逆転エラー抑止を検証する', () => {
    const { root, modalRoot, doc } = mountTestApp(
      (store) => {
        seedMultiSessionStatsData(store);
        for (let i = 7; i <= 105; i += 1) {
          store.addPlayer({ id: `p${i}`, name: `追加会員${i}` });
        }
      },
      { referenceDate: '2026-05-15' }
    );
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();

    // 旧ランキング要素が存在せず、表示対象が自分プレイヤー「山田（自分）」であること
    assert.equal(root.querySelector('[data-ranking-list-card]'), null);
    assert.equal(root.querySelector('#stats-filter-min-games'), null);
    assert.equal(root.textContent.includes('実質収支'), false);
    assert.equal(root.querySelector('[data-career-target-name]').textContent.trim(), '山田（自分）');

    // 1. 4人戦成績カードの初期展開状態・多重枠なし・全指標突合（山田: 3回, 1着2回 66.7%, 2着1回 33.3%, 3-4着0回 0.0%, 連対率100.0%, 平均着順1.50, 総スコア+113pt, 総チップ+3枚, 飛び率0.0%）
    const fourCard = root.querySelector('[data-four-player-stats-card]');
    assert.ok(fourCard);
    assert.equal(fourCard.querySelectorAll('.card').length, 0, '4人戦成績カード内部に多重枠を持たない');
    const toggleFourBtn = fourCard.querySelector('[data-action="toggle-four-player-stats"]');
    assert.equal(toggleFourBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(fourCard.querySelector('[data-four-player-stats-body]'));

    const fieldText = (key) => root.querySelector(`[data-summary-field="${key}"]`).textContent.trim();
    const fieldHasTone = (key, tone) =>
      root.querySelector(`[data-summary-field="${key}"]`).classList.contains(`tone-${tone}`);

    assert.equal(fieldText('rentaiRate'), '100.0%');
    assert.equal(fieldHasTone('rentaiRate', 'positive'), true);
    assert.equal(fieldText('averageRank'), '1.50');
    assert.equal(fieldHasTone('averageRank', 'positive'), true);
    assert.equal(fieldText('totalPoints'), '+113pt');
    assert.equal(fieldHasTone('totalPoints', 'positive'), true);
    assert.equal(fieldText('totalChips'), '+3枚');
    assert.equal(fieldHasTone('totalChips', 'positive'), true);
    assert.equal(fieldText('gamesPlayed'), '3回');
    assert.equal(fieldHasTone('gamesPlayed', 'positive'), true);
    assert.equal(fieldText('tobiRate'), '0.0%');
    assert.equal(fieldHasTone('tobiRate', 'positive'), true);

    assert.deepEqual(
      ['1', '2', '3', '4'].map((r) => ({
        share: root.querySelector(`[data-summary-rank-share="${r}"]`).textContent,
        count: root.querySelector(`[data-summary-rank-count="${r}"]`).textContent,
      })),
      [
        { share: '66.7%', count: '2回' },
        { share: '33.3%', count: '1回' },
        { share: '0.0%', count: '0回' },
        { share: '0.0%', count: '0回' },
      ]
    );
    assert.equal(root.querySelector('[data-summary-rank-count="3"]').classList.contains('tone-zero'), true);
    assert.equal(root.querySelector('[data-summary-rank-share="3"]').classList.contains('tone-positive'), true);

    // 4人戦成績カードの開閉トグル検証
    toggleFourBtn.click();
    assert.equal(
      root.querySelector('[data-action="toggle-four-player-stats"]').getAttribute('aria-expanded'),
      'false'
    );
    assert.equal(root.querySelector('[data-four-player-stats-body]'), null);
    root.querySelector('[data-action="toggle-four-player-stats"]').click();
    assert.ok(root.querySelector('[data-four-player-stats-body]'));

    // 2. 外部依存ゼロの複合SVGグラフ（2025年・2026年の2年分があるため初期表示は「年別」、場代を含まない期間内合計P +6,250P、凡例表示）
    assert.equal(
      root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="yearly"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(
      root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="monthly"]').getAttribute('aria-pressed'),
      'false'
    );
    assert.equal(root.querySelector('[data-career-year-nav]'), null, '年別表示時は対象年切替バーを表示しない');
    assert.equal(root.querySelector('[data-career-total-balance-label]').textContent, '期間内合計P');
    assert.equal(root.querySelector('[data-career-total-balance]').textContent, '+6,250P');
    assert.equal(root.querySelector('[data-career-total-balance]').classList.contains('tone-positive'), true);
    const yearlyLegendText = root.querySelector('[data-combo-chart-legend]').textContent;
    assert.ok(yearlyLegendText.includes('単年合計P'));
    assert.ok(yearlyLegendText.includes('累積合計P'));

    const yearlyComboSvg = root.querySelector('svg[data-balance-combo-svg]');
    assert.ok(yearlyComboSvg);
    assert.equal(yearlyComboSvg.dataset.trendGranularity, 'yearly');
    assert.deepEqual(
      yearlyComboSvg.querySelectorAll('rect[data-combo-bar]').map((el) => ({
        key: el.dataset.comboBar,
        dir: el.dataset.barDirection,
      })),
      [
        { key: '2025', dir: 'up' },
        { key: '2026', dir: 'up' },
      ]
    );
    assert.deepEqual(
      yearlyComboSvg.querySelectorAll('circle[data-combo-dot]').map((el) => el.dataset.comboDot),
      ['2025', '2026']
    );
    assert.ok(yearlyComboSvg.querySelector('polyline[data-combo-line]'));

    // 3. 年別集計一覧（新しい年順: 2026 -> 2025）と各年行選択による該当年の月別切替
    assert.equal(root.querySelector('[data-period-stats-title]').textContent, '年別集計');
    const yearlyHeaders = root
      .querySelectorAll('[data-yearly-desktop-table] thead th')
      .map((th) => th.textContent.trim());
    assert.deepEqual(yearlyHeaders, ['対局年', '参加対局数', '対局数', '平均着順', '総スコア', '合計P']);
    const yearlyRows = root.querySelectorAll('[data-yearly-desktop-table] tbody tr');
    assert.deepEqual(
      yearlyRows.map((tr) => ({
        year: tr.dataset.yearlyRow,
        sessions: tr.querySelector('[data-yearly-sessions]').textContent,
        games: tr.querySelector('[data-yearly-games]').textContent,
        avg: tr.querySelector('[data-yearly-avg]').textContent,
        points: tr.querySelector('[data-yearly-points]').textContent,
        balance: tr.querySelector('[data-yearly-balance]').textContent,
      })),
      [
        { year: '2026', sessions: '2対局', games: '2回', avg: '1.75', points: '+48pt', balance: '+3,000P' },
        { year: '2025', sessions: '1対局', games: '1回', avg: '1.00', points: '+65pt', balance: '+3,250P' },
      ]
    );

    // 年別集計の「2026年」行ボタンをタップすると2026年の月別表示（年内0起点累積・2026年合計P +3,000P）へ切り替わる
    root.querySelector('[data-yearly-row="2026"] button[data-action="select-career-trend-year-from-list"]').click();
    assert.equal(
      root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="monthly"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(root.querySelector('[data-career-total-balance-label]').textContent, '2026年 合計P');
    assert.equal(root.querySelector('[data-career-total-balance]').textContent, '+3,000P');
    const monthlyLegendText = root.querySelector('[data-combo-chart-legend]').textContent;
    assert.ok(monthlyLegendText.includes('単月合計P'));
    assert.ok(monthlyLegendText.includes('累積合計P'));
    const comboSvg2026 = root.querySelector('svg[data-balance-combo-svg]');
    assert.equal(comboSvg2026.dataset.trendGranularity, 'monthly');
    assert.equal(comboSvg2026.dataset.trendYear, '2026');
    assert.deepEqual(
      comboSvg2026.querySelectorAll('rect[data-combo-bar]').map((el) => ({
        ym: el.dataset.comboBar,
        dir: el.dataset.barDirection,
      })),
      [
        { ym: '2026-04', dir: 'up' },
        { ym: '2026-05', dir: 'up' },
      ]
    );
    assert.deepEqual(
      comboSvg2026.querySelectorAll('circle[data-combo-dot]').map((el) => el.dataset.comboDot),
      ['2026-04', '2026-05']
    );
    assert.equal(root.querySelector('[data-period-stats-title]').textContent, '月別集計');
    assert.equal(root.querySelector('[data-monthly-target-year]').textContent, '2026年');
    const monthlyHeaders = root
      .querySelectorAll('[data-monthly-desktop-table] thead th')
      .map((th) => th.textContent.trim());
    assert.deepEqual(monthlyHeaders, ['対局年月', '参加対局数', '対局数', '平均着順', '総スコア', '合計P']);
    assert.deepEqual(
      root.querySelectorAll('[data-monthly-desktop-table] tbody tr').map((tr) => ({
        ym: tr.dataset.monthlyRow,
        sessions: tr.querySelector('[data-monthly-sessions]').textContent,
        games: tr.querySelector('[data-monthly-games]').textContent,
        avg: tr.querySelector('[data-monthly-avg]').textContent,
        points: tr.querySelector('[data-monthly-points]').textContent,
        balance: tr.querySelector('[data-monthly-balance]').textContent,
      })),
      [
        { ym: '2026-05', sessions: '1対局', games: '1回', avg: '2.00', points: '+13pt', balance: '+650P' },
        { ym: '2026-04', sessions: '1対局', games: '1回', avg: '1.50', points: '+35pt', balance: '+2,350P' },
      ]
    );

    // 対象年切替「◀」で2025年の月別表示（2025-12のみ・+3,250P）へ切替し、前年ボタン非活性・次年ボタン活性を確認
    const prevYearBtn = root.querySelector('[data-career-year-nav] button[aria-label="前の年を表示"]');
    const nextYearBtn = root.querySelector('[data-career-year-nav] button[aria-label="次の年を表示"]');
    assert.equal(prevYearBtn.disabled, false);
    assert.equal(nextYearBtn.disabled, true);
    prevYearBtn.click();
    assert.equal(root.querySelector('[data-career-total-balance-label]').textContent, '2025年 合計P');
    assert.equal(root.querySelector('[data-career-total-balance]').textContent, '+3,250P');
    assert.equal(root.querySelector('[data-career-year-nav] button[aria-label="前の年を表示"]').disabled, true);
    assert.equal(root.querySelector('[data-career-year-nav] button[aria-label="次の年を表示"]').disabled, false);
    assert.deepEqual(
      root.querySelectorAll('[data-monthly-desktop-table] tbody tr').map((tr) => ({
        ym: tr.dataset.monthlyRow,
        sessions: tr.querySelector('[data-monthly-sessions]').textContent,
        games: tr.querySelector('[data-monthly-games]').textContent,
        avg: tr.querySelector('[data-monthly-avg]').textContent,
        points: tr.querySelector('[data-monthly-points]').textContent,
        balance: tr.querySelector('[data-monthly-balance]').textContent,
      })),
      [
        { ym: '2025-12', sessions: '1対局', games: '1回', avg: '1.00', points: '+65pt', balance: '+3,250P' },
      ]
    );

    // 対象年ドロップダウンで2026年へ戻し、さらに「年別」ボタンで年別へ戻せる
    const yearSelect = root.querySelector('select[data-action="change-career-trend-year"]');
    yearSelect.value = '2026';
    yearSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(root.querySelector('[data-career-total-balance-label]').textContent, '2026年 合計P');
    root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="yearly"]').click();
    assert.equal(root.querySelector('[data-period-stats-title]').textContent, '年別集計');

    // 4. ユーザ変更で高橋(p4: 2025・2026の2年分のため自動で年別初期表示、下向き棒グラフ) → 田中(p5: 2026の1年分のみのため自動で月別初期表示、抜け番0回月「—」、0円棒＋下向き棒) を検証
    root.querySelector('[data-action="open-career-user-modal"]').click();
    modalRoot.querySelector('[data-action="select-career-user"][data-player-id="p4"]').click();
    assert.equal(root.querySelector('[data-career-target-name]').textContent.trim(), '高橋');
    assert.equal(fieldText('tobiRate'), '0.0%');
    assert.equal(root.querySelector('svg[data-balance-combo-svg]').dataset.trendGranularity, 'yearly');
    assert.deepEqual(
      root.querySelectorAll('svg[data-balance-combo-svg] rect[data-combo-bar]').map((el) => ({
        key: el.dataset.comboBar,
        dir: el.dataset.barDirection,
      })),
      [
        { key: '2025', dir: 'down' },
        { key: '2026', dir: 'down' },
      ]
    );

    root.querySelector('[data-action="open-career-user-modal"]').click();
    modalRoot.querySelector('[data-action="select-career-user"][data-player-id="p5"]').click();
    assert.equal(root.querySelector('[data-career-target-name]').textContent.trim(), '田中');
    assert.equal(fieldText('gamesPlayed'), '1回');
    assert.equal(fieldText('tobiRate'), '100.0%');
    assert.equal(root.querySelector('svg[data-balance-combo-svg]').dataset.trendGranularity, 'monthly');
    assert.deepEqual(
      root.querySelectorAll('svg[data-balance-combo-svg] rect[data-combo-bar]').map((el) => ({
        ym: el.dataset.comboBar,
        dir: el.dataset.barDirection,
      })),
      [
        { ym: '2026-04', dir: 'zero' },
        { ym: '2026-05', dir: 'down' },
      ]
    );
    const p5AprilRow = root.querySelector('[data-monthly-row="2026-04"]');
    assert.equal(p5AprilRow.querySelector('[data-monthly-sessions]').textContent, '1対局');
    assert.equal(p5AprilRow.querySelector('[data-monthly-games]').textContent, '0回');
    assert.equal(p5AprilRow.querySelector('[data-monthly-games]').classList.contains('tone-zero'), true);
    assert.equal(p5AprilRow.querySelector('[data-monthly-avg]').textContent, '—');
    assert.equal(p5AprilRow.querySelector('[data-monthly-avg]').classList.contains('tone-zero'), true);

    // 5. フィルターボタンとフィルターモーダル（期間・ルール・100人超同卓メンバー検索・期間逆転エラー時の適用抑止）
    root.querySelector('[data-action="open-career-user-modal"]').click();
    modalRoot.querySelector('[data-action="select-career-user"][data-player-id="p1"]').click();

    const filterOpenBtn = root.querySelector('[data-action="open-stats-filter"]');
    assert.equal(filterOpenBtn.textContent.trim(), 'フィルター');
    assert.equal(root.querySelector('[data-stats-filter-meta]'), null);

    filterOpenBtn.click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, 'フィルター');

    const changeModalSelect = (selector, val) => {
      const el = modalRoot.querySelector(selector);
      el.value = val;
      el.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    };

    // 期間「今年」(2026): 1年分のみになるため自動で「月別」へ再判定され、2026-04(+2,350P) と 2026-05(+650P) の計 +3,000P・対局数 2回
    changeModalSelect('#stats-filter-period', 'thisYear');
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(fieldText('gamesPlayed'), '2回');
    assert.equal(root.querySelector('svg[data-balance-combo-svg]').dataset.trendGranularity, 'monthly');
    assert.equal(root.querySelector('[data-career-total-balance-label]').textContent, '2026年 合計P');
    assert.equal(root.querySelector('[data-career-total-balance]').textContent, '+3,000P');
    assert.equal(root.querySelector('[data-action="open-stats-filter"]').textContent.trim(), 'フィルター(1)');
    assert.equal(root.querySelector('[data-stats-filter-summary]').textContent, '今年 / 全ルール');

    // 100人超登録時の同卓メンバー検索（フォーカス維持・部分一致上限12件）とAND抽出
    root.querySelector('[data-action="open-stats-filter"]').click();
    const memberSearch = modalRoot.querySelector('#stats-member-search');
    memberSearch.focus();
    memberSearch.value = '追加会員10';
    memberSearch.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(doc.activeElement, memberSearch);
    const candidates = modalRoot.querySelectorAll('[data-stats-candidate-area] [data-action="toggle-stats-participant"]');
    assert.ok(candidates.length > 0 && candidates.length <= 12);
    modalRoot.querySelector('[data-action="clear-stats-member-search"]').click();

    // 同卓メンバーに p4 を指定すると今年のうち s-2026-04 のみ（1回・+2,350P）となる
    modalRoot.querySelector('[data-stats-candidate-area] [data-action="toggle-stats-participant"][data-player-id="p4"]').click();
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(fieldText('gamesPlayed'), '1回');
    assert.equal(root.querySelector('[data-career-total-balance]').textContent, '+2,350P');
    assert.equal(root.querySelector('[data-action="open-stats-filter"]').textContent.trim(), 'フィルター(2)');

    // フィルター解除で全期間（2年分）に戻ると自動で「年別」へ再判定される
    root.querySelector('[data-action="reset-stats-filter"]').click();
    assert.equal(fieldText('gamesPlayed'), '3回');
    assert.equal(root.querySelector('svg[data-balance-combo-svg]').dataset.trendGranularity, 'yearly');
    assert.equal(root.querySelector('[data-career-total-balance-label]').textContent, '期間内合計P');
    assert.equal(root.querySelector('[data-career-total-balance]').textContent, '+6,250P');
    assert.equal(root.querySelector('[data-action="open-stats-filter"]').textContent.trim(), 'フィルター');

    // 期間指定で開始日 > 終了日の逆転時はモーダル内エラーバナーを表示して適用を拒否する
    root.querySelector('[data-action="open-stats-filter"]').click();
    changeModalSelect('#stats-filter-period', 'custom');
    modalRoot.querySelector('#stats-filter-start-date').value = '2026-05-20';
    modalRoot.querySelector('#stats-filter-start-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('#stats-filter-end-date').value = '2026-05-01';
    modalRoot.querySelector('#stats-filter-end-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );

    const errBanner = modalRoot.querySelector('[data-stats-filter-error]');
    assert.ok(errBanner);
    assert.match(errBanner.textContent, /開始日が終了日より後/);
    assert.ok(modalRoot.querySelector('form[data-modal-form="stats-filter"]'));
    // モーダル内のリセットボタンでドラフトとエラーが初期化される
    modalRoot.querySelector('[data-action="reset-stats-filter-modal"]').click();
    assert.equal(modalRoot.querySelector('[data-stats-filter-error]'), null);
    assert.equal(modalRoot.querySelector('#stats-filter-period').value, 'all');
    modalRoot.querySelector('[data-action="close-modal"]').click();
  });

  it('10年分・30年分長期データでの年別/月別切替・モバイル年カードタップ・棒幅と点径の重なり防止動的調整・異常系拒否を検証する', () => {
    const { root } = mountTestApp(
      (store) => {
        store.initializeEmpty({ confirmed: true });
        const p1 = store.registerInitialSelfPlayer({ id: 'p1', name: '長期記録者' });
        const p2 = store.addPlayer({ id: 'p2', name: '対局相手B' });
        const p3 = store.addPlayer({ id: 'p3', name: '対局相手C' });
        const p4 = store.addPlayer({ id: 'p4', name: '対局相手D' });
        const ruleId = store.rules().first().id();

        // 30年分（1997〜2026）を作成し、2021年は12か月分すべて登録して長期年別と12か月月別を両方検証する
        for (let year = 1997; year <= 2026; year += 1) {
          const months = year === 2021 ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [6];
          for (const month of months) {
            const ym = `${year}-${String(month).padStart(2, '0')}`;
            const sess = store.createSession({
              id: `s-${ym}`,
              date: `${ym}-10`,
              ruleId,
              playerIds: [p1.id(), p2.id(), p3.id(), p4.id()],
              rate: 50,
              chipPrice: 100,
            });
            store.addHalfGame(sess.id(), {
              id: `g-${ym}-1`,
              entries: [
                { playerId: p1.id(), seatOrder: 0, rawScore: month % 2 === 0 ? 40000 : 15000 },
                { playerId: p2.id(), seatOrder: 1, rawScore: month % 2 === 0 ? 15000 : 40000 },
                { playerId: p3.id(), seatOrder: 2, rawScore: 22500 },
                { playerId: p4.id(), seatOrder: 3, rawScore: 22500 },
              ],
            });
          }
        }
      },
      { referenceDate: '2026-12-31' }
    );

    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();

    // 30年分では初期表示「年別」・30本の棒と30個のドットが実スロット幅内に収まり重ならないこと
    const svgYearly = root.querySelector('svg[data-balance-combo-svg]');
    assert.equal(svgYearly.dataset.trendGranularity, 'yearly');
    assert.equal(svgYearly.getAttribute('viewBox'), '0 0 360 284');
    const yearlyBars = svgYearly.querySelectorAll('rect[data-combo-bar]');
    const yearlyDots = svgYearly.querySelectorAll('circle[data-combo-dot]');
    assert.equal(yearlyBars.length, 30);
    assert.equal(yearlyDots.length, 30);
    const slotWidth30 = Number(svgYearly.dataset.plotWidth) / 30;
    const barWidth30 = Number(yearlyBars[0].getAttribute('width'));
    const dotRadius30 = Number(yearlyDots[0].getAttribute('r'));
    const dotStroke30 = Number(yearlyDots[0].getAttribute('stroke-width'));
    assert.ok(barWidth30 < slotWidth30, `棒幅(${barWidth30})がスロット幅(${slotWidth30})未満であること`);
    assert.ok(
      dotRadius30 * 2 + dotStroke30 < slotWidth30,
      `ドット外径(${dotRadius30 * 2 + dotStroke30})がスロット幅(${slotWidth30})未満で重ならないこと`
    );
    // 30年分X軸ラベルは重ならない本数に間引かれつつ先頭・末尾を含む
    const yearlyXLabels = svgYearly.querySelectorAll('text[data-combo-x-label]');
    assert.ok(yearlyXLabels.length >= 4 && yearlyXLabels.length <= 10);
    assert.equal(yearlyXLabels[0].textContent, '1997');
    assert.equal(yearlyXLabels[yearlyXLabels.length - 1].textContent, '2026');

    // モバイル用年別カード（2021年）のボタン内に div を入れ子せず、タップで2021年の月別12か月表示へ切り替わる
    const mobileYearlyTrigger2021 = root.querySelector(
      '[data-yearly-card="2021"] button[data-action="select-career-trend-year-from-list"]'
    );
    assert.equal(
      mobileYearlyTrigger2021.querySelectorAll('div').length,
      0,
      'モバイル年別カードの button 内にフロー要素 div を入れ子しないこと'
    );
    mobileYearlyTrigger2021.click();
    const svg2021 = root.querySelector('svg[data-balance-combo-svg]');
    assert.equal(svg2021.dataset.trendGranularity, 'monthly');
    assert.equal(svg2021.dataset.trendYear, '2021');
    assert.equal(svg2021.querySelectorAll('rect[data-combo-bar]').length, 12);
    assert.equal(root.querySelectorAll('[data-monthly-desktop-table] tbody tr').length, 12);
    assert.equal(root.querySelector('[data-career-total-balance-label]').textContent, '2021年 合計P');
    // 月別12か月は全月の短縮ラベル（1月〜12月）を重複なく表示する
    assert.deepEqual(
      svg2021.querySelectorAll('text[data-combo-x-label]').map((el) => el.textContent),
      ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
    );

    // 新設コントロールのCSS定量基準（タップ領域44px以上・隣接間隔8px以上・select 16px以上・active状態定義）を検証する
    const stylesCss = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(stylesCss, /\.trend-granularity-switch\s*\{[\s\S]*?gap:\s*8px;/);
    assert.match(stylesCss, /\.trend-granularity-btn\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?min-width:\s*56px;/);
    assert.match(stylesCss, /\.trend-granularity-btn:active:not\(:disabled\)\s*\{/);
    assert.match(stylesCss, /\.trend-year-step-btn\s*\{[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;/);
    assert.match(stylesCss, /\.trend-year-select\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?font-size:\s*16px;/);
    assert.match(stylesCss, /\.flat-breakdown-trigger\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?gap:\s*5px;/);
    assert.match(stylesCss, /\.flat-breakdown-trigger:active\s*\{/);
    assert.match(stylesCss, /\.yearly-row-trigger:active\s*\{/);
    assert.match(stylesCss, /\.combo-detail-close\s*\{[\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;/);
    assert.match(stylesCss, /\.stats-svg-wrap\s*\{[\s\S]*?margin-inline:\s*-8px;/);
    assert.doesNotMatch(stylesCss, /\.combo-card-head\s*\{[^}]*margin-bottom:/);
    assert.doesNotMatch(stylesCss, /\.trend-year-nav\s*\{[^}]*margin-bottom:/);
    assert.match(stylesCss, /\.svg-grid-line\s*\{/);
    assert.match(stylesCss, /\.svg-selected-band\s*\{/);
    assert.match(stylesCss, /\.svg-combo-hit:focus-visible\s*\{/);

    // 不正粒度・対象外年指定時はエラーを通知して描画を拒否する
    const granularityBtn = root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="yearly"]');
    granularityBtn.dataset.granularity = 'weekly';
    granularityBtn.click();
    assert.match(root.querySelector('[role="alert"]').textContent, /未定義の推移粒度区分/);

    const yearSelect = root.querySelector('select[data-action="change-career-trend-year"]');
    yearSelect.value = '1990';
    yearSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.match(root.querySelector('[role="alert"]').textContent, /対象データに存在しない年/);
  });

  it('合計P推移グラフの等間隔Y軸目盛り・水平グリッド・左余白最適化・タップおよびキーボードによる詳細数値表示と選択ハイライトを検証する', () => {
    const { app, root, doc } = mountTestApp(seedMultiSessionStatsData, { referenceDate: '2026-05-15' });

    // 1. 等間隔Y軸スケール算出（正負混在・正のみ・負のみ・全0P・極小値・異常入力）を検証する
    const scaleMixed = app.computeNiceAxisScale(-29300, 82153);
    assert.equal(scaleMixed.step, 25000);
    assert.deepEqual(scaleMixed.ticks, [-50000, -25000, 0, 25000, 50000, 75000, 100000]);

    const scalePos = app.computeNiceAxisScale(0, 6250);
    assert.equal(scalePos.step, 2000);
    assert.deepEqual(scalePos.ticks, [0, 2000, 4000, 6000, 8000]);

    const scaleNeg = app.computeNiceAxisScale(-3250, 0);
    assert.equal(scaleNeg.step, 1000);
    assert.deepEqual(scaleNeg.ticks, [-4000, -3000, -2000, -1000, 0]);

    const scaleZero = app.computeNiceAxisScale(0, 0);
    assert.deepEqual(scaleZero.ticks, [-1000, 0, 1000]);

    const scaleTiny = app.computeNiceAxisScale(0, 3);
    assert.equal(scaleTiny.step, 1);
    assert.deepEqual(scaleTiny.ticks, [0, 1, 2, 3]);

    assert.throws(() => app.computeNiceAxisScale(100, 500), /0 を含む有限数値/);
    assert.throws(() => app.computeNiceAxisScale(-500, -100), /0 を含む有限数値/);

    // 1-b. 縦軸目盛り短縮表記（1万未満はカンマ表記、1万以上は万/億/兆で軸内単位統一）と安全側幅推定を検証する
    assert.deepEqual(
      scaleMixed.ticks.map((t) => app.formatComboAxisTick(t, 100000)),
      ['-5万', '-2.5万', '0', '+2.5万', '+5万', '+7.5万', '+10万']
    );
    assert.deepEqual(
      [0, 200000, 1000000].map((t) => app.formatComboAxisTick(t, 1000000)),
      ['0', '+20万', '+100万']
    );
    assert.deepEqual(
      [-2500000, 0, 10000000].map((t) => app.formatComboAxisTick(t, 10000000)),
      ['-250万', '0', '+1,000万']
    );
    assert.deepEqual(
      [-50000000, 0, 250000000].map((t) => app.formatComboAxisTick(t, 250000000)),
      ['-0.5億', '0', '+2.5億']
    );
    assert.equal(app.formatComboAxisTick(1500000000000, 1500000000000), '+1.5兆');
    assert.throws(() => app.formatComboAxisTick(Number.NaN, 1000), /縦軸目盛りの入力値が不正/);
    assert.throws(() => app.formatComboAxisTick(1000, -1), /縦軸目盛りの入力値が不正/);

    // 2. 通算成績画面(00600)の年別グラフで等間隔目盛り・水平グリッド・左余白最小化を確認する
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    const yearlySvg = root.querySelector('svg[data-balance-combo-svg]');
    assert.equal(yearlySvg.dataset.axisStep, '2000');
    assert.ok(
      Number(yearlySvg.dataset.plotLeft) >= 44 && Number(yearlySvg.dataset.plotLeft) <= 52,
      `左余白(${yearlySvg.dataset.plotLeft})が左端欠けを防ぎつつ最小化されていること`
    );
    assert.ok(
      Number(yearlySvg.dataset.plotWidth) >= 300,
      `プロット幅(${yearlySvg.dataset.plotWidth})が広く確保されていること`
    );
    assert.deepEqual(
      yearlySvg.querySelectorAll('text[data-combo-y-tick]').map((el) => el.textContent),
      ['0', '+2,000', '+4,000', '+6,000', '+8,000']
    );
    assert.equal(yearlySvg.querySelectorAll('line[data-combo-grid-line]').length, 4);
    assert.ok(yearlySvg.querySelector('line[data-combo-zero-line]'));

    // 2-b. 10万P規模の対局データでも縦軸が万単位短縮表記で左端欠けせず収まり、タップ詳細では1P実数値が表示される
    const largeEnv = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.addPlayer({ id: 'p1', name: '自分' });
      store.addPlayer({ id: 'p2', name: '相手B' });
      store.addPlayer({ id: 'p3', name: '相手C' });
      store.addPlayer({ id: 'p4', name: '相手D' });
      store.setSelfPlayer('p1');
      const s = store.createSession({
        id: 's-large-1',
        date: '2026-01-10',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 1000,
        chipPrice: 0,
      });
      store.addHalfGame(s.id(), {
        id: 'g-large-1',
        entries: [
          { playerId: 'p1', rawScore: 55000, seatOrder: 0 },
          { playerId: 'p2', rawScore: 25000, seatOrder: 1 },
          { playerId: 'p3', rawScore: 15000, seatOrder: 2 },
          { playerId: 'p4', rawScore: 5000, seatOrder: 3 },
        ],
      });
    }, { referenceDate: '2026-05-15' });
    largeEnv.root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    const largeSvg = largeEnv.root.querySelector('svg[data-balance-combo-svg]');
    const largeTickLabels = largeSvg.querySelectorAll('text[data-combo-y-tick]').map((el) => el.textContent);
    assert.deepEqual(largeTickLabels, ['0', '+2万', '+4万', '+6万', '+8万']);
    const largePlotLeft = Number(largeSvg.dataset.plotLeft);
    const largeMaxEstWidth = Math.max(...largeTickLabels.map((t) => largeEnv.app.estimateAxisLabelWidth(t)));
    assert.ok(
      largePlotLeft - 6 >= largeMaxEstWidth + 4,
      `万単位目盛りでも左余白(x=${largePlotLeft - 6})が推定幅(${largeMaxEstWidth})+4px以上あること`
    );
    assert.ok(Number(largeSvg.dataset.plotWidth) >= 300);
    largeEnv.root.querySelector('[data-action="select-career-trend-point"][data-point-key="2026-01"]').click();
    assert.equal(
      largeEnv.root.querySelector('[data-combo-detail-bar-value]').textContent,
      '+75,000P'
    );

    // 3. 未選択状態 → 2025年タップで選択詳細とハイライト表示 → 2026年へ切替 → 再タップ解除を検証する
    const idleDetail = root.querySelector('[data-combo-chart-detail]');
    assert.equal(idleDetail.dataset.comboDetailState, 'idle');

    root.querySelector('[data-action="select-career-trend-point"][data-point-key="2025"]').click();
    const detail2025 = root.querySelector('[data-combo-chart-detail]');
    assert.equal(detail2025.dataset.comboDetailState, 'selected');
    assert.equal(detail2025.dataset.comboDetailKey, '2025');
    assert.equal(detail2025.querySelector('[data-combo-detail-period]').textContent, '2025年');
    assert.equal(detail2025.querySelector('[data-combo-detail-meta]').textContent, '1対局 / 1回');
    assert.equal(detail2025.querySelector('[data-combo-detail-bar-value]').textContent, '+3,250P');
    assert.equal(detail2025.querySelector('[data-combo-detail-cum-value]').textContent, '+3,250P');
    assert.ok(root.querySelector('[data-combo-selected-band="2025"]'));
    assert.ok(root.querySelector('[data-combo-selected-guide="2025"]'));
    assert.ok(root.querySelector('[data-combo-dot-halo="2025"]'));
    assert.equal(
      root.querySelector('[data-action="select-career-trend-point"][data-point-key="2025"]').getAttribute('aria-pressed'),
      'true'
    );

    // 2026年へ切替すると累積合計P（+6,250P）と単年合計P（+3,000P）が切り替わる
    root.querySelector('[data-action="select-career-trend-point"][data-point-key="2026"]').click();
    const detail2026 = root.querySelector('[data-combo-chart-detail]');
    assert.equal(detail2026.dataset.comboDetailKey, '2026');
    assert.equal(detail2026.querySelector('[data-combo-detail-period]').textContent, '2026年');
    assert.equal(detail2026.querySelector('[data-combo-detail-bar-value]').textContent, '+3,000P');
    assert.equal(detail2026.querySelector('[data-combo-detail-cum-value]').textContent, '+6,250P');

    // 同じ列を再タップすると選択解除される
    root.querySelector('[data-action="select-career-trend-point"][data-point-key="2026"]').click();
    assert.equal(root.querySelector('[data-combo-chart-detail]').dataset.comboDetailState, 'idle');

    // キーボード Enter / ArrowRight / Escape 操作を検証する
    const hit2025 = root.querySelector('[data-action="select-career-trend-point"][data-point-key="2025"]');
    hit2025.dispatchEvent(new FakeEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.equal(root.querySelector('[data-combo-chart-detail]').dataset.comboDetailKey, '2025');
    root
      .querySelector('[data-action="select-career-trend-point"][data-point-key="2025"]')
      .dispatchEvent(new FakeEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    assert.equal(root.querySelector('[data-combo-chart-detail]').dataset.comboDetailKey, '2026');
    doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(root.querySelector('[data-combo-chart-detail]').dataset.comboDetailState, 'idle');

    // 4. 月別へ切り替えると選択が初期化され、各月タップで日本語月名・単月合計P・年内累積合計Pが表示され × で解除できる
    root.querySelector('[data-action="set-career-trend-granularity"][data-granularity="monthly"]').click();
    assert.equal(root.querySelector('[data-combo-chart-detail]').dataset.comboDetailState, 'idle');
    assert.deepEqual(
      root.querySelectorAll('svg[data-balance-combo-svg] text[data-combo-x-label]').map((el) => el.textContent),
      ['4月', '5月']
    );

    root.querySelector('[data-action="select-career-trend-point"][data-point-key="2026-05"]').click();
    const detailMay = root.querySelector('[data-combo-chart-detail]');
    assert.equal(detailMay.dataset.comboDetailKey, '2026-05');
    assert.equal(detailMay.querySelector('[data-combo-detail-period]').textContent, '2026年5月');
    assert.equal(detailMay.querySelector('[data-combo-detail-bar-value]').textContent, '+650P');
    assert.equal(detailMay.querySelector('[data-combo-detail-cum-value]').textContent, '+3,000P');

    root.querySelector('[data-action="clear-career-trend-point"]').click();
    assert.equal(root.querySelector('[data-combo-chart-detail]').dataset.comboDetailState, 'idle');

    // 5. 存在しない期間キー指定時はエラーを通知して拒否する
    const badHit = root.querySelector('[data-action="select-career-trend-point"][data-point-key="2026-04"]');
    badHit.dataset.pointKey = '2026-99';
    badHit.click();
    assert.match(root.querySelector('[role="alert"]').textContent, /存在しないグラフ期間/);
  });
});

describe('UI検証: 対戦相手別成績画面(00700)の条件引き継ぎ・抜け番除外直接差独立カード・対象切替非提供 (RULE-00700-001〜002 / SCN-MJA-011)', () => {
  it('同一半荘同卓基準の直接差4指標・4段階整列・多重枠なし独立カード・カード選択切替非提供・00600双方向条件引き継ぎを検証する', () => {
    const { root, modalRoot } = mountTestApp(seedMultiSessionStatsData, { referenceDate: '2026-05-15' });
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();

    // 1. 山田（自分: p1）の対象状態で 00700 へ遷移し、抜け番除外の相手別直接差カード4件を全件突合する
    root.querySelector('[data-action="open-opponent-stats"]').click();
    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, '山田（自分）');
    assert.equal(root.querySelector('[data-action="open-career-user-modal"]'), null);
    assert.equal(root.querySelector('header [data-screen="00400"]'), null);

    const oppCards = root.querySelectorAll('article.card.opponent-card');
    assert.equal(oppCards.length, 4);
    for (const card of oppCards) {
      assert.equal(card.querySelectorAll('.card').length, 0, '独立カード内部に多重枠入れ子を持たない');
      assert.equal(card.querySelector('[data-action="switch-detail-player"]'), null);
      assert.equal(card.tagName, 'ARTICLE');
      assert.deepEqual(
        card.querySelectorAll('.opponent-metric-item .muted').map((el) => el.textContent.trim()),
        ['スコア', 'チップ', '合計P', '対局数']
      );
    }

    const snapshotOpponents = () =>
      root.querySelectorAll('article.card.opponent-card').map((card) => ({
        id: card.dataset.opponentCard,
        name: card.querySelector('[data-opp-name]').textContent.trim(),
        balance: card.querySelector('[data-opp-balance]').textContent.trim(),
        score: card.querySelector('[data-opp-score]').textContent.trim(),
        chips: card.querySelector('[data-opp-chips]').textContent.trim(),
        games: card.querySelector('[data-opp-games]').textContent.trim(),
      }));

    // s-2026-04 で抜け番だった田中(p5)とのチップ差(3-0=+3枚)は同卓していないため加算されず 0枚 になること（RULE-00700-001）
    assert.deepEqual(snapshotOpponents(), [
      { id: 'p3', name: '鈴木', balance: '+8,500P', score: '+150pt', chips: '+5枚', games: '3回' },
      { id: 'p2', name: '佐藤', balance: '+2,050P', score: '+25pt', chips: '+4枚', games: '3回' },
      { id: 'p4', name: '高橋', balance: '+11,200P', score: '+212pt', chips: '+3枚', games: '2回' },
      { id: 'p5', name: '田中', balance: '+3,250P', score: '+65pt', chips: '0枚', games: '1回' },
    ]);

    // 相手カードをクリックしても表示対象プレイヤーは切り替わらない（RULE-00700-002）
    oppCards[0].click();
    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, '山田（自分）');

    // 2. 00600 へ戻り、ユーザ変更で「田中」(p5) を選択して再度 00700 へ遷移すると、抜け番すれ違いの p4 が除外され、p1 に「（自分）」が併記される
    root.querySelector('header [data-action="switch-screen"][data-screen="00600"]').click();
    root.querySelector('[data-action="open-career-user-modal"]').click();
    modalRoot.querySelector('[data-action="select-career-user"][data-player-id="p5"]').click();
    root.querySelector('[data-action="open-opponent-stats"]').click();

    assert.equal(root.querySelector('[data-detail-player-heading]').textContent, '田中');
    assert.equal(root.querySelector('[data-opponent-card="p4"]'), null);
    assert.deepEqual(snapshotOpponents(), [
      { id: 'p3', name: '鈴木', balance: '-2,150P', score: '-43pt', chips: '0枚', games: '1回' },
      { id: 'p1', name: '山田（自分）', balance: '-3,250P', score: '-65pt', chips: '0枚', games: '1回' },
      { id: 'p2', name: '佐藤', balance: '-5,000P', score: '-100pt', chips: '0枚', games: '1回' },
    ]);

    // 3. 00700 上でフィルターモーダルを開き、期間「先月」(2026-04: p5は抜け番0回) に変更すると同卓相手0人の空状態案内になる
    root.querySelector('[data-action="open-stats-filter"]').click();
    const periodSelect = modalRoot.querySelector('#stats-filter-period');
    periodSelect.value = 'lastMonth';
    periodSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(root.querySelector('[data-opponent-empty]'));
    assert.equal(root.querySelectorAll('article.card.opponent-card').length, 0);

    // 00700 上で期間逆転エラーにした場合もモーダル内にエラーバナーを表示して適用を拒否する
    root.querySelector('[data-action="open-stats-filter"]').click();
    modalRoot.querySelector('#stats-filter-period').value = 'custom';
    modalRoot.querySelector('#stats-filter-period').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('#stats-filter-start-date').value = '2026-06-10';
    modalRoot.querySelector('#stats-filter-start-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('#stats-filter-end-date').value = '2026-06-01';
    modalRoot.querySelector('#stats-filter-end-date').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(modalRoot.querySelector('[data-stats-filter-error]'));

    // 00700 上で期間を「今月」に変更して「← 通算成績」で 00600 へ戻ると、対象プレイヤー（田中）と期間（今月）が維持されている
    modalRoot.querySelector('#stats-filter-period').value = 'thisMonth';
    modalRoot.querySelector('#stats-filter-period').dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(root.querySelectorAll('article.card.opponent-card').length, 3);
    root.querySelector('header [data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelector('[data-career-target-name]').textContent.trim(), '田中');
    assert.equal(root.querySelector('[data-stats-filter-summary]').textContent, '今月 / 全ルール');
  });

  it('00600・00700のレスポンシブ一覧・タップ領域44x44px・間隔8px以上・入力16px以上・16文字長名の（自分）分離保持を検証する', () => {
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');

    const inputRule = cssSource.match(/(?:\r?\n){2}input,\s*select,\s*textarea\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(inputRule, /font-size:\s*16px;/);
    assert.match(inputRule, /min-height:\s*44px;/);

    assert.match(cssSource, /\.num\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/);
    assert.match(cssSource, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

    assert.match(cssSource, /\.desktop-table-wrap\s*\{\s*display:\s*none;\s*\}/);
    assert.match(cssSource, /\.mobile-breakdown-list\s*\{\s*display:\s*flex;\s*\}/);
    assert.match(cssSource, /@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*?\.desktop-table-wrap\s*\{\s*display:\s*block;/);
    assert.match(cssSource, /\.sticky-col\s*\{[^}]*position:\s*sticky;[^}]*left:\s*0;/s);

    // 開閉ヘッダーボタンとユーザ変更候補ボタンが 44x44px 以上かつ隣接間隔 8px 以上を確保していること
    const collapsibleBtnBlock = cssSource.match(/\.collapsible-header-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(collapsibleBtnBlock, /min-height:\s*44px;/);
    assert.match(collapsibleBtnBlock, /min-width:\s*44px;/);
    const collapsibleRowBlock = cssSource.match(/\.collapsible-header-row\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(collapsibleRowBlock, /gap:\s*8px;/);

    const userOptBlock = cssSource.match(/\.career-user-option\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(userOptBlock, /min-height:\s*44px;/);
    assert.match(userOptBlock, /min-width:\s*44px;/);
    const flatRowWrapBlock = cssSource.match(/(?:\r?\n){2}\.flat-row-wrap\s*\{([^}]*)\}/)?.[1] ?? '';
    const wrapPadY = Number(flatRowWrapBlock.match(/padding:\s*(\d+)px/)?.[1]);
    assert.ok(wrapPadY * 2 + 1 >= 8, 'ユーザ変更候補ボタン間の上下間隔が8px以上確保されている');

    // 最大16文字プレイヤー名登録時に 00600 ユーザ変更バー・モーダル・00700 ヘッダーおよび相手カードで省略表示と（自分）が分離保持されること
    const longSelfName = '十六文字の最大長プレイヤー名確認';
    assert.equal(longSelfName.length, 16);

    const { root, modalRoot } = mountTestApp(
      (store) => {
        seedMultiSessionStatsData(store);
        store.renamePlayer('p1', longSelfName);
      },
      { referenceDate: '2026-05-15' }
    );

    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(
      root.querySelector('[data-career-target-name] .player-label-wrap .ellipsis-text').textContent,
      longSelfName
    );
    assert.equal(
      root.querySelector('[data-career-target-name] .player-label-wrap .self-label-suffix').textContent,
      '（自分）'
    );

    root.querySelector('[data-action="open-career-user-modal"]').click();
    modalRoot.querySelector('[data-action="select-career-user"][data-player-id="p2"]').click();
    root.querySelector('[data-action="open-opponent-stats"]').click();

    const oppP1Card = root.querySelector('[data-opponent-card="p1"]');
    assert.ok(oppP1Card);
    assert.equal(oppP1Card.querySelector('[data-opp-name] .ellipsis-text').textContent, longSelfName);
    assert.equal(oppP1Card.querySelector('[data-opp-name] .self-label-suffix').textContent, '（自分）');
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
    failPutOnFetch = false,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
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
    addAllCacheModes: [],
  };

  const swBaseHref = new URL('./', swLocation.href).href;

  const resolveAssetKey = (reqOrUrl, matchOptions = {}) => {
    const rawUrl = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url;
    const u = new URL(rawUrl, swLocation.href);
    if (matchOptions.ignoreSearch) {
      u.search = '';
    }
    return u.href;
  };

  const resolveRelativeLabel = (reqOrUrl) => {
    if (typeof reqOrUrl === 'string') {
      return reqOrUrl;
    }
    const href = new URL(reqOrUrl.url, swLocation.href).href;
    return href.startsWith(swBaseHref) ? `./${href.slice(swBaseHref.length)}` : href;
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
          for (const entry of urls) {
            state.addAllCacheModes.push(typeof entry === 'string' ? 'default' : entry.cache);
            const key = resolveAssetKey(entry);
            const rel = resolveRelativeLabel(entry);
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
          if (state.inFetchPhase && failPutOnFetch) {
            throw new Error('CacheStorage put failed during fetch');
          }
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
    fetch: (req, init) => networkFetch(req, init),
    URL,
    Request,
    AbortController,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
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
  it('http:/https: 配信時は相対パス ./sw.js (scope: "./", updateViaCache: "none") を登録し、登録失敗やキャッシュ失敗時はエラーバナーとトーストの双方で明示通知する', async () => {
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
      assert.deepEqual(calls, [
        { scriptUrl: './sw.js', options: { scope: './', updateViaCache: 'none' } },
      ]);
      assert.equal(root.querySelector('.banner-error'), null);
      assert.equal(toastRoot.querySelector('.toast-box.is-error'), null);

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
    assert.match(failEnv.root.querySelector('.banner-error[role="alert"]').textContent, /Service Worker の登録に失敗しました/);
    assert.match(failEnv.toastRoot.querySelector('.toast-box.is-error[role="alert"]').textContent, /Service Worker の登録に失敗しました/);

    const installingListeners = [];
    const installingWorker = {
      state: 'installing',
      addEventListener(type, fn) {
        if (type === 'statechange') installingListeners.push(fn);
      },
    };
    const redundantEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      navigator: {
        serviceWorker: {
          addEventListener() {},
          async register() {
            return { installing: installingWorker, waiting: null, active: null };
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

  it('file: プロトコル直接実行時は Service Worker 非登録と判定してエラー停止せず、初回自分登録から全画面操作とローカルストレージ保存が単一HTMLで動作する', async () => {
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

    // 初回自分登録モーダルで自分を登録後、新規対局で3人追加して対局作成
    modalRoot.querySelector('#initial-self-name-input').value = '山田';
    modalRoot.querySelector('form[data-modal-form="initial-self"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );

    root.querySelector('[data-action="open-new-session"]').click();
    modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    for (const memberName of ['佐藤', '鈴木', '高橋']) {
      const pickerInput = modalRoot.querySelector('[data-session-member-search]');
      pickerInput.value = memberName;
      pickerInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
      modalRoot.querySelector('[data-action="quick-add-member-from-search"]').click();
    }
    modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    const createForm = modalRoot.querySelector('form[data-modal-form="session"]');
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

    // スコア帳 (00100) で単価設定が存在し、精算画面 (00200) -> 対局一覧 (00500) -> 通算成績 (00600) -> 対戦相手別成績 (00700) -> 設定 (00400) の全画面遷移が動作する
    assert.ok(root.querySelector('#rate-input'));
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('#rate-input'), null);
    assert.ok(root.querySelector('[data-final-settlement-card]'));
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('.nav-tabs [data-action="switch-screen"][data-screen="00600"]').click();
    assert.ok(root.querySelector('svg[data-balance-combo-svg]'));
    root.querySelector('[data-action="open-opponent-stats"]').click();
    assert.equal(root.querySelectorAll('article.card.opponent-card').length, 3);
    root.querySelector('header [data-action="switch-screen"][data-screen="00600"]').click();
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(root.querySelector('h1').textContent, '雀卓');
    assert.ok(root.querySelector('[data-ledger-panel="players"]'));

    const savedPayload = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    assert.equal(
      savedPayload.sessions.some(
        (s) => s.date === '2026-05-15' && s.memo === 'ローカルHTML直接実行対局' && !('title' in s)
      ),
      true
    );
  });

  it('sw.js のサブパス相対プリキャッシュ・旧キャッシュ削除・オフライン応答・空catch不在とキャッシュ障害時の通知再送出を検証する', async () => {
    const swSource = readFileSync(resolve(rootDir, 'sw.js'), 'utf8');
    assert.equal(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(swSource), false);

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

    const builder = new SingleFileHtmlBuilder(rootDir);
    const expectedCacheName = builder.computeCacheName(builder.buildHtmlString());
    assert.match(expectedCacheName, /^janbo-auto-shell-[0-9a-f]{12}$/);
    const cacheNameMatch = swSource.match(/^const CACHE_NAME = '(janbo-auto-shell-[0-9a-f]{12})';$/m);
    assert.ok(cacheNameMatch, 'sw.js の CACHE_NAME が12桁SHA-256ハッシュ形式であること');
    assert.equal(
      cacheNameMatch[1],
      expectedCacheName,
      'sw.js の CACHE_NAME が現在のビルド出力ハッシュと完全一致していること'
    );

    sw.cachesMap.set('janbo-auto-shell-legacy', new Map([['old', {}]]));
    sw.cachesMap.set('janbo-auto-shell-v1', new Map([['https://example.local/janbo-subpath/index.html', { body: 'stale-v1' }]]));
    await sw.dispatchInstall();
    assert.equal(sw.state.skipWaitingCount, 1);
    assert.deepEqual(sw.state.addAllCacheModes, ['reload', 'reload', 'reload', 'reload']);

    const activeCache = sw.cachesMap.get(expectedCacheName);
    assert.ok(activeCache);
    assert.deepEqual(
      [...activeCache.keys()],
      [
        'https://example.local/janbo-subpath/',
        'https://example.local/janbo-subpath/index.html',
        'https://example.local/janbo-subpath/manifest.webmanifest',
        'https://example.local/janbo-subpath/icon.png',
      ]
    );

    await sw.dispatchActivate();
    assert.equal(sw.cachesMap.has('janbo-auto-shell-legacy'), false);
    assert.equal(sw.cachesMap.has('janbo-auto-shell-v1'), false);
    assert.equal(sw.cachesMap.has(expectedCacheName), true);
    assert.equal(sw.state.claimCount, 1);

    const iconRes = await sw.dispatchFetch({ url: './icon.png' });
    assert.equal(iconRes.body, 'precached:./icon.png');

    const manifestRes = await sw.dispatchFetch({ url: './manifest.webmanifest' });
    assert.equal(manifestRes.body, 'precached:./manifest.webmanifest');

    const navRes = await sw.dispatchFetch({
      url: 'https://example.local/janbo-subpath/?source=pwa',
      mode: 'navigate',
    });
    assert.equal(navRes.body, 'precached:./');

    assert.equal(await sw.dispatchFetch({ url: './index.html', method: 'POST' }), undefined);
    assert.equal(await sw.dispatchFetch({ url: 'https://other.origin.example/data.json' }), undefined);
    assert.equal(await sw.dispatchFetch({ url: './sw.js' }), undefined);

    const brokenInstallSw = createServiceWorkerHarness({ failAddAll: true });
    await assert.rejects(() => brokenInstallSw.dispatchInstall(), /プリキャッシュ対象資産の取得に失敗/);
    assert.equal(brokenInstallSw.postedMessages.length, 1);
    assert.equal(brokenInstallSw.postedMessages[0].type, 'JANBO_SW_CACHE_ERROR');
    assert.equal(brokenInstallSw.postedMessages[0].phase, 'install');

    const brokenFetchSw = createServiceWorkerHarness({ failOpenOnFetch: true });
    await assert.rejects(
      () => brokenFetchSw.dispatchFetch({ url: './index.html' }),
      /CacheStorage open failed/
    );
    assert.equal(brokenFetchSw.postedMessages.length, 1);
    assert.equal(brokenFetchSw.postedMessages[0].type, 'JANBO_SW_CACHE_ERROR');
    assert.equal(brokenFetchSw.postedMessages[0].phase, 'fetch');
  });

  it('sw.js のナビゲーション取得はオンライン時に cache: "no-cache" のネットワーク優先でキャッシュ更新し、非正常応答・タイムアウト時はキャッシュ非汚染でフォールバックし、フォールバック不在時は通知エラーとする', async () => {
    const requestedCacheModes = [];
    let mode = 'ok';
    let capturedAbortSignal = null;
    let scheduledDelay = null;
    let clearedTimer = false;
    let scheduledCallback = null;
    let notifyTimerScheduled = null;

    const sw = createServiceWorkerHarness({
      swUrl: 'https://example.local/janbo-subpath/sw.js',
      setTimeoutFn: (fn, delay) => {
        scheduledDelay = delay;
        scheduledCallback = fn;
        if (notifyTimerScheduled) {
          const resolveFn = notifyTimerScheduled;
          notifyTimerScheduled = null;
          resolveFn(fn);
        }
        return 777;
      },
      clearTimeoutFn: (id) => {
        if (id === 777) clearedTimer = true;
      },
      networkFetch: async (req, init) => {
        requestedCacheModes.push(req.cache);
        capturedAbortSignal = init?.signal ?? null;
        if (mode === 'ok') {
          return {
            ok: true,
            status: 200,
            url: req.url,
            body: `latest-html:${req.url}`,
            clone() {
              return { ...this };
            },
          };
        }
        if (mode === 'http-503') {
          return {
            ok: false,
            status: 503,
            url: req.url,
            body: '503 Service Unavailable',
            clone() {
              return { ...this };
            },
          };
        }
        if (mode === 'hang') {
          return new Promise(() => {});
        }
        throw new Error('Offline network failure');
      },
    });

    await sw.dispatchInstall();
    await sw.dispatchActivate();

    // 1. オンライン正常応答: cache: 'no-cache' で最新HTMLを返し、正規化URLキャッシュも更新する
    const onlineNav = await sw.dispatchFetch({
      url: 'https://example.local/janbo-subpath/?source=pwa',
      mode: 'navigate',
    });
    assert.equal(onlineNav.body, 'latest-html:https://example.local/janbo-subpath/?source=pwa');
    assert.equal(requestedCacheModes.at(-1), 'no-cache');
    assert.equal(scheduledDelay, 3000);
    assert.equal(clearedTimer, true);

    // 2. 非正常応答 (HTTP 503): キャッシュを503応答で上書きせず、直前に更新された正常キャッシュへフォールバックする
    mode = 'http-503';
    const fallbackOn503 = await sw.dispatchFetch({
      url: 'https://example.local/janbo-subpath/?source=pwa',
      mode: 'navigate',
    });
    assert.equal(fallbackOn503.body, 'latest-html:https://example.local/janbo-subpath/?source=pwa');
    assert.equal(sw.postedMessages.length, 0);

    // 3. 3,000ms タイムアウト: AbortController を中断してキャッシュへフォールバックする
    mode = 'hang';
    clearedTimer = false;
    scheduledCallback = null;
    const timerReady = new Promise((res) => {
      notifyTimerScheduled = res;
    });
    const hangPromise = sw.dispatchFetch({
      url: 'https://example.local/janbo-subpath/',
      mode: 'navigate',
    });
    const fireTimeout = await timerReady;
    assert.equal(typeof fireTimeout, 'function');
    fireTimeout();
    const fallbackOnTimeout = await hangPromise;
    assert.equal(fallbackOnTimeout.body, 'latest-html:https://example.local/janbo-subpath/?source=pwa');
    assert.equal(capturedAbortSignal?.aborted, true);
    assert.equal(clearedTimer, true);
    assert.equal(sw.postedMessages.length, 0);

    // 4. フォールバック可能なキャッシュ不在かつ非正常応答時はエラー通知して送出する
    sw.cachesMap.clear();
    mode = 'http-503';
    await assert.rejects(
      () =>
        sw.dispatchFetch({
          url: 'https://example.local/janbo-subpath/',
          mode: 'navigate',
        }),
      /HTTP 503/
    );
    assert.equal(sw.postedMessages.length, 1);
    assert.equal(sw.postedMessages[0].type, 'JANBO_SW_CACHE_ERROR');
    assert.equal(sw.postedMessages[0].phase, 'fetch');

    // 5. プリキャッシュ残存状態でナビゲーション正常取得後の cache.put が失敗した場合はフォールバックせず1回のみ通知して送出する
    const brokenPutSw = createServiceWorkerHarness({
      swUrl: 'https://example.local/janbo-subpath/sw.js',
      failPutOnFetch: true,
      networkFetch: async (req) => ({
        ok: true,
        status: 200,
        url: req.url,
        body: `latest-html:${req.url}`,
        clone() {
          return { ...this };
        },
      }),
    });
    await brokenPutSw.dispatchInstall();
    await brokenPutSw.dispatchActivate();
    await assert.rejects(
      () =>
        brokenPutSw.dispatchFetch({
          url: 'https://example.local/janbo-subpath/?source=pwa',
          mode: 'navigate',
        }),
      /CacheStorage put failed during fetch/
    );
    assert.equal(brokenPutSw.postedMessages.length, 1);
    assert.equal(brokenPutSw.postedMessages[0].type, 'JANBO_SW_CACHE_ERROR');
    assert.equal(brokenPutSw.postedMessages[0].phase, 'fetch');
  });

  it('ホーム画面PWAのフォアグラウンド復帰時更新確認（オフライン非阻害）と新Service Worker切替時の安全な自動再読み込み（初回非リロード・操作中保留）を検証する', async () => {
    // ケース1: 初回インストール時 (controller === null) は1回目の controllerchange でリロードせず、2回目切替で1回のみリロードする
    const firstCtrlListeners = [];
    let firstReloadCount = 0;
    let firstUpdateCount = 0;
    let firstUpdateShouldFail = false;
    const firstNavigator = {
      onLine: true,
      serviceWorker: {
        controller: null,
        addEventListener(type, fn) {
          if (type === 'controllerchange') firstCtrlListeners.push(fn);
        },
        async register() {
          return {
            async update() {
              firstUpdateCount += 1;
              if (firstUpdateShouldFail) {
                throw new TypeError('Failed to fetch sw.js');
              }
            },
          };
        },
      },
    };
    const firstEnv = mountTestApp(
      (store) => {
        store.load();
        store.addPlayer({ id: 'p1', name: '山田' });
        store.toggleSelfPlayer('p1');
      },
      {
        location: {
          protocol: 'https:',
          reload() {
            firstReloadCount += 1;
          },
        },
        navigator: firstNavigator,
      }
    );
    await firstEnv.app.pwaRegistrationResult();

    // visibilityState=hidden や pageshow(persisted=false) では update() を呼ばない
    firstEnv.doc.visibilityState = 'hidden';
    firstEnv.doc.dispatchEvent(new FakeEvent('visibilitychange'));
    globalThis.window.dispatchEvent({ type: 'pageshow', persisted: false });
    assert.equal(firstUpdateCount, 0);

    // visibilityState=visible と pageshow(persisted=true) で update() が呼ばれる
    firstEnv.doc.visibilityState = 'visible';
    firstEnv.doc.dispatchEvent(new FakeEvent('visibilitychange'));
    assert.deepEqual(await firstEnv.app.lastPwaUpdateResult(), { status: 'updated' });
    assert.equal(firstUpdateCount, 1);

    globalThis.window.dispatchEvent({ type: 'pageshow', persisted: true });
    assert.deepEqual(await firstEnv.app.lastPwaUpdateResult(), { status: 'updated' });
    assert.equal(firstUpdateCount, 2);

    // オフライン時は update() をスキップしエラーバナーを出さない
    firstNavigator.onLine = false;
    firstEnv.doc.dispatchEvent(new FakeEvent('visibilitychange'));
    assert.deepEqual(await firstEnv.app.lastPwaUpdateResult(), { status: 'skipped-offline' });
    assert.equal(firstUpdateCount, 2);
    assert.equal(firstEnv.root.querySelector('.banner-error'), null);

    // オンライン判定でも一時通信断で update() が失敗した場合はエラーバナーを出さず failed を返す
    firstNavigator.onLine = true;
    firstUpdateShouldFail = true;
    firstEnv.doc.dispatchEvent(new FakeEvent('visibilitychange'));
    const failedUpdateRes = await firstEnv.app.lastPwaUpdateResult();
    assert.equal(failedUpdateRes.status, 'failed');
    assert.equal(firstEnv.root.querySelector('.banner-error'), null);
    assert.equal(firstEnv.toastRoot.querySelector('.toast-box.is-error'), null);

    // 初回制御確立の controllerchange ではリロードしない
    assert.equal(firstCtrlListeners.length, 1);
    firstCtrlListeners[0]();
    assert.equal(firstReloadCount, 0);

    // 2回目の controllerchange（新バージョン適用）では通常画面のため即時1回のみリロードする
    firstCtrlListeners[0]();
    firstCtrlListeners[0]();
    assert.equal(firstReloadCount, 1);

    // ケース2: 既存制御中 (controller !== null) でモーダル・確認モーダル操作中は保留し、処理完了後に自動再読み込みする
    const modalCtrlListeners = [];
    let modalReloadCount = 0;
    const modalEnv = mountTestApp(
      (store) => {
        store.load();
        store.addPlayer({ id: 'p1', name: '山田' });
        store.addPlayer({ id: 'p2', name: '佐藤' });
        store.addPlayer({ id: 'p3', name: '鈴木' });
        store.addPlayer({ id: 'p4', name: '高橋' });
        store.toggleSelfPlayer('p1');
        store.createSession({
          id: 's1',
          date: '2026-05-15',
          ruleId: store.rules().first().id(),
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        });
      },
      {
        location: {
          protocol: 'https:',
          reload() {
            modalReloadCount += 1;
          },
        },
        navigator: {
          onLine: true,
          serviceWorker: {
            controller: { state: 'activated' },
            addEventListener(type, fn) {
              if (type === 'controllerchange') modalCtrlListeners.push(fn);
            },
            async register() {
              return { async update() {} };
            },
          },
        },
      }
    );
    await modalEnv.app.pwaRegistrationResult();

    // 対局設定モーダルを開いた状態で controllerchange 発火 -> 保留
    modalEnv.root.querySelector('[data-action="open-session"][data-session-id="s1"]').click();
    modalEnv.root.querySelector('[data-action="open-edit-session"]').click();
    assert.ok(modalEnv.modalRoot.querySelector('form[data-modal-form="session"]'));
    modalCtrlListeners[0]();
    assert.equal(modalReloadCount, 0);

    // 確認モーダルへ遷移して削除承認した場合、onConfirm による削除完了後にリロードされる
    modalEnv.modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    assert.equal(modalReloadCount, 0);
    modalEnv.modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(modalReloadCount, 1);
    const afterDeletePayload = JSON.parse(modalEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(afterDeletePayload.sessions.length, 0);

    // ケース3: 単価キーパッド編集中は保留し、確定保存完了後に自動再読み込みする
    const keypadCtrlListeners = [];
    let keypadReloadCount = 0;
    const keypadEnv = mountTestApp(
      (store) => {
        store.load();
        store.addPlayer({ id: 'p1', name: '山田' });
        store.addPlayer({ id: 'p2', name: '佐藤' });
        store.addPlayer({ id: 'p3', name: '鈴木' });
        store.addPlayer({ id: 'p4', name: '高橋' });
        store.toggleSelfPlayer('p1');
        store.createSession({
          id: 's1',
          date: '2026-05-15',
          ruleId: store.rules().first().id(),
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        });
      },
      {
        location: {
          protocol: 'https:',
          reload() {
            keypadReloadCount += 1;
          },
        },
        navigator: {
          onLine: true,
          serviceWorker: {
            controller: { state: 'activated' },
            addEventListener(type, fn) {
              if (type === 'controllerchange') keypadCtrlListeners.push(fn);
            },
            async register() {
              return { async update() {} };
            },
          },
        },
      }
    );
    await keypadEnv.app.pwaRegistrationResult();
    keypadEnv.root.querySelector('[data-action="open-session"][data-session-id="s1"]').click();
    keypadEnv.root.querySelector('[data-unit-price-box="rate"]').click();
    keypadCtrlListeners[0]();
    assert.equal(keypadReloadCount, 0);
    keypadEnv.root.querySelector('[data-unit-price-keypad] [data-keypad-key="1"]').click();
    keypadEnv.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    keypadEnv.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    keypadEnv.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(keypadReloadCount, 1);
    const savedAfterKeypad = JSON.parse(keypadEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(savedAfterKeypad.sessions[0].rate, 100);

    // ケース4: 非同期送信処理中 (JSONエクスポート実行中) は保留し、完了後に自動再読み込みする
    const submitCtrlListeners = [];
    let submitReloadCount = 0;
    let resolveExport;
    const exportPromiseGate = new Promise((res) => {
      resolveExport = res;
    });
    const submitEnv = mountTestApp(
      (store) => {
        store.load();
        store.addPlayer({ id: 'p1', name: '山田' });
        store.toggleSelfPlayer('p1');
      },
      {
        location: {
          protocol: 'https:',
          reload() {
            submitReloadCount += 1;
          },
        },
        navigator: {
          onLine: true,
          serviceWorker: {
            controller: { state: 'activated' },
            addEventListener(type, fn) {
              if (type === 'controllerchange') submitCtrlListeners.push(fn);
            },
            async register() {
              return { async update() {} };
            },
          },
        },
        backupExporter: {
          async exportBackup() {
            await exportPromiseGate;
            return { mode: 'web', status: 'completed', fileName: 'janbo-auto-backup-2026-05-15.json' };
          },
        },
      }
    );
    await submitEnv.app.pwaRegistrationResult();
    submitEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    submitEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    submitEnv.root.querySelector('[data-action="export-json"]').click();
    submitCtrlListeners[0]();
    assert.equal(submitReloadCount, 0);
    resolveExport();
    await submitEnv.app.lastExportResult();
    assert.equal(submitReloadCount, 1);
  });

  it('manifest.webmanifest・icon.png・ビルド出力HTMLの相対パス構成と外部スクリプト非依存を検証する', () => {
    const manifestPath = resolve(rootDir, 'manifest.webmanifest');
    const iconPath = resolve(rootDir, 'icon.png');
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
      assert.equal(icon.src.startsWith('./'), true);
      assert.equal(existsSync(resolve(rootDir, icon.src)), true);
    }

    const iconMeta = new IosAssetGenerator(rootDir).inspectPng(readFileSync(iconPath));
    assert.equal(iconMeta.width, 1024);
    assert.equal(iconMeta.height, 1024);
    assert.equal(iconMeta.colorType, 2);

    const builder = new SingleFileHtmlBuilder(rootDir);
    const builtHtml = builder.buildHtmlString();
    assert.equal(/<script[^>]+src\s*=/i.test(builtHtml), false, '外部 script src を含まない');
    assert.match(builtHtml, /<link\s+rel="manifest"\s+href="\.\/manifest\.webmanifest"\s*\/>/);
    assert.match(builtHtml, /<link\s+rel="icon"\s+href="\.\/icon\.png"\s+type="image\/png"\s*\/>/);
    assert.match(builtHtml, /<link\s+rel="apple-touch-icon"\s+href="\.\/icon\.png"\s*\/>/);
    assert.match(builtHtml, /<meta\s+name="theme-color"/);
    assert.match(builtHtml, /location:\s*window\.location/);
    assert.match(builtHtml, /navigator:\s*window\.navigator/);

    // ビルド連動キャッシュ名算出の決定論性・改行コード非依存・差分連動・異常系例外を検証する
    const cacheA = builder.computeCacheName(builtHtml);
    const cacheCrlf = builder.computeCacheName(builtHtml.replace(/\r?\n/g, '\r\n'));
    const cacheLf = builder.computeCacheName(builtHtml.replace(/\r\n/g, '\n'));
    const cacheChanged = builder.computeCacheName(`${builtHtml}<!-- rev -->`);
    assert.equal(cacheA, cacheCrlf);
    assert.equal(cacheA, cacheLf);
    assert.notEqual(cacheA, cacheChanged);
    assert.match(cacheChanged, /^janbo-auto-shell-[0-9a-f]{12}$/);

    const updatedSw = builder.buildServiceWorkerString(
      cacheChanged,
      "const CACHE_NAME = 'janbo-auto-shell-v1';\r\nconst APP_SHELL_ASSETS = [];\r\n"
    );
    assert.equal(updatedSw.includes(`const CACHE_NAME = '${cacheChanged}';`), true);

    assert.throws(() => builder.computeCacheName(''), /HTML文字列が空/);
    assert.throws(() => builder.buildServiceWorkerString('invalid-cache'), /不正なService Workerキャッシュ名形式/);
    assert.throws(
      () => builder.buildServiceWorkerString(cacheA, '// CACHE_NAME missing'),
      /単一の CACHE_NAME 定数宣言が見つからない/
    );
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
      seedFivePlayersWithSelf(store);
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
    assert.equal(verticalMove.defaultPrevented, false);
    assert.equal(b1.hasPointerCapture(11), false);
    assert.equal(parseTranslateX(b1.style.transform), 0);
    b1.dispatchEvent(
      new FakeEvent('pointerup', { clientX: 228, clientY: 76, pointerId: 11, timeStamp: 150 })
    );
    b1.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 151 }));
    assert.equal(root.querySelector('h1').textContent, '雀卓');
    assert.deepEqual(openCardIds(), []);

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
    b1.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 450 }));
    assert.equal(root.querySelector('h1').textContent, '雀卓');

    b1.dispatchEvent(
      new FakeEvent('pointerup', { clientX: 212, clientY: 42, pointerId: 12, timeStamp: 540 })
    );
    assert.equal(b1.hasPointerCapture(12), false);
    b1.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 542 }));
    assert.equal(root.querySelector('h1').textContent, '雀卓');
    assert.deepEqual(openCardIds(), []);
    assert.equal(parseTranslateX(b1.style.transform), 0);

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
    assert.equal(root.querySelector('h1').textContent, '雀卓');
    assert.deepEqual(openCardIds(), ['s-card-1']);
    assert.equal(parseTranslateX(bodyOf('s-card-1').style.transform), -80);
    assert.equal(deleteBtnOf('s-card-1').getAttribute('tabindex'), '0');
    assert.equal(deleteBtnOf('s-card-1').getAttribute('aria-hidden'), null);

    const b2 = bodyOf('s-card-2');
    b2.dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 250, clientY: 40, pointerId: 21, timeStamp: 1300 })
    );
    b2.dispatchEvent(
      new FakeEvent('pointermove', { clientX: 220, clientY: 41, pointerId: 21, timeStamp: 1330 })
    );
    assert.equal(cardOf('s-card-1').getAttribute('data-swipe-open'), 'false');
    assert.equal(parseTranslateX(bodyOf('s-card-1').style.transform), 0);

    b2.dispatchEvent(
      new FakeEvent('pointermove', { clientX: 155, clientY: 41, pointerId: 21, timeStamp: 1380 })
    );
    b2.dispatchEvent(
      new FakeEvent('pointerup', { clientX: 155, clientY: 41, pointerId: 21, timeStamp: 1410 })
    );
    b2.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 1, timeStamp: 1412 }));
    assert.deepEqual(openCardIds(), ['s-card-2']);
    assert.equal(parseTranslateX(bodyOf('s-card-2').style.transform), -80);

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

    swipeLeftOpen('s-card-1', 2000);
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
    assert.equal(root.querySelector('h1').textContent, '雀卓');

    swipeLeftOpen('s-card-1', 2500);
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
    assert.equal(root.querySelector('h1').textContent, '雀卓');

    swipeLeftOpen('s-card-1', 2850);
    bodyOf('s-card-1').click();
    assert.deepEqual(openCardIds(), []);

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

    swipeLeftOpen('s-card-2', 3000);
    const escEv = new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    doc.body.dispatchEvent(escEv);
    assert.equal(escEv.defaultPrevented, true);
    assert.deepEqual(openCardIds(), []);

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
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 's-phys-1',
        date: '2026-06-15',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });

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

    const cardEl = () => root.querySelector('[data-session-card="s-phys-1"]');
    const bodyEl = () => root.querySelector('.session-card-body[data-session-id="s-phys-1"]');
    const actionsEl = () => cardEl().querySelector('.session-card-actions');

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

    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 300, clientY: 30, pointerId: 1, timeStamp: 100 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 260, clientY: 30, pointerId: 1, timeStamp: 120 })
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), -30);
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 225, clientY: 30, pointerId: 1, timeStamp: 140 })
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), -65);

    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 150, clientY: 30, pointerId: 1, timeStamp: 160 })
    );
    const leftRubberX = parseTranslateX(bodyEl().style.transform);
    assert.ok(leftRubberX < -80 && leftRubberX > -115);
    assert.equal(actionsEl().classList.contains('is-visible'), true);
    assert.ok(Number.parseInt(actionsEl().style.width, 10) >= 119);

    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 350, clientY: 30, pointerId: 1, timeStamp: 280 })
    );
    const rightRubberX = parseTranslateX(bodyEl().style.transform);
    assert.ok(rightRubberX > 0 && rightRubberX < 12);
    assert.equal(actionsEl().classList.contains('is-visible'), false);

    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 350, clientY: 30, pointerId: 1, timeStamp: 380 })
    );
    assert.ok(rafQueue.size > 0);
    stepFrames(40);
    assert.equal(rafQueue.size, 0);
    assert.equal(parseTranslateX(bodyEl().style.transform), 0);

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
    assert.equal(cardEl().getAttribute('data-swipe-open'), 'true');
    const flickOpenFrames = stepFrames(45);
    assert.equal(rafQueue.size, 0);
    assert.ok(flickOpenFrames.some((x) => x < -80));
    assert.equal(parseTranslateX(bodyEl().style.transform), -80);

    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 160, clientY: 30, pointerId: 3, timeStamp: 1000 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 160, clientY: 30, pointerId: 3, timeStamp: 1020 })
    );
    stepFrames(3);
    const midFlightX = parseTranslateX(bodyEl().style.transform);
    assert.ok(midFlightX < -15 && midFlightX > -75);

    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 200, clientY: 30, pointerId: 4, timeStamp: 1080 })
    );
    assert.equal(rafQueue.size, 0);
    assert.equal(parseTranslateX(bodyEl().style.transform), midFlightX);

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

    reducedMotion = true;
    bodyEl().dispatchEvent(
      new FakeEvent('pointerdown', { clientX: 250, clientY: 30, pointerId: 6, timeStamp: 2000 })
    );
    bodyEl().dispatchEvent(
      new FakeEvent('pointermove', { clientX: 140, clientY: 30, pointerId: 6, timeStamp: 2050 })
    );
    assert.equal(parseTranslateX(bodyEl().style.transform), 0);
    bodyEl().dispatchEvent(
      new FakeEvent('pointerup', { clientX: 140, clientY: 30, pointerId: 6, timeStamp: 2080 })
    );
    assert.equal(rafQueue.size, 0);
    assert.equal(cardEl().getAttribute('data-swipe-open'), 'true');
    assert.equal(parseTranslateX(bodyEl().style.transform), -80);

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
      seedFivePlayersWithSelf(store);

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
      for (const item of swSettlement) {
        store.toggleTransferSettled('s-del-swipe', item.fromPlayerId(), item.toPlayerId());
        break;
      }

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
      const mdTotalFirst = [...store.settleSession('s-del-modal')][0];
      store.toggleTransferSettled(
        's-del-modal',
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
      1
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

    revealBySwipe('s-del-swipe');
    root.querySelector('[data-session-card="s-del-swipe"] .session-card-delete-btn').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '対局セッションを削除');
    assert.equal(
      modalRoot.querySelector('.modal-message').textContent,
      '「2026-05-20」の対局とすべての半荘・集計記録を削除します。よろしいですか？'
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
    assert.deepEqual(afterSwipeDel.sessions.map((s) => s.id), ['s-del-modal']);
    assert.equal(
      afterSwipeDel.sessionParticipants.some((p) => p.sessionId === 's-del-swipe'),
      false
    );
    assert.equal(afterSwipeDel.sessionParticipants.length, 4);
    assert.deepEqual(afterSwipeDel.halfGames.map((g) => g.id), ['g-md-1']);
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
    assert.equal(afterSwipeDel.players.length, 5);
    assert.equal(afterSwipeDel.rules.length, 8);

    root.querySelector('.session-card-body[data-session-id="s-del-modal"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    root.querySelector('header [data-action="open-edit-session"]').click();
    modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '対局セッションを削除');
    assert.equal(
      modalRoot.querySelector('.modal-message').textContent,
      '「2026-05-18」の対局とすべての半荘・集計記録を削除します。よろしいですか？'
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
    assert.equal(/transform|all/.test(bodyTransition), false);

    const deleteBtnBlock = cssSource.match(/\.session-card-delete-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    const minWidthPx = Number(deleteBtnBlock.match(/min-width:\s*(\d+)px;/)?.[1]);
    const minHeightPx = Number(deleteBtnBlock.match(/min-height:\s*(\d+)px;/)?.[1]);
    const widthPx = Number(deleteBtnBlock.match(/(?:^|\s)width:\s*(\d+)px;/)?.[1]);
    assert.ok(minWidthPx >= 44);
    assert.ok(minHeightPx >= 44);
    assert.ok(widthPx >= 44);

    assert.match(
      cssSource,
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.session-card-actions\s*\{\s*transition:\s*opacity/
    );

    const scoreCardBlock = cssSource.match(/\.score-card\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(scoreCardBlock, /padding:\s*12px\s+10px;/);
    assert.match(scoreCardBlock, /gap:\s*12px;/);

    const scoreToolbarBlock = cssSource.match(/\.score-card-toolbar\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(scoreToolbarBlock, /display:\s*grid;/);
    assert.match(scoreToolbarBlock, /grid-template-columns:\s*minmax\(0,\s*1fr\);/);
    assert.equal(Number(scoreToolbarBlock.match(/gap:\s*(\d+)px;/)?.[1]), 8);
    assert.match(scoreToolbarBlock, /margin-bottom:\s*0;/);

    const unitPriceGroupBlock = cssSource.match(/\.unit-price-group\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(unitPriceGroupBlock, /display:\s*grid;/);
    assert.match(unitPriceGroupBlock, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
    assert.equal(Number(unitPriceGroupBlock.match(/gap:\s*(\d+)px;/)?.[1]), 8);

    const unitPriceBoxBlock = cssSource.match(/\.unit-price-box\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(unitPriceBoxBlock, /position:\s*relative;/);
    assert.match(unitPriceBoxBlock, /display:\s*flex;/);
    assert.match(unitPriceBoxBlock, /flex-direction:\s*row;/);
    assert.match(unitPriceBoxBlock, /align-items:\s*center;/);
    assert.ok(Number(unitPriceBoxBlock.match(/min-width:\s*(\d+)px;/)?.[1]) >= 44);
    assert.equal(Number(unitPriceBoxBlock.match(/min-height:\s*(\d+)px;/)?.[1]), 34);
    assert.match(unitPriceBoxBlock, /padding:\s*6px\s+8px;/);
    assert.match(unitPriceBoxBlock, /border-radius:\s*var\(--radius-md\);/);
    assert.match(cssSource, /\.unit-price-box::after\s*\{[^}]*inset:\s*-6px\s+0;/s);

    const unitPriceFocusBlock =
      cssSource.match(/\.unit-price-box\.is-keypad-active,\s*\.unit-price-box:focus-within\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(unitPriceFocusBlock, /border-color:\s*var\(--primary\);/);
    assert.match(unitPriceFocusBlock, /box-shadow:/);

    const unitPriceLabelBlock = cssSource.match(/\.unit-price-label\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(unitPriceLabelBlock, /font-size:\s*11px;/);
    assert.match(unitPriceLabelBlock, /white-space:\s*nowrap;/);

    const unitPriceInputBlock = cssSource.match(/\.unit-price-input\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(unitPriceInputBlock, /border:\s*none;/);
    assert.match(unitPriceInputBlock, /font-weight:\s*700;/);
    const inputFontSize = Number(unitPriceInputBlock.match(/font-size:\s*(\d+)px;/)?.[1]);
    assert.ok(inputFontSize >= 16);

    const unitPriceUnitBlock = cssSource.match(/\.unit-price-unit\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(unitPriceUnitBlock, /font-size:\s*10px;/);
    assert.match(unitPriceUnitBlock, /white-space:\s*nowrap;/);

    const sessionHeaderNavBlock =
      cssSource.match(/\.nav-tabs\.session-header-nav\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(sessionHeaderNavBlock, /display:\s*grid;/);
    assert.match(sessionHeaderNavBlock, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);

    const sessionHeaderNavBtnBlock =
      cssSource.match(/\.session-fixed-header-row\s+\.session-header-nav-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.ok(Number(sessionHeaderNavBtnBlock.match(/min-height:\s*(\d+)px;/)?.[1]) >= 44);
    assert.ok(Number(sessionHeaderNavBtnBlock.match(/min-width:\s*(\d+)px;/)?.[1]) >= 44);
    assert.match(sessionHeaderNavBtnBlock, /font-size:\s*14px;/);
    assert.match(sessionHeaderNavBtnBlock, /white-space:\s*nowrap;/);
    const headerBackBtnBlock =
      cssSource.match(/\.app-header-fixed\s+\.header-top\s*>\s*\.header-back-btn\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.equal(Number(headerBackBtnBlock.match(/(?:^|\s)width:\s*(\d+)px;/)?.[1]), 46);
    assert.ok(Number(headerBackBtnBlock.match(/min-height:\s*(\d+)px;/)?.[1]) >= 44);
    assert.match(cssSource, /\.nav-tabs\.session-header-nav\s+\.session-header-nav-btn\s*\{[^}]*width:\s*100%;/s);
    assert.match(cssSource, /\.app-shell\.has-unit-price-keypad\s+\.session-fab-btn/);
    assert.match(cssSource, /\.app-shell\.has-fee-paid-keypad\s+\.session-fab-btn/);

    const hasUnitKeypadBlock =
      cssSource.match(/\.app-shell\.has-unit-price-keypad\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(hasUnitKeypadBlock, /safe-area-inset-bottom/);

    const unitPriceDockBlock =
      cssSource.match(/\.numeric-keypad-dock\.unit-price-keypad-dock\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.match(unitPriceDockBlock, /position:\s*fixed;/);
    assert.match(unitPriceDockBlock, /bottom:\s*0;/);
  });
});

/**
 * Capacitor Filesystem (`DATA` / `CACHE`) および Share ブリッジのインメモリテストスタブを構築する。
 * `Plugins` オブジェクト経由と `nativePromise` 経由の両呼び出し形態、ならびに任意の障害注入に対応する。
 * @param {{
 *   useNativePromiseOnly?: boolean,
 *   initialDataFiles?: Record<string, string>,
 *   readError?: Error|null,
 *   writeError?: Error|null,
 *   deleteError?: Error|null,
 *   shareError?: Error|null,
 *   omitWriteUri?: boolean
 * }} [options] ブリッジ構成オプション
 */
function createFakeCapacitorBridge(options = {}) {
  const {
    useNativePromiseOnly = false,
    initialDataFiles = {},
    omitWriteUri = false,
  } = options;
  const filesByDir = {
    DATA: new Map(Object.entries(initialDataFiles)),
    CACHE: new Map(),
  };
  const state = {
    readCalls: [],
    writeCalls: [],
    deleteCalls: [],
    getUriCalls: [],
    shareCalls: [],
    readError: options.readError ?? null,
    writeError: options.writeError ?? null,
    deleteError: options.deleteError ?? null,
    shareError: options.shareError ?? null,
  };

  const filesystemImpl = {
    async readFile(params) {
      state.readCalls.push(params);
      if (state.readError) {
        throw state.readError;
      }
      const dirMap = filesByDir[params.directory];
      if (!dirMap || !dirMap.has(params.path)) {
        const notFound = new Error(
          `'readFile' failed because file at '${params.path}' does not exist.`
        );
        notFound.code = 'OS-PLUG-FILE-0008';
        throw notFound;
      }
      return { data: dirMap.get(params.path) };
    },
    async writeFile(params) {
      state.writeCalls.push(params);
      if (state.writeError) {
        throw state.writeError;
      }
      if (!filesByDir[params.directory]) {
        filesByDir[params.directory] = new Map();
      }
      filesByDir[params.directory].set(params.path, String(params.data));
      const uri = `file:///var/mobile/Containers/Data/Application/App/${params.directory}/${params.path}`;
      return omitWriteUri ? {} : { uri };
    },
    async deleteFile(params) {
      state.deleteCalls.push(params);
      if (state.deleteError) {
        throw state.deleteError;
      }
      const dirMap = filesByDir[params.directory];
      if (!dirMap || !dirMap.has(params.path)) {
        const notFound = new Error(`File at '${params.path}' does not exist.`);
        notFound.code = 'OS-PLUG-FILE-0008';
        throw notFound;
      }
      dirMap.delete(params.path);
      return {};
    },
    async getUri(params) {
      state.getUriCalls.push(params);
      return {
        uri: `file:///var/mobile/Containers/Data/Application/App/${params.directory}/${params.path}`,
      };
    },
  };

  const shareImpl = {
    async share(params) {
      state.shareCalls.push(params);
      if (state.shareError) {
        throw state.shareError;
      }
      return { activityType: 'com.apple.UIKit.activity.SaveToFiles' };
    },
  };

  const capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    Plugins: useNativePromiseOnly
      ? {}
      : {
          Filesystem: filesystemImpl,
          Share: shareImpl,
        },
    async nativePromise(pluginName, methodName, payload) {
      if (pluginName === 'Filesystem' && typeof filesystemImpl[methodName] === 'function') {
        return await filesystemImpl[methodName](payload);
      }
      if (pluginName === 'Share' && typeof shareImpl[methodName] === 'function') {
        return await shareImpl[methodName](payload);
      }
      throw new Error(`Unknown nativePromise target: ${pluginName}.${methodName}`);
    },
  };

  return { capacitor, filesByDir, state };
}

describe('iOSネイティブ対応検証: NativeFileStorage・BackupFileExporter・SW非登録・00400案内・PNG仕様・セーフエリア・単一HTML互換 (RULE-CMN-001 / RULE-CMN-004 / RULE-CMN-005 / RULE-00400-005 / RULE-00400-008 / SCN-MJA-012 / SCN-MJA-013)', () => {
  it('NativeFileStorage: 初回双方不在時の初期化保存・既存永続ファイル読込・WebViewローカルストレージからの検証付き引き継ぎ移行・nativePromise対応を検証する', async () => {
    // 1. 永続ファイル・WebView localStorage とも不在の初回起動（Plugins.Filesystem 経由）
    const emptyBridge = createFakeCapacitorBridge();
    const emptyFallback = new MemoryStorage();
    const nativeStorageEmpty = new NativeFileStorage({
      capacitor: emptyBridge.capacitor,
      fallbackStorage: emptyFallback,
    });

    assert.throws(() => nativeStorageEmpty.getItem('janbo_auto_state_v1'), /初期化されていない/);

    const initEmptyRes = await nativeStorageEmpty.initialize();
    assert.deepEqual(initEmptyRes, { status: 'empty', migrated: false, error: null });
    assert.equal(nativeStorageEmpty.directory(), 'DATA');
    assert.equal(nativeStorageEmpty.encoding(), 'utf8');
    assert.equal(nativeStorageEmpty.getItem('janbo_auto_state_v1'), null);

    const doc1 = new FakeDocument();
    const root1 = doc1.createElement('div');
    const modal1 = doc1.createElement('div');
    const toast1 = doc1.createElement('div');
    doc1.body.appendChild(root1);
    doc1.body.appendChild(modal1);
    doc1.body.appendChild(toast1);
    globalThis.document = doc1;

    const app1 = new JanboApp({
      root: root1,
      modalRoot: modal1,
      toastRoot: toast1,
      storage: nativeStorageEmpty,
      capacitor: emptyBridge.capacitor,
      location: { protocol: 'capacitor:' },
    });
    app1.mount();
    await nativeStorageEmpty.flush();

    assert.ok(modal1.querySelector('form[data-modal-form="initial-self"]'));
    assert.equal(emptyBridge.state.writeCalls.length, 1);
    assert.equal(emptyBridge.state.writeCalls[0].directory, 'DATA');
    assert.equal(emptyBridge.state.writeCalls[0].encoding, 'utf8');
    assert.equal(emptyBridge.state.writeCalls[0].path, 'janbo_auto_state_v1.json');
    const firstSaved = JSON.parse(emptyBridge.filesByDir.DATA.get('janbo_auto_state_v1.json'));
    assert.equal(firstSaved.players.length, 0);
    assert.equal(firstSaved.selfPlayerId, null);
    assert.equal(firstSaved.rules.length, 8);
    assert.equal(firstSaved.sessions.length, 0);

    // 2. 永続ファイル不在（does not exist メッセージのみ・codeなし）＋ WebView localStorage に既存データ存在 → nativePromise 経由で検証引き継ぎ移行
    const legacyWebStorage = new MemoryStorage();
    const seedStore = new JanboStore({ storage: legacyWebStorage });
    seedFivePlayersWithSelf(seedStore);
    seedStore.createSession({
      id: 'sess-mig-1',
      date: '2026-06-12',
      memo: 'WebViewから引き継ぎ',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    seedStore.addHalfGame('sess-mig-1', {
      id: 'g-mig-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 42000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 28000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 18000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 12000 },
      ],
    });

    const migBridge = createFakeCapacitorBridge({ useNativePromiseOnly: true });
    let customNotFoundThrown = false;
    migBridge.state.readError = new Error('File does not exist');
    const nativeStorageMig = new NativeFileStorage({
      capacitor: migBridge.capacitor,
      fallbackStorage: legacyWebStorage,
    });
    const migRes = await nativeStorageMig.initialize();
    migBridge.state.readError = null;
    customNotFoundThrown = migBridge.state.readCalls.length === 1;
    assert.equal(customNotFoundThrown, true);
    assert.deepEqual(migRes, { status: 'migrated', migrated: true, error: null });
    assert.equal(migBridge.state.writeCalls.length, 1);
    assert.equal(migBridge.state.writeCalls[0].directory, 'DATA');

    const doc2 = new FakeDocument();
    const root2 = doc2.createElement('div');
    const modal2 = doc2.createElement('div');
    const toast2 = doc2.createElement('div');
    doc2.body.appendChild(root2);
    doc2.body.appendChild(modal2);
    doc2.body.appendChild(toast2);
    globalThis.document = doc2;

    const app2 = new JanboApp({
      root: root2,
      modalRoot: modal2,
      toastRoot: toast2,
      storage: nativeStorageMig,
      capacitor: migBridge.capacitor,
    });
    app2.mount();
    await nativeStorageMig.flush();

    assert.equal(modal2.querySelector('[role="dialog"]'), null);
    assert.equal(root2.querySelectorAll('.session-card').length, 1);
    assert.equal(root2.querySelector('[data-session-self-avg]').textContent, '1.00');
    assert.equal(root2.querySelector('[data-session-self-balance]').textContent, '+3,100P');

    // 3. 永続ファイルが既に存在する場合は fallbackStorage に別データがあっても永続ファイルを正として読み込む
    const staleFallback = new MemoryStorage();
    staleFallback.setItem('janbo_auto_state_v1', '{broken-should-be-ignored-when-data-file-exists');
    const loadedBridge = createFakeCapacitorBridge({
      initialDataFiles: {
        'janbo_auto_state_v1.json': migBridge.filesByDir.DATA.get('janbo_auto_state_v1.json'),
      },
    });
    const nativeStorageLoaded = new NativeFileStorage({
      capacitor: loadedBridge.capacitor,
      fallbackStorage: staleFallback,
    });
    const loadRes = await nativeStorageLoaded.initialize();
    assert.deepEqual(loadRes, { status: 'loaded', migrated: false, error: null });
    const parsedLoaded = JSON.parse(nativeStorageLoaded.getItem('janbo_auto_state_v1'));
    assert.equal(parsedLoaded.sessions[0].id, 'sess-mig-1');

    // removeItem と未知キー拒否も検証する
    assert.throws(() => nativeStorageLoaded.getItem('unknown_key'), /未対応のストレージキー/);
    assert.throws(() => nativeStorageLoaded.setItem('unknown_key', '{}'), /未対応のストレージキー/);
    nativeStorageLoaded.removeItem('janbo_auto_state_v1');
    await nativeStorageLoaded.flush();
    assert.equal(nativeStorageLoaded.getItem('janbo_auto_state_v1'), null);
    assert.equal(loadedBridge.filesByDir.DATA.has('janbo_auto_state_v1.json'), false);
  });

  it('NativeFileStorage 異常系: 読込障害・不正移行データ・移行書込失敗・破損永続ファイルでの暗黙初期化防止(bootError停止)と操作後の非同期書込失敗通知を検証する', async () => {
    const mountWithNativeStorage = (storage, capacitor) => {
      const doc = new FakeDocument();
      const root = doc.createElement('div');
      const modalRoot = doc.createElement('div');
      const toastRoot = doc.createElement('div');
      doc.body.appendChild(root);
      doc.body.appendChild(modalRoot);
      doc.body.appendChild(toastRoot);
      globalThis.document = doc;
      const app = new JanboApp({
        root,
        modalRoot,
        toastRoot,
        storage,
        capacitor,
      });
      app.mount();
      return { app, doc, root, modalRoot, toastRoot };
    };

    // 1. ファイル不在以外の読込障害（OS-PLUG-FILE-0013 I/O権限障害） → fallbackStorage へ逃げず暗黙初期化せず bootError 停止
    const ioErr = new Error('Permission denied while reading DATA directory');
    ioErr.code = 'OS-PLUG-FILE-0013';
    const validFallback = new MemoryStorage();
    const validSeed = new JanboStore({ storage: validFallback });
    seedFivePlayersWithSelf(validSeed);

    const ioBridge = createFakeCapacitorBridge({ readError: ioErr });
    const ioStorage = new NativeFileStorage({
      capacitor: ioBridge.capacitor,
      fallbackStorage: validFallback,
    });
    const ioInit = await ioStorage.initialize();
    assert.equal(ioInit.status, 'error');
    assert.equal(ioBridge.state.writeCalls.length, 0);
    const ioUi = mountWithNativeStorage(ioStorage, ioBridge.capacitor);
    assert.match(ioUi.root.textContent, /ローカル保存データの読込を停止しました/);
    assert.match(ioUi.root.textContent, /永続ファイルの読込に失敗した/);
    assert.equal(ioBridge.state.writeCalls.length, 0);

    // 2. 永続ファイル不在かつ fallbackStorage のデータが破損JSONまたは参照不整合 → writeFile を1度も呼ばず bootError 停止し、生データ退避コピーが可能
    const brokenFallback = new MemoryStorage();
    brokenFallback.setItem('janbo_auto_state_v1', '{"version":1,"broken":true}');
    const brokenMigBridge = createFakeCapacitorBridge();
    const brokenMigStorage = new NativeFileStorage({
      capacitor: brokenMigBridge.capacitor,
      fallbackStorage: brokenFallback,
    });
    const brokenMigInit = await brokenMigStorage.initialize();
    assert.equal(brokenMigInit.status, 'error');
    assert.equal(brokenMigBridge.state.writeCalls.length, 0, '検証失敗データは永続ファイルへ書き込まない');
    const brokenUi = mountWithNativeStorage(brokenMigStorage, brokenMigBridge.capacitor);
    assert.match(brokenUi.root.textContent, /ローカル保存データの読込を停止しました/);
    brokenUi.root.querySelector('[data-action="copy-broken-storage"]').click();
    assert.equal(
      brokenUi.modalRoot.querySelector('[data-copy-textarea]').value,
      '{"version":1,"broken":true}'
    );

    // 3. 永続ファイル不在かつ fallbackStorage は正常だが、移行時の writeFile が失敗 → 暗黙初期化せず bootError 停止
    const migWriteFailBridge = createFakeCapacitorBridge({
      writeError: new Error('ENOSPC: Disk full during migration'),
    });
    const migWriteFailStorage = new NativeFileStorage({
      capacitor: migWriteFailBridge.capacitor,
      fallbackStorage: validFallback,
    });
    const migWriteFailInit = await migWriteFailStorage.initialize();
    assert.equal(migWriteFailInit.status, 'error');
    const migFailUi = mountWithNativeStorage(migWriteFailStorage, migWriteFailBridge.capacitor);
    assert.match(migFailUi.root.textContent, /ローカル保存データの読込を停止しました/);
    assert.match(migFailUi.root.textContent, /データ引き継ぎ保存に失敗した/);

    // 4. 起動後の通常操作で非同期 writeFile が失敗した場合 → onWriteError コールバックと JanboApp のエラーバナー＋エラートースト双方へ明示通知
    const runtimeBridge = createFakeCapacitorBridge({
      initialDataFiles: {
        'janbo_auto_state_v1.json': validFallback.getItem('janbo_auto_state_v1'),
      },
    });
    const writeErrors = [];
    const runtimeStorage = new NativeFileStorage({
      capacitor: runtimeBridge.capacitor,
      onWriteError: (err) => writeErrors.push(err.message),
    });
    await runtimeStorage.initialize();
    const runtimeUi = mountWithNativeStorage(runtimeStorage, runtimeBridge.capacitor);
    await runtimeStorage.flush();
    assert.equal(writeErrors.length, 0);

    // 設定画面でプレイヤーを追加した瞬間にディスク容量不足が発生するケース
    runtimeBridge.state.writeError = new Error('ENOSPC: No space left on device');
    runtimeUi.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    const addForm = runtimeUi.root.querySelector('form[data-form="add-player"]');
    addForm.querySelector('#new-player-name').value = '伊藤';
    addForm.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    await runtimeStorage.flush();

    assert.equal(writeErrors.length, 1);
    assert.match(writeErrors[0], /ENOSPC: No space left on device/);
    const errBanner = runtimeUi.root.querySelector('.banner-error[role="alert"]');
    const errToast = runtimeUi.toastRoot.querySelector('.toast-box.is-error[role="alert"]');
    assert.ok(errBanner, 'インラインエラーバナーが表示される');
    assert.ok(errToast, 'エラートーストが表示される');
    assert.match(errBanner.textContent, /永続ファイルへの保存に失敗しました.*ENOSPC/);
    assert.match(errToast.textContent, /永続ファイルへの保存に失敗しました.*ENOSPC/);
  });

  it('BackupFileExporter・SW非登録・00400案内: WebダウンロードとネイティブCACHE一時出力＋Share共有・キャンセル正常終了・異常通知・ネイティブSW非登録・オフライン案内モーダルを検証する', async () => {
    // 1. Web / file: 環境の JSONエクスポート正常系および失敗時エラー通知
    const downloadedBlobs = [];
    const revokedUrls = [];
    class FakeBlob {
      constructor(parts, options) {
        this.parts = parts;
        this.type = options?.type ?? '';
      }
    }
    const fakeUrlApi = {
      createObjectURL(blob) {
        downloadedBlobs.push(blob);
        return 'blob:janbo-local/backup-1';
      },
      revokeObjectURL(url) {
        revokedUrls.push(url);
      },
    };

    const webExporter = new BackupFileExporter({
      capacitor: null,
      urlApi: fakeUrlApi,
      blobConstructor: FakeBlob,
      setTimeoutFn: (fn) => fn(),
    });
    const webEnv = mountTestApp(
      (store) => {
        seedFivePlayersWithSelf(store);
      },
      {
        referenceDate: '2026-06-20',
        location: { protocol: 'file:' },
        backupExporter: webExporter,
      }
    );
    webEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    webEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    webEnv.root.querySelector('[data-action="export-json"]').click();
    const webExportRes = await webEnv.app.lastExportResult();
    assert.deepEqual(webExportRes, {
      mode: 'web-download',
      status: 'completed',
      fileName: 'janbo-auto-backup-2026-06-20.json',
    });
    assert.equal(downloadedBlobs.length, 1);
    assert.equal(downloadedBlobs[0].type, 'application/json;charset=utf-8');
    assert.deepEqual(revokedUrls, ['blob:janbo-local/backup-1']);
    const restoredCheck = new JanboStore();
    restoredCheck.importJson(downloadedBlobs[0].parts.join(''), { confirmed: true });
    assert.equal(restoredCheck.players().count(), 5);
    assert.match(webEnv.toastRoot.textContent, /janbo-auto-backup-2026-06-20\.json を出力しました/);

    // Web ダウンロードAPI不在時のエラー明示通知
    const brokenWebExporter = new BackupFileExporter({
      capacitor: null,
      urlApi: {},
      blobConstructor: null,
    });
    const brokenWebEnv = mountTestApp(
      (store) => seedFivePlayersWithSelf(store),
      {
        referenceDate: '2026-06-20',
        backupExporter: brokenWebExporter,
      }
    );
    brokenWebEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    brokenWebEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    brokenWebEnv.root.querySelector('[data-action="export-json"]').click();
    const brokenWebRes = await brokenWebEnv.app.lastExportResult();
    assert.equal(brokenWebRes.status, 'failed');
    assert.match(brokenWebEnv.root.querySelector('.banner-error[role="alert"]').textContent, /JSONエクスポート失敗/);
    assert.match(brokenWebEnv.toastRoot.querySelector('.toast-box.is-error[role="alert"]').textContent, /JSONエクスポート失敗/);

    // 2. iOS ネイティブ環境: Service Worker 非登録（https: / capacitor: 双方）、CACHE 一時ファイル出力＋Share.share、Share canceled 正常終了、失敗時エラー通知
    let swRegisterCount = 0;
    const nativeBridge = createFakeCapacitorBridge({ omitWriteUri: true });
    const nativeEnv = mountTestApp(
      (store) => {
        seedFivePlayersWithSelf(store);
      },
      {
        referenceDate: '2026-06-21',
        capacitor: nativeBridge.capacitor,
        location: { protocol: 'https:' },
        navigator: {
          serviceWorker: {
            addEventListener() {},
            async register() {
              swRegisterCount += 1;
              return {};
            },
          },
        },
      }
    );

    const nativePwaRes = await nativeEnv.app.pwaRegistrationResult();
    assert.deepEqual(nativePwaRes, { status: 'skipped-native' });
    assert.equal(swRegisterCount, 0, 'ネイティブ実行時は https: スキーム上でも Service Worker を登録しない');

    nativeEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    nativeEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();

    // (a) ネイティブ共有完了（writeFile が uri 省略時は getUri で補完して Share.share 起動）
    nativeEnv.root.querySelector('[data-action="export-json"]').click();
    const shareOkRes = await nativeEnv.app.lastExportResult();
    assert.equal(shareOkRes.mode, 'native-share');
    assert.equal(shareOkRes.status, 'completed');
    assert.equal(nativeBridge.state.writeCalls.length, 1);
    assert.equal(nativeBridge.state.writeCalls[0].directory, 'CACHE');
    assert.equal(nativeBridge.state.writeCalls[0].encoding, 'utf8');
    assert.equal(nativeBridge.state.writeCalls[0].path, 'janbo-auto-backup-2026-06-21.json');
    assert.equal(nativeBridge.state.getUriCalls.length, 1);
    assert.equal(nativeBridge.state.shareCalls.length, 1);
    assert.deepEqual(nativeBridge.state.shareCalls[0].files, [
      'file:///var/mobile/Containers/Data/Application/App/CACHE/janbo-auto-backup-2026-06-21.json',
    ]);
    assert.match(nativeEnv.toastRoot.textContent, /janbo-auto-backup-2026-06-21\.json を出力しました/);
    assert.equal(nativeEnv.root.querySelector('.banner-error'), null);

    // (b) 利用者による共有シートキャンセル ("Share canceled") は正常終了としエラー表示しない
    nativeEnv.toastRoot.innerHTML = '';
    nativeBridge.state.shareError = new Error('Share canceled');
    nativeEnv.root.querySelector('[data-action="export-json"]').click();
    const shareCancelRes = await nativeEnv.app.lastExportResult();
    assert.equal(shareCancelRes.status, 'canceled');
    assert.equal(nativeEnv.root.querySelector('.banner-error'), null);
    assert.equal(nativeEnv.toastRoot.querySelector('.toast-box.is-error'), null);

    // (c) 共有シート起動障害 ("Error sharing item") は握り潰さずエラーバナー＋エラートースト表示
    nativeBridge.state.shareError = new Error('Error sharing item');
    nativeEnv.root.querySelector('[data-action="export-json"]').click();
    const shareFailRes = await nativeEnv.app.lastExportResult();
    assert.equal(shareFailRes.status, 'failed');
    assert.match(
      nativeEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /JSONエクスポート失敗: Error sharing item/
    );
    assert.match(
      nativeEnv.toastRoot.querySelector('.toast-box.is-error[role="alert"]').textContent,
      /JSONエクスポート失敗: Error sharing item/
    );

    // (d) 一時ファイル書込失敗もエラーバナー＋エラートースト表示
    nativeBridge.state.shareError = null;
    nativeBridge.state.writeError = new Error('CACHE write failed');
    nativeEnv.root.querySelector('[data-action="export-json"]').click();
    const cacheFailRes = await nativeEnv.app.lastExportResult();
    assert.equal(cacheFailRes.status, 'failed');
    assert.match(
      nativeEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /JSONエクスポート失敗: CACHE write failed/
    );

    // 3. 00400 オフラインのプライバシーポリシー・サポート案内モーダル表示と定義欠落時のエラー停止 (RULE-00400-008)
    nativeEnv.root.querySelector('[data-action="open-privacy-support"]').click();
    const policyDialog = nativeEnv.modalRoot.querySelector('[role="dialog"]');
    assert.ok(policyDialog);
    assert.equal(
      policyDialog.querySelector('#janbo-modal-title').textContent,
      'プライバシーポリシー・サポート案内'
    );
    assert.match(policyDialog.textContent, /外部サーバーへ送信/);
    assert.match(policyDialog.textContent, /アプリ専用永続ファイル領域/);
    const supportLink = policyDialog.querySelector('a[data-support-url]');
    assert.ok(supportLink);
    assert.equal(supportLink.getAttribute('href'), 'https://github.com/ShogoKatoGh/janbo-auto/issues');
    assert.equal(supportLink.getAttribute('target'), '_blank');
    assert.equal(supportLink.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(supportLink.textContent, 'https://github.com/ShogoKatoGh/janbo-auto/issues');
    assert.equal(policyDialog.querySelectorAll('.btn-primary').length, 0);
    policyDialog.querySelector('[data-action="close-modal"]').click();
    assert.equal(nativeEnv.modalRoot.querySelector('[role="dialog"]'), null);

    // 案内定義が欠落している場合は空モーダルへ代替せずエラー通知する
    const missingGuideEnv = mountTestApp(
      (store) => seedFivePlayersWithSelf(store),
      { privacySupportGuide: null }
    );
    missingGuideEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    missingGuideEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    missingGuideEnv.root.querySelector('[data-action="open-privacy-support"]').click();
    assert.equal(missingGuideEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(
      missingGuideEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /プライバシーポリシー・サポート案内の定義が欠落/
    );
  });

  it('PNGバイナリ仕様・セーフエリアCSS・公開資産(www/・privacy.html)・Info.plist・codemagic.yaml・単一HTMLネイティブ起動互換を検証する', async () => {
    // 1. 生成済み iOS アイコン (1024x1024) と Splash 3枚 (2732x2732) の PNG バイナリ仕様（署名・CRC・colorType === 2 非透過・実描画内容）検証
    const generator = new IosAssetGenerator(rootDir);
    const appIconPath = resolve(
      rootDir,
      'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'
    );
    const splashFiles = [
      'splash-2732x2732.png',
      'splash-2732x2732-1.png',
      'splash-2732x2732-2.png',
    ].map((f) => resolve(rootDir, 'ios/App/App/Assets.xcassets/Splash.imageset', f));

    assert.equal(existsSync(appIconPath), true);
    const iconBuf = readFileSync(appIconPath);
    assert.deepEqual(
      [...iconBuf.subarray(0, 8)],
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    );
    const iconMeta = generator.inspectPng(iconBuf);
    assert.equal(iconMeta.width, 1024);
    assert.equal(iconMeta.height, 1024);
    assert.equal(iconMeta.bitDepth, 8);
    assert.equal(iconMeta.colorType, 2, '透過なしの24-bit RGB (colorType === 2) であること');
    assert.equal(iconMeta.hasAlpha, false);
    assert.equal(iconMeta.chunkTypes.includes('tRNS'), false);

    // アイコン内の実ピクセル（四隅の深緑背景 #00391e、電卓本体のクリーム白、赤ボタン＝・中牌の赤）が描画されていることを展開スキャンラインから検証する
    const idatOffset = iconBuf.indexOf(Buffer.from('IDAT', 'ascii'));
    const idatLen = iconBuf.readUInt32BE(idatOffset - 4);
    const rawIconScanlines = inflateSync(iconBuf.subarray(idatOffset + 4, idatOffset + 4 + idatLen));
    const iconStride = 1 + 1024 * 3;
    const pixelAt = (x, y) => {
      const base = y * iconStride + 1 + x * 3;
      return [rawIconScanlines[base], rawIconScanlines[base + 1], rawIconScanlines[base + 2]];
    };
    assert.deepEqual(pixelAt(10, 10), [0x00, 0x39, 0x1e], '左上が非透過深緑 #00391e で塗られている');
    assert.deepEqual(pixelAt(1013, 10), [0x00, 0x39, 0x1e], '右上が非透過深緑 #00391e で塗られている');
    assert.deepEqual(pixelAt(10, 1013), [0x00, 0x39, 0x1e], '左下が非透過深緑 #00391e で塗られている');
    assert.deepEqual(pixelAt(1013, 1013), [0x00, 0x39, 0x1e], '右下が非透過深緑 #00391e で塗られている');
    const calcBody = pixelAt(400, 180);
    assert.ok(calcBody[0] > 240 && calcBody[1] > 235 && calcBody[2] > 220, '電卓本体のクリーム白');
    const eqRed = pixelAt(760, 720);
    assert.ok(eqRed[0] > 160 && eqRed[1] < 50 && eqRed[2] < 50, 'イコールボタンの赤');
    const chunRed = pixelAt(280, 680);
    assert.ok(chunRed[0] > 160 && chunRed[1] < 50 && chunRed[2] < 50, '中牌の赤文字');

    for (const spPath of splashFiles) {
      assert.equal(existsSync(spPath), true);
      const spMeta = generator.inspectPng(readFileSync(spPath));
      assert.equal(spMeta.width, 2732);
      assert.equal(spMeta.height, 2732);
      assert.equal(spMeta.bitDepth, 8);
      assert.equal(spMeta.colorType, 2);
      assert.equal(spMeta.hasAlpha, false);
    }

    // inspectPng が透過RGBA (colorType=6) や不正署名を確実に拒否することを検証する
    assert.throws(() => generator.inspectPng(Buffer.alloc(40, 0)), /PNGファイル署名が不正/);
    const fakeRgbaIhdr = Buffer.alloc(13);
    fakeRgbaIhdr.writeUInt32BE(16, 0);
    fakeRgbaIhdr.writeUInt32BE(16, 4);
    fakeRgbaIhdr[8] = 8;
    fakeRgbaIhdr[9] = 6; // RGBA (透過あり)
    const rgbaPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      generator.createPngChunk('IHDR', fakeRgbaIhdr),
      generator.createPngChunk('IEND', Buffer.alloc(0)),
    ]);
    assert.throws(() => generator.inspectPng(rgbaPng), /colorType=2/);

    // 2. viewport-fit=cover、www/ 4資産出力、privacy.html、styles.css セーフエリア、Info.plist、.gitignore、codemagic.yaml 検証
    const rootIndexHtml = readFileSync(resolve(rootDir, 'index.html'), 'utf8');
    assert.match(
      rootIndexHtml,
      /<meta\s+name="viewport"\s+content="width=device-width,\s*initial-scale=1\.0,\s*viewport-fit=cover"\s*\/>/
    );
    for (const wwwAsset of ['index.html', 'manifest.webmanifest', 'icon.png', 'privacy.html']) {
      assert.equal(
        existsSync(resolve(rootDir, 'www', wwwAsset)),
        true,
        `www/${wwwAsset} が出力されていること`
      );
      assert.equal(
        existsSync(resolve(rootDir, 'ios/App/App/public', wwwAsset)),
        true,
        `npx cap sync ios により ios/App/App/public/${wwwAsset} が同期されていること`
      );
    }
    assert.equal(existsSync(resolve(rootDir, 'www/sw.js')), false, 'ネイティブ用 www/ に sw.js を含めない');

    const privacyHtml = readFileSync(resolve(rootDir, 'privacy.html'), 'utf8');
    assert.equal(/<script/i.test(privacyHtml), false, 'privacy.html にスクリプト依存がない');
    assert.equal(/<link[^>]+href="https?:/i.test(privacyHtml), false, '外部CSS/フォント参照がない');
    assert.match(privacyHtml, /prefers-color-scheme:\s*dark/);
    assert.match(privacyHtml, /env\(safe-area-inset-top/);
    assert.match(privacyHtml, /https:\/\/github\.com\/ShogoKatoGh\/janbo-auto\/issues/);
    assert.match(privacyHtml, /rel="noopener noreferrer"/);

    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    const checkAllFourSafeAreas = (blockText, label) => {
      for (const side of ['top', 'right', 'bottom', 'left']) {
        assert.match(
          blockText,
          new RegExp(`env\\(safe-area-inset-${side}`),
          `${label} に safe-area-inset-${side} が適用されていること`
        );
      }
    };
    checkAllFourSafeAreas(cssSource.match(/\.app-shell\s*\{([^}]*)\}/)?.[1] ?? '', '.app-shell');
    checkAllFourSafeAreas(
      cssSource.match(/\.modal-backdrop\s*\{([^}]*)\}/)?.[1] ?? '',
      '.modal-backdrop'
    );
    checkAllFourSafeAreas(cssSource.match(/\.toast-root\s*\{([^}]*)\}/)?.[1] ?? '', '.toast-root');
    checkAllFourSafeAreas(
      cssSource.match(/\.scroll-top-btn\s*\{([^}]*)\}/)?.[1] ?? '',
      '.scroll-top-btn'
    );
    checkAllFourSafeAreas(
      cssSource.match(/\.session-fab-btn\s*\{([^}]*)\}/)?.[1] ?? '',
      '.session-fab-btn'
    );
    const keypadBackdropAndDock =
      (cssSource.match(/\.modal-backdrop-keypad\s*\{([^}]*)\}/)?.[1] ?? '') +
      (cssSource.match(/\.numeric-keypad-dock\s*\{([^}]*)\}/)?.[1] ?? '');
    checkAllFourSafeAreas(keypadBackdropAndDock, 'キーパッドモーダル領域');

    const gitignoreText = readFileSync(resolve(rootDir, '.gitignore'), 'utf8');
    assert.match(gitignoreText, /^www\/$/m);
    assert.match(gitignoreText, /^\*\.p8$/m);
    assert.match(gitignoreText, /^\*\.p12$/m);
    assert.match(gitignoreText, /^\*\.mobileprovision$/m);

    const capConfig = JSON.parse(readFileSync(resolve(rootDir, 'capacitor.config.json'), 'utf8'));
    assert.equal(capConfig.appId, 'io.github.shogokatogh.tenbako');
    assert.equal(capConfig.appName, '雀卓');
    assert.equal(capConfig.webDir, 'www');

    const infoPlist = readFileSync(resolve(rootDir, 'ios/App/App/Info.plist'), 'utf8');
    assert.match(infoPlist, /<key>CFBundleDisplayName<\/key>\s*<string>雀卓<\/string>/);
    assert.match(infoPlist, /<key>CFBundleDevelopmentRegion<\/key>\s*<string>ja<\/string>/);
    assert.match(infoPlist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);

    const pbxproj = readFileSync(
      resolve(rootDir, 'ios/App/App.xcodeproj/project.pbxproj'),
      'utf8'
    );
    assert.match(pbxproj, /PRODUCT_BUNDLE_IDENTIFIER = io\.github\.shogokatogh\.tenbako;/);
    assert.equal(pbxproj.includes('io.github.shogokatogh.janboauto'), false);

    const codemagicYaml = readFileSync(resolve(rootDir, 'codemagic.yaml'), 'utf8');
    assert.match(codemagicYaml, /ios\/App\/App\.xcodeproj/);
    assert.equal(codemagicYaml.includes('.xcworkspace'), false, 'SPM構成のためCocoaPods xcworkspaceを使わない');
    assert.match(codemagicYaml, /ios_signing:/);
    assert.match(codemagicYaml, /bundle_identifier:\s*io\.github\.shogokatogh\.tenbako/);
    assert.match(codemagicYaml, /BUNDLE_ID:\s*"io\.github\.shogokatogh\.tenbako"/);
    const iosSyncIdx = codemagicYaml.indexOf('npm run ios:sync');
    const npmTestIdx = codemagicYaml.indexOf('npm test');
    assert.ok(iosSyncIdx > 0 && npmTestIdx > iosSyncIdx, 'クリーンCI環境でwww/同期後にnpm testを実行すること');
    assert.match(codemagicYaml, /BUILD_NUMBER/);
    assert.match(codemagicYaml, /CURRENT_PROJECT_VERSION/);
    assert.match(codemagicYaml, /submit_to_testflight:\s*true/);

    // 3. 単一HTMLバンドル (index.html) のネイティブ非同期起動連携検証
    const scriptMatch = rootIndexHtml.match(
      /<script id="janbo-app-bundle">\r?\n([\s\S]*?)\r?\n  <\/script>/
    );
    assert.ok(scriptMatch);

    const bundleDoc = new FakeDocument();
    const appEl = bundleDoc.createElement('div');
    appEl.id = 'app';
    const modalEl = bundleDoc.createElement('div');
    modalEl.id = 'modal-root';
    const toastEl = bundleDoc.createElement('div');
    toastEl.id = 'toast-root';
    bundleDoc.body.appendChild(appEl);
    bundleDoc.body.appendChild(modalEl);
    bundleDoc.body.appendChild(toastEl);
    bundleDoc.readyState = 'complete';
    bundleDoc.getElementById = (id) => bundleDoc.body.querySelector(`#${id}`);

    const webFallback = new MemoryStorage();
    const preSeed = new JanboStore({ storage: webFallback });
    seedFivePlayersWithSelf(preSeed);

    const bundleCap = createFakeCapacitorBridge();
    let bundleSwCalls = 0;
    const win = {
      Capacitor: bundleCap.capacitor,
      localStorage: webFallback,
      location: { protocol: 'capacitor:' },
      navigator: {
        serviceWorker: {
          addEventListener() {},
          async register() {
            bundleSwCalls += 1;
            return {};
          },
        },
      },
      scrollY: 0,
      scrollTo() {},
      setTimeout: () => 1,
      clearTimeout() {},
    };
    const context = vm.createContext({
      window: win,
      document: bundleDoc,
      localStorage: webFallback,
      Capacitor: bundleCap.capacitor,
      CSS: {
        escape(value) {
          return String(value).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
        },
      },
      navigator: win.navigator,
      FormData: globalThis.FormData,
    });

    vm.runInContext(scriptMatch[1], context);
    // NativeFileStorage.initialize() の非同期マイクロタスク完了を待機する
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(bundleSwCalls, 0);
    assert.equal(bundleCap.filesByDir.DATA.has('janbo_auto_state_v1.json'), true);
    assert.equal(appEl.querySelector('h1').textContent, '雀卓');
    appEl.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    assert.equal(appEl.querySelector('[data-ledger-player-count]').textContent, '全5人');
    appEl.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    appEl.querySelector('[data-action="open-privacy-support"]').click();
    assert.match(
      modalEl.querySelector('#janbo-modal-title').textContent,
      /プライバシーポリシー・サポート案内/
    );
  });
});

describe('UI検証: 設定・台帳管理画面 (00400) の3タブ構成・一覧ボタン2列統一・モーダル内削除 (RULE-00400-001 / RULE-00400-004 / RULE-00400-009 / SCN-MJA-007)', () => {
  it('通常遷移時のプレイヤー初期タブ・3タブ排他表示・未定義タブエラー停止・一覧2列統一および編集モーダル内削除（キャンセル維持・承認実行・参照中非表示）を検証する', () => {
    const { app, root, modalRoot, toastRoot } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.addRule({
        id: 'rule-custom-used',
        name: '使用中カスタム',
        startPoints: 25000,
        returnPoints: 30000,
        uma: [30, 10, -10, -30],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'split',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 0,
        yakitoriMode: 'top',
      });
      store.addRule({
        id: 'rule-custom-unused',
        name: '未使用カスタム',
        startPoints: 25000,
        returnPoints: 30000,
        uma: [20, 10, -10, -20],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'split',
        tobiEnabled: false,
        tobiBonus: 0,
        hakoshita: true,
        yakitoriEnabled: false,
        yakitoriPenalty: 0,
        yakitoriMode: 'top',
      });
      // p1〜p4 と rule-custom-used を参照する対局を作成（p5 と rule-custom-unused は未参照）
      store.createSession({
        id: 's-ref',
        date: '2026-06-15',
        ruleId: 'rule-custom-used',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });

    // 1. 通常遷移で 00400 を開くと 4タブが描画され「プレイヤー」タブが初期選択、他タブのセクションは非表示
    root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    const tabListEl = root.querySelector('[role="tablist"]');
    assert.ok(tabListEl);
    assert.equal(tabListEl.tagName, 'DIV');
    const tabBtns = root.querySelectorAll('[data-action="switch-ledger-tab"]');
    assert.equal(tabBtns.length, 4);
    assert.deepEqual(
      tabBtns.map((b) => b.textContent.trim()),
      ['プレイヤー', '計算ルール', 'データ・案内', 'アカウント']
    );
    assert.equal(tabBtns[0].getAttribute('role'), 'tab');
    assert.equal(tabBtns[0].getAttribute('id'), 'ledger-tab-players');
    assert.equal(tabBtns[0].getAttribute('aria-controls'), 'ledger-panel-players');
    assert.equal(tabBtns[0].getAttribute('aria-selected'), 'true');
    assert.equal(tabBtns[1].getAttribute('aria-selected'), 'false');
    assert.equal(tabBtns[2].getAttribute('aria-selected'), 'false');
    assert.equal(tabBtns[3].getAttribute('aria-selected'), 'false');
    assert.equal(tabBtns[3].getAttribute('id'), 'ledger-tab-account');
    assert.equal(tabBtns[3].getAttribute('aria-controls'), 'ledger-panel-account');
    const playersPanel = root.querySelector('[role="tabpanel"][data-ledger-panel="players"]');
    assert.ok(playersPanel);
    assert.equal(playersPanel.getAttribute('id'), 'ledger-panel-players');
    assert.equal(playersPanel.getAttribute('aria-labelledby'), 'ledger-tab-players');
    assert.equal(root.querySelector('[data-ledger-panel="rules"]'), null);
    assert.equal(root.querySelector('[data-ledger-panel="data"]'), null);
    assert.equal(root.querySelector('[data-ledger-panel="account"]'), null);
    assert.equal(root.querySelector('[data-action="open-new-rule"]'), null);
    assert.equal(root.querySelector('[data-action="export-json"]'), null);

    // 2. プレイヤー台帳の全行が「自分」「編集」の2列統一（一覧行に削除ボタンなし）
    const playerRows = root.querySelectorAll('[data-ledger-player-row]');
    assert.equal(playerRows.length, 5);
    for (const row of playerRows) {
      const actionBtns = row.querySelectorAll('.flat-row-actions button');
      assert.equal(actionBtns.length, 2);
      assert.deepEqual(
        actionBtns.map((b) => b.textContent.trim()),
        ['自分', '編集']
      );
    }
    assert.equal(root.querySelector('[data-action="confirm-delete-player"]'), null);

    // 3. 対局参照中プレイヤー（p1）の編集モーダルには削除ボタンがなく、改名保存後に追加ボタンの非活性・aria-busyが解除される
    root.querySelector('[data-action="open-edit-player"][data-player-id="p1"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, 'プレイヤー編集');
    assert.equal(modalRoot.querySelector('[data-action="confirm-delete-player"]'), null);
    modalRoot.querySelector('#edit-player-name-input').value = '田中改';
    modalRoot.querySelector('form[data-modal-form="edit-player"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(root.querySelector('[data-ledger-player-row="p1"]').textContent, /田中改/);
    const addSubmitAfterEdit = root.querySelector('form[data-form="add-player"] button[type="submit"]');
    assert.equal(addSubmitAfterEdit.disabled, false);
    assert.equal(addSubmitAfterEdit.getAttribute('aria-busy'), null);

    // プレイヤー新規追加（正常・異常双方）の後も追加ボタンが操作可能（disabled=false・aria-busyなし）へ復帰する
    root.querySelector('#new-player-name').value = '新規テスト';
    root.querySelector('form[data-form="add-player"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const addSubmitAfterAdd = root.querySelector('form[data-form="add-player"] button[type="submit"]');
    assert.equal(addSubmitAfterAdd.disabled, false);
    assert.equal(addSubmitAfterAdd.getAttribute('aria-busy'), null);
    // 重複追加エラー後も追加ボタンが操作可能に復帰する
    root.querySelector('#new-player-name').value = '新規テスト';
    root.querySelector('form[data-form="add-player"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const addSubmitAfterAddErr = root.querySelector('form[data-form="add-player"] button[type="submit"]');
    assert.equal(addSubmitAfterAddErr.disabled, false);
    assert.equal(addSubmitAfterAddErr.getAttribute('aria-busy'), null);
    // テスト用追加メンバーを削除して元の5人に戻す
    const addedTestRow = root.querySelectorAll('[data-ledger-player-row]').find((row) => row.textContent.includes('新規テスト'));
    const addedTestPid = addedTestRow.dataset.ledgerPlayerRow;
    root.querySelector(`[data-action="open-edit-player"][data-player-id="${addedTestPid}"]`).click();
    modalRoot.querySelector(`[data-action="confirm-delete-player"][data-player-id="${addedTestPid}"]`).click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    root.querySelector('[data-action="clear-error"]')?.click();

    // 4. 対局未参照プレイヤー（p5）の編集モーダルには削除ボタンがあり、確認キャンセル時は保持・確認承認時は削除される
    root.querySelector('[data-action="open-edit-player"][data-player-id="p5"]').click();
    const deletePlayerBtn = modalRoot.querySelector('[data-action="confirm-delete-player"][data-player-id="p5"]');
    assert.ok(deletePlayerBtn);
    deletePlayerBtn.click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, 'プレイヤーを削除');
    // キャンセル時は削除されず残存する
    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.ok(root.querySelector('[data-ledger-player-row="p5"]'));

    // 再度編集モーダルから削除を承認すると削除される
    root.querySelector('[data-action="open-edit-player"][data-player-id="p5"]').click();
    modalRoot.querySelector('[data-action="confirm-delete-player"][data-player-id="p5"]').click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(root.querySelector('[data-ledger-player-row="p5"]'), null);
    assert.equal(root.querySelector('[data-ledger-player-count]').textContent, '全4人');

    // 5. 「計算ルール」タブへ切り替えるとルール台帳のみ表示され、全行2列統一（プリセット含む全ルール編集/複製、一覧行に削除ボタンなし）かつ新規追加順で先頭配置されている
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    assert.equal(root.querySelector('[data-ledger-panel="players"]'), null);
    const rulesPanel = root.querySelector('[role="tabpanel"][data-ledger-panel="rules"]');
    assert.ok(rulesPanel);
    assert.equal(rulesPanel.getAttribute('id'), 'ledger-panel-rules');
    assert.equal(rulesPanel.getAttribute('aria-labelledby'), 'ledger-tab-rules');
    assert.equal(root.querySelector('[data-ledger-panel="data"]'), null);

    const ruleRows = root.querySelectorAll('[data-ledger-rule-row]');
    assert.equal(ruleRows.length, 7);
    assert.deepEqual(
      ruleRows.slice(0, 3).map((row) => row.dataset.ledgerRuleRow),
      ['rule-custom-unused', 'rule-custom-used', 'rule-one-three']
    );
    for (const row of ruleRows) {
      const actionBtns = row.querySelectorAll('.flat-row-actions button');
      assert.equal(actionBtns.length, 2);
      const labels = actionBtns.map((b) => b.textContent.trim());
      assert.deepEqual(labels, ['編集', '複製']);
    }
    assert.equal(root.querySelector('[data-action="open-view-rule"]'), null);
    assert.equal(root.querySelector('[data-action="confirm-delete-rule"]'), null);

    // プリセットルール（rule-one-three）も編集モーダルで編集保存でき、未参照かつ最後1件でないため削除ボタンも表示される
    root.querySelector('[data-action="open-edit-rule"][data-rule-id="rule-one-three"]').click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '計算ルール編集');
    assert.equal(modalRoot.querySelector('#rule-name-input').disabled, false);
    assert.ok(modalRoot.querySelector('[data-action="confirm-delete-rule"][data-rule-id="rule-one-three"]'));
    modalRoot.querySelector('#rule-name-input').value = '定番ワンスリー編集済';
    modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(root.querySelector('[data-ledger-rule-row="rule-one-three"]').textContent, /定番ワンスリー編集済/);

    // カスタムルール新規作成・複製とも保存後に一覧の先頭（1件目）へ配置されること
    root.querySelector('[data-action="open-new-rule"]').click();
    modalRoot.querySelector('#rule-name-input').value = '新規一番上ルール';
    modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const afterCreateRows = root.querySelectorAll('[data-ledger-rule-row]');
    assert.match(afterCreateRows[0].textContent, /新規一番上ルール/);

    root.querySelector('[data-action="open-duplicate-rule"][data-rule-id="rule-one-two"]').click();
    modalRoot.querySelector('#rule-name-input').value = '複製一番上ルール';
    modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const afterDupRows = root.querySelectorAll('[data-ledger-rule-row]');
    assert.match(afterDupRows[0].textContent, /複製一番上ルール/);

    // 作成した2件を削除して件数を元に戻す
    const dupCreatedId = afterDupRows[0].dataset.ledgerRuleRow;
    const newCreatedId = afterCreateRows[0].dataset.ledgerRuleRow;
    root.querySelector(`[data-action="open-edit-rule"][data-rule-id="${dupCreatedId}"]`).click();
    modalRoot.querySelector(`[data-action="confirm-delete-rule"][data-rule-id="${dupCreatedId}"]`).click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    root.querySelector(`[data-action="open-edit-rule"][data-rule-id="${newCreatedId}"]`).click();
    modalRoot.querySelector(`[data-action="confirm-delete-rule"][data-rule-id="${newCreatedId}"]`).click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();

    // 対局参照中ルールの編集モーダルには削除ボタンがない
    root.querySelector('[data-action="open-edit-rule"][data-rule-id="rule-custom-used"]').click();
    assert.equal(modalRoot.querySelector('[data-action="confirm-delete-rule"]'), null);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 対局未参照ルールの編集モーダルには削除ボタンがあり、確認キャンセル時は保持・承認時は削除される
    root.querySelector('[data-action="open-edit-rule"][data-rule-id="rule-custom-unused"]').click();
    const deleteRuleBtn = modalRoot.querySelector('[data-action="confirm-delete-rule"][data-rule-id="rule-custom-unused"]');
    assert.ok(deleteRuleBtn);
    deleteRuleBtn.click();
    assert.equal(modalRoot.querySelector('#janbo-modal-title').textContent, '計算ルールを削除');
    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.ok(root.querySelector('[data-ledger-rule-row="rule-custom-unused"]'));

    root.querySelector('[data-action="open-edit-rule"][data-rule-id="rule-custom-unused"]').click();
    modalRoot.querySelector('[data-action="confirm-delete-rule"][data-rule-id="rule-custom-unused"]').click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(root.querySelector('[data-ledger-rule-row="rule-custom-unused"]'), null);
    assert.equal(root.querySelectorAll('[data-ledger-rule-row]').length, 6);

    // プリセットルール（rule-one-two）も未参照なら編集モーダルから削除でき、台帳最後の1件になると削除ボタンが非表示になる
    const lastRuleEnv = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.removeRule('rule-one-two');
      store.removeRule('rule-gotto');
      store.removeRule('rule-mleague');
      store.removeRule('rule-yakitori-set');
    });
    lastRuleEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    lastRuleEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    assert.equal(lastRuleEnv.root.querySelectorAll('[data-ledger-rule-row]').length, 1);
    lastRuleEnv.root.querySelector('[data-action="open-edit-rule"][data-rule-id="rule-one-three"]').click();
    assert.equal(lastRuleEnv.modalRoot.querySelector('[data-action="confirm-delete-rule"]'), null);
    lastRuleEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 6. 「データ・案内」および「アカウント」タブへ切り替えると各タブのパネルのみ表示される
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    assert.equal(root.querySelector('[data-ledger-panel="players"]'), null);
    assert.equal(root.querySelector('[data-ledger-panel="rules"]'), null);
    assert.equal(root.querySelector('[data-ledger-panel="account"]'), null);
    const dataPanel = root.querySelector('[role="tabpanel"][data-ledger-panel="data"]');
    assert.ok(dataPanel);
    assert.equal(dataPanel.getAttribute('id'), 'ledger-panel-data');
    assert.equal(dataPanel.getAttribute('aria-labelledby'), 'ledger-tab-data');
    assert.ok(root.querySelector('[data-action="export-json"]'));
    assert.ok(root.querySelector('[data-action="open-privacy-support"]'));

    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    assert.equal(root.querySelector('[data-ledger-panel="players"]'), null);
    assert.equal(root.querySelector('[data-ledger-panel="rules"]'), null);
    assert.equal(root.querySelector('[data-ledger-panel="data"]'), null);
    const accountPanel = root.querySelector('[role="tabpanel"][data-ledger-panel="account"]');
    assert.ok(accountPanel);
    assert.equal(accountPanel.getAttribute('id'), 'ledger-panel-account');
    assert.equal(accountPanel.getAttribute('aria-labelledby'), 'ledger-tab-account');

    // 7. 未定義・null・undefined の設定タブ区分明示指定時は既定タブへ補完せず例外停止する (RULE-00400-009)
    assert.throws(() => app.setActiveLedgerTab('unknown-tab'), /未定義の設定タブ/);
    assert.throws(() => app.setActiveScreen('00400', { ledgerTab: 'invalid' }), /未定義の設定タブ/);
    assert.throws(() => app.setActiveScreen('00400', { ledgerTab: null }), /未定義の設定タブ/);
    assert.throws(() => app.setActiveScreen('00400', { ledgerTab: undefined }), /未定義の設定タブ/);
    assert.equal(toastRoot.querySelector('.toast-box.is-error'), null);

    // 8. CSS 定量基準確認（4列タブ・選択中aria-selected・2列均等幅・削除左寄せ）
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /\.nav-tabs\.nav-tabs-4\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(cssSource, /\.tab-btn\[aria-selected="true"\]/);
    assert.match(cssSource, /\.btn\.flat-row-btn\s*\{[^}]*min-width:\s*52px/);
    assert.match(cssSource, /\.modal-footer-danger\s*\{[^}]*margin-right:\s*auto/);
  });
});

describe('UI検証: 対局設定の入力方式切替（素点入力 / ポイント入力）・計算ルール非表示・0.1ptキーパッド入力・通算成績絞り込み (RULE-00100-001/002/004/005/008/013/016 / SCN-MJA-015)', () => {
  it('新規対局・対局設定モーダルでの入力方式切替、ポイント入力時の計算ルール非表示、0半荘切替時の初期ルール補完、および半荘登録後の非活性＋理由1行表示を検証する', () => {
    const { root, modalRoot, pressPhysicalKey } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 's-raw-base',
        date: '2026-06-10',
        inputMode: 'raw',
        ruleId: 'rule-mleague',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    }, { referenceDate: '2026-06-20' });

    // 1. 新規対局モーダルで「ポイント入力」を選ぶと計算ルール欄が非表示になる
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.ok(modalRoot.querySelector('#session-rule-input'));
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-mleague');
    assert.equal(modalRoot.querySelector('[data-input-mode-lock-note]'), null);

    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(modalRoot.querySelector('#session-rule-input'), null);
    assert.equal(modalRoot.querySelector('[data-session-rule-field]'), null);

    // 5人目をメンバー選択サブモーダルから追加してポイント入力セッションを作成
    modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    modalRoot.querySelector('[data-action="toggle-modal-player"][data-player-id="p5"]').click();
    modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('.session-header-sub').textContent, '0半荘 / ポイント入力');

    // 2. 0半荘のポイント入力対局で対局設定を開くと入力方式ボタンは活性で理由注記なし、素点入力切替で最新素点対局のルールが初期選択される
    root.querySelector('[data-action="open-edit-session"]').click();
    const rawModeBtn0 = modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]');
    const ptModeBtn0 = modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]');
    assert.equal(rawModeBtn0.disabled, false);
    assert.equal(ptModeBtn0.disabled, false);
    assert.equal(modalRoot.querySelector('[data-input-mode-lock-note]'), null);
    assert.equal(modalRoot.querySelector('#session-rule-input'), null);

    rawModeBtn0.click();
    assert.ok(modalRoot.querySelector('#session-rule-input'));
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-mleague');
    // ユーザーが一時変更したルールは point -> raw へ戻しても維持される
    modalRoot.querySelector('#session-rule-input').value = 'rule-gotto';
    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').click();
    assert.equal(modalRoot.querySelector('#session-rule-input'), null);
    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]').click();
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-gotto');
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 3. ポイント入力の半荘追加ポップアップ: 小数点キー付きキーパッド・pt表記・0.1pt自動計算・補助欄非表示（参加4人切替は5人対局のため表示）
    root.querySelector('[data-action="open-new-game-modal"]').click();
    const dialog = modalRoot.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.ok(dialog.querySelector('.numeric-keypad-grid-decimal'));
    assert.ok(dialog.querySelector('[data-keypad-key="."]'));
    assert.equal(dialog.querySelectorAll('.btn-primary').length, 1);
    assert.equal(dialog.querySelector('.btn-primary').dataset.keypadKey, 'submit');
    assert.ok(dialog.querySelector('[data-participant-section]'));
    assert.equal(dialog.querySelector('[data-tobi-section]'), null);
    assert.equal(dialog.querySelector('[data-tie-section]'), null);
    assert.equal(dialog.querySelector('[data-yakitori-section]'), null);

    const scoreInputs = dialog.querySelectorAll('[data-inline-score]');
    assert.equal(scoreInputs.length, 4);
    for (const inp of scoreInputs) {
      assert.equal(inp.getAttribute('inputmode'), 'none');
      assert.equal(inp.dataset.numericMode, 'signed-decimal-1');
    }
    const suffixes = dialog.querySelectorAll('.hundreds-suffix');
    assert.deepEqual(
      suffixes.map((el) => el.textContent.trim()),
      ['pt', 'pt', 'pt', 'pt']
    );

    const pressKey = (k) => dialog.querySelector(`[data-keypad-key="${k}"]`).click();
    const inputOf = (pid) => dialog.querySelector(`[data-inline-score="${pid}"]`);

    // 1人目: 42.3（小数第2位 '9' は無視される）
    pressKey('4');
    pressKey('2');
    pressKey('.');
    pressKey('3');
    pressKey('9');
    assert.equal(inputOf('p1').value, '42.3');

    // 2人目: 選択直後の '.' 押下で '0.' → '5' → '0.5'
    pressKey('next');
    pressKey('.');
    assert.equal(inputOf('p2').value, '0.');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '数値を入力してください');
    pressKey('5');
    assert.equal(inputOf('p2').value, '0.5');

    // 3人目: -12.8 → 4人目が自動で -30 へ計算される
    pressKey('next');
    pressKey('sign');
    pressKey('1');
    pressKey('2');
    pressKey('.');
    pressKey('8');
    assert.equal(inputOf('p3').value, '-12.8');
    assert.equal(inputOf('p4').value, '-30');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '');

    // 4人目を手動上書きして合計不一致にすると確定拒否され差分表示される
    pressKey('next');
    pressKey('2');
    pressKey('5');
    pressKey('sign');
    assert.equal(inputOf('p4').value, '-25');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '合計差 +5pt');
    pressKey('submit');
    assert.ok(modalRoot.querySelector('[role="dialog"]'));
    assert.equal(root.querySelectorAll('.game-row').length, 0);

    // 1人目へ移動すると残りポイント +37.3 が自動補完されて確定成功
    pressKey('next');
    assert.equal(inputOf('p1').value, '37.3');
    assert.equal(dialog.querySelector('[data-inline-diff]').textContent, '');
    pressKey('submit');
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelectorAll('.game-row').length, 1);
    assert.equal(root.querySelector('.session-header-sub').textContent, '1半荘 / ポイント入力');

    // スコア帳セルはポイント1項目のみで素点行（.score-cell-raw）を表示しない
    assert.equal(root.querySelectorAll('.score-cell-pt').length, 4);
    assert.equal(root.querySelectorAll('.score-cell-raw').length, 0);
    assert.equal(root.querySelectorAll('.score-cell-absent').length, 1);

    // 4. 半荘編集ポップアップで既存ポイントが復元され、物理キーボード併用で編集・確定できる
    root.querySelector('.game-row-trigger').click();
    const editDialog = modalRoot.querySelector('[role="dialog"]');
    assert.equal(editDialog.querySelector('[data-inline-score="p1"]').value, '37.3');
    const editP1 = editDialog.querySelector('[data-inline-score="p1"]');
    pressPhysicalKey(editP1, '2');
    pressPhysicalKey(editP1, '0');
    pressPhysicalKey(editP1, '.');
    pressPhysicalKey(editP1, '5');
    const blockedDec = pressPhysicalKey(editP1, '9');
    assert.equal(blockedDec.defaultPrevented, true);
    assert.equal(editP1.value, '20.5');
    editDialog.querySelector('[data-keypad-key="prev"]').click();
    assert.equal(editDialog.querySelector('[data-inline-score="p4"]').value, '-8.2');
    pressPhysicalKey(editDialog.querySelector('[data-inline-score="p4"]'), 'Enter');
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('[data-score-footer-points="p1"]').textContent, '+20.5');

    // 5. 半荘が1件以上登録された対局の対局設定モーダルでは入力方式が非活性になり理由が1行表示される
    root.querySelector('[data-action="open-edit-session"]').click();
    const rawModeBtnLocked = modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]');
    const ptModeBtnLocked = modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]');
    assert.equal(rawModeBtnLocked.disabled, true);
    assert.equal(ptModeBtnLocked.disabled, true);
    assert.equal(
      modalRoot.querySelector('[data-input-mode-lock-note]').textContent.trim(),
      '半荘が登録されているため対局形式・入力方式は変更できません'
    );
    assert.equal(modalRoot.querySelector('#session-rule-input'), null);
    // 非活性ボタンをクリックしても入力方式は変わらない
    rawModeBtnLocked.click();
    assert.equal(modalRoot.querySelector('#session-rule-input'), null);
    modalRoot.querySelector('#session-memo-input').value = 'ポイント対局メモ';
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);

    // 6. 精算画面 (00200) および通算成績画面 (00600) の「ポイント入力」絞り込みを検証
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.ok(root.querySelector('[data-final-settlement-card]'));
    assert.equal(root.querySelector('.session-header-sub').textContent, '1半荘 / ポイント入力');

    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    // 直近対局がポイント入力なので次の新規対局モーダルはポイント入力が初期選択される
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(modalRoot.querySelector('#session-rule-input'), null);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    root.querySelector('[data-action="open-stats-filter"]').click();
    const ruleSelect = modalRoot.querySelector('#stats-filter-rule');
    assert.ok(ruleSelect.querySelector('option[value="__point__"]'));
    ruleSelect.value = '__point__';
    ruleSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(root.querySelector('[data-stats-filter-summary]').textContent, '全期間 / ポイント入力');
    assert.equal(root.querySelector('[data-summary-field="totalPoints"]').textContent, '+20.5pt');
    assert.equal(root.querySelector('[data-summary-field="tobiRate"]').textContent, '0.0%');

    // 7. CSS 定量検証（5列小数点キーパッド・44x44px入力方式ボタン）
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /\.numeric-keypad-grid-decimal\s*\{[^}]*grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(cssSource, /\.input-mode-choice-btn\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s);
  });
});

describe('UI検証: 対局セッション単位のJSONエクスポート・種別自動判別インポート・衝突選択モーダル (RULE-00400-010 / RULE-00400-011 / SCN-MJA-016)', () => {
  it('対局設定モーダル(00100/00200)での対局JSONエクスポート(Web/ネイティブ)と、00400へ1箇所集約した自動判別データ取込・衝突選択・異常系遮断を検証する', async () => {
    const downloadedBlobs = [];
    class FakeBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.type = opts?.type ?? '';
        downloadedBlobs.push(this);
      }
    }
    const fakeUrlApi = {
      createObjectURL() {
        return `blob:janbo-local/session-${downloadedBlobs.length}`;
      },
      revokeObjectURL() {},
    };
    const webExporter = new BackupFileExporter({
      capacitor: null,
      urlApi: fakeUrlApi,
      blobConstructor: FakeBlob,
      setTimeoutFn: (fn) => fn(),
    });

    // 1. 送り元端末: 00100・00200 の対局設定モーダルから対局JSONをエクスポート（新規対局モーダルには非表示）
    const srcEnv = mountTestApp(
      (store) => {
        store.initializeEmpty({ confirmed: true });
        store.addPlayer({ id: 'src-p1', name: '山田' });
        store.addPlayer({ id: 'src-p2', name: '佐藤' });
        store.addPlayer({ id: 'src-p3', name: '鈴木' });
        store.addPlayer({ id: 'src-p4', name: '高橋' });
        store.setSelfPlayer('src-p1');
        store.addRule({
          id: 'rule-ui-share',
          name: '共有カスタムルール',
          startPoints: 25000,
          returnPoints: 30000,
          uma: [30, 10, -10, -30],
          roundingUnit: 1000,
          roundingMethod: 'goshya',
          tieRule: 'split',
          tobiEnabled: true,
          tobiBonus: 10,
          hakoshita: true,
          yakitoriEnabled: false,
          yakitoriPenalty: 0,
          yakitoriMode: 'top',
        });
        store.createSession({
          id: 's-ui-share',
          date: '2026-07-01',
          memo: 'UI共有テスト',
          inputMode: 'raw',
          ruleId: 'rule-ui-share',
          playerIds: ['src-p1', 'src-p2', 'src-p3', 'src-p4'],
          rate: 50,
          chipPrice: 200,
        });
        store.addHalfGame('s-ui-share', {
          id: 'g-ui-share-1',
          entries: [
            { playerId: 'src-p1', seatOrder: 0, rawScore: 40000, bustedBy: null, yakitori: false },
            { playerId: 'src-p2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
            { playerId: 'src-p3', seatOrder: 2, rawScore: 20000, bustedBy: null, yakitori: false },
            { playerId: 'src-p4', seatOrder: 3, rawScore: 10000, bustedBy: null, yakitori: false },
          ],
        });
      },
      { referenceDate: '2026-07-01', backupExporter: webExporter }
    );

    // 00500 には JSONインポート導線を配置せず、.btn-primary は1個のみ
    assert.equal(srcEnv.root.querySelector('#sessions-json-import'), null);
    assert.equal(srcEnv.root.querySelectorAll('.btn-primary').length, 1);

    // 新規対局作成モーダルにはエクスポートボタンを表示しない
    srcEnv.root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(srcEnv.modalRoot.querySelector('[data-action="export-session-json"]'), null);
    srcEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 対局を開き 00100 の対局設定モーダルから対局JSONエクスポートを実行
    srcEnv.root.querySelector('[data-action="open-session"]').click();
    srcEnv.root.querySelector('[data-action="open-edit-session"]').click();
    const exportBtn00100 = srcEnv.modalRoot.querySelector('[data-action="export-session-json"]');
    assert.ok(exportBtn00100);
    assert.equal(exportBtn00100.textContent.trim(), 'この対局データを出力');
    exportBtn00100.click();
    const exportRes = await srcEnv.app.lastExportResult();
    assert.deepEqual(exportRes, {
      mode: 'web-download',
      status: 'completed',
      fileName: 'janbo-auto-session-2026-07-01-s-ui-share.json',
    });
    assert.equal(downloadedBlobs.length, 1);
    const exportedSessionJson = downloadedBlobs[0].parts.join('');
    assert.match(srcEnv.toastRoot.textContent, /janbo-auto-session-2026-07-01-s-ui-share\.json を出力しました/);
    srcEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 00200（対局精算画面）から開いた対局設定モーダルにもエクスポートボタンがあること
    srcEnv.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    srcEnv.root.querySelector('[data-action="open-edit-session"]').click();
    assert.ok(srcEnv.modalRoot.querySelector('[data-action="export-session-json"]'));
    srcEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // ネイティブ環境での対局JSON共有（CACHE書込＋Share.share とキャンセル正常終了）
    const nativeBridge = createFakeCapacitorBridge();
    const nativeEnv = mountTestApp(
      (store) => {
        seedFivePlayersWithSelf(store);
        store.createSession({
          id: 's-native-exp',
          date: '2026-07-02',
          inputMode: 'point',
          ruleId: null,
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 0,
        });
      },
      { referenceDate: '2026-07-02', capacitor: nativeBridge.capacitor }
    );
    nativeEnv.root.querySelector('[data-action="open-session"]').click();
    nativeEnv.root.querySelector('[data-action="open-edit-session"]').click();
    nativeEnv.modalRoot.querySelector('[data-action="export-session-json"]').click();
    const nativeRes = await nativeEnv.app.lastExportResult();
    assert.equal(nativeRes.mode, 'native-share');
    assert.equal(nativeRes.status, 'completed');
    assert.equal(nativeRes.fileName, 'janbo-auto-session-2026-07-02-s-native-exp.json');
    assert.equal(nativeBridge.state.shareCalls.length, 1);

    // 2. 受け取り先端末: 00500 には取込導線を置かず、00400「データ・案内」タブ1箇所から対局JSONをインポート（既存2人紐付け＋新規2人追加＋新規ルール追加）
    const destEnv = mountTestApp(
      (store) => {
        store.initializeEmpty({ confirmed: true });
        store.addPlayer({ id: 'dest-p1', name: '山田' });
        store.addPlayer({ id: 'dest-p2', name: '佐藤' });
        store.setSelfPlayer('dest-p1');
      },
      { referenceDate: '2026-07-01' }
    );

    const dispatchImportFile = async (env, inputSelector, fileName, content) => {
      const input = env.root.querySelector(inputSelector);
      assert.ok(input, `ファイル入力要素が存在すること: ${inputSelector}`);
      input.files = [{ name: fileName, text: async () => content }];
      input.dispatchEvent(new FakeEvent('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    // 00500 には取込導線を配置しない
    assert.equal(destEnv.root.querySelectorAll('[data-session-card]').length, 0);
    assert.equal(destEnv.root.querySelector('#sessions-json-import'), null);

    // 00400「データ・案内」タブへ移動し、2列均等配置とボタン名を確認する
    destEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    destEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    assert.ok(destEnv.root.querySelector('.data-action-grid'));
    assert.ok(destEnv.root.querySelector('.data-danger-row [data-action="open-confirm-init"]'));
    assert.equal(
      destEnv.root.querySelector('[data-action="export-json"]').textContent.trim(),
      'バックアップ出力'
    );
    assert.equal(
      destEnv.root.querySelector('label[for="ledger-json-import"]').textContent.trim(),
      'データ取込'
    );
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /\.data-action-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);

    await dispatchImportFile(
      destEnv,
      '#ledger-json-import',
      'janbo-auto-session-2026-07-01-s-ui-share.json',
      exportedSessionJson
    );
    assert.equal(destEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '対局JSONをインポート');
    assert.equal(
      destEnv.modalRoot.querySelector('[data-session-import-matched-players]').textContent,
      '山田、佐藤（2人）'
    );
    assert.equal(
      destEnv.modalRoot.querySelector('[data-session-import-new-players]').textContent,
      '鈴木、高橋（2人）'
    );
    assert.match(
      destEnv.modalRoot.querySelector('[data-session-import-rule]').textContent,
      /共有カスタムルール（新規カスタムルールを追加）/
    );
    assert.equal(destEnv.modalRoot.querySelector('[data-session-import-conflict]'), null);

    // キャンセル時は未反映
    destEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    destEnv.root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(destEnv.root.querySelectorAll('[data-session-card]').length, 0);

    // 再度 00400「データ・案内」タブから選択して承認すると対局が1件追加される
    destEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    destEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    await dispatchImportFile(
      destEnv,
      '#ledger-json-import',
      'janbo-auto-session-2026-07-01-s-ui-share.json',
      exportedSessionJson
    );
    assert.ok(destEnv.modalRoot.querySelector('.modal-panel.modal-panel-sticky'));
    assert.ok(destEnv.modalRoot.querySelector('.modal-sticky-header'));
    assert.ok(destEnv.modalRoot.querySelector('.modal-scroll-body [data-session-import-summary]'));
    assert.ok(destEnv.modalRoot.querySelector('.modal-sticky-footer [data-action="confirm-session-import"][data-conflict-mode="add"]'));
    destEnv.modalRoot.querySelector('[data-action="confirm-session-import"][data-conflict-mode="add"]').click();
    assert.equal(destEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(destEnv.toastRoot.textContent, /2026-07-01 の対局をインポートしました/);

    // 3. 同一対局ID重複時: 別対局として追加（件数2）および既存対局を上書き（件数2維持）
    await dispatchImportFile(
      destEnv,
      '#ledger-json-import',
      'janbo-auto-session-2026-07-01-s-ui-share.json',
      exportedSessionJson
    );
    assert.ok(destEnv.modalRoot.querySelector('[data-session-import-conflict]'));
    destEnv.modalRoot.querySelector('[data-action="confirm-session-import"][data-conflict-mode="duplicate"]').click();
    assert.match(destEnv.toastRoot.textContent, /別対局としてインポートしました/);

    await dispatchImportFile(
      destEnv,
      '#ledger-json-import',
      'janbo-auto-session-2026-07-01-s-ui-share.json',
      exportedSessionJson
    );
    assert.equal(destEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '対局JSONをインポート');
    destEnv.modalRoot.querySelector('[data-action="confirm-session-import"][data-conflict-mode="overwrite"]').click();
    assert.match(destEnv.toastRoot.textContent, /上書きインポートしました/);

    // 同じ 00400 インポート導線で全バックアップJSONを選んだときはバックアップ取込確認モーダルが開き、上書き復元とマージを選択できる
    const fullBackupJson = srcEnv.storage.getItem('janbo_auto_state_v1');
    await dispatchImportFile(destEnv, '#ledger-json-import', 'janbo-auto-backup-2026-07-01.json', fullBackupJson);
    assert.equal(destEnv.modalRoot.querySelector('#janbo-modal-title').textContent, 'JSONバックアップをインポート');
    assert.ok(destEnv.modalRoot.querySelector('.modal-panel.modal-panel-sticky'));
    assert.ok(destEnv.modalRoot.querySelector('.modal-sticky-header'));
    assert.ok(destEnv.modalRoot.querySelector('.modal-scroll-body [data-batch-import-summary]'));
    assert.ok(destEnv.modalRoot.querySelector('.modal-sticky-footer [data-action="confirm-backup-overwrite"]'));
    assert.ok(destEnv.modalRoot.querySelector('.modal-sticky-footer [data-action="confirm-batch-merge"]'));
    destEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 不正な exportType のJSONはエラー通知してモーダルを開かない
    await dispatchImportFile(destEnv, '#ledger-json-import', 'invalid.json', JSON.stringify({ exportType: 'broken' }));
    assert.equal(destEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(destEnv.root.querySelector('.banner-error[role="alert"]').textContent, /未定義のJSONエクスポート種別/);

    // 00500 へ戻ると別対局追加＋上書き後の2件が表示される
    destEnv.root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(destEnv.root.querySelectorAll('[data-session-card]').length, 2);

    // 4. 破損データ停止画面（boot-json-import）に対局JSONを渡した場合は全バックアップ専用エラーで拒否される
    const brokenStorage = new MemoryStorage();
    brokenStorage.setItem('janbo_auto_state_v1', '{broken-json');
    const brokenEnv = mountTestApp(null, { storage: brokenStorage, referenceDate: '2026-07-01' });
    assert.ok(brokenEnv.root.querySelector('#boot-json-import'));
    await dispatchImportFile(
      brokenEnv,
      '#boot-json-import',
      'janbo-auto-session-2026-07-01-s-ui-share.json',
      exportedSessionJson
    );
    assert.equal(brokenEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(brokenEnv.toastRoot.textContent, /全バックアップJSONではない/);
  });
});

describe('UI検証: 00200 場代立替アプリ内数値キーパッド・場代総額マイナス抑止・SW再読み込み保留・手動負担非負制約 (RULE-00100-016 / RULE-00200-003〜006 / RULE-CMN-004)', () => {
  it('00200の場代立替キーパッド（±有効・1打鍵上書き・メンバー間移動・物理キーボード併用・不正値拒否・外側タップ/Escape破棄）と場代総額<0P抑止・手動負担非負制約を検証する', () => {
    const { root, modalRoot, toastRoot, storage, pressPhysicalKey } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 's-fee-kp',
        date: '2026-07-05',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
        feeSplitMode: 'equal',
      });
      store.addHalfGame('s-fee-kp', {
        id: 'g-fk-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
    });

    root.querySelector('[data-action="open-session"][data-session-id="s-fee-kp"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();

    // 初期状態: 場代立替キーパッドは非表示、各 #fee-paid-<pid> は inputmode="none"・signed-int、完了チェックを1件ONにする
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('#fee-paid-p2').getAttribute('inputmode'), 'none');
    assert.equal(root.querySelector('#fee-paid-p2').dataset.numericMode, 'signed-int');
    root.querySelector('[data-action="toggle-transfer-settled"]').click();
    assert.equal(JSON.parse(storage.getItem('janbo_auto_state_v1')).settledTransfers.length, 1);

    // 1. 場代立替枠クリックでモーダルを開かず下部固定キーパッドが起動し、カーソルが末尾へ移動し、±キーが有効であること
    root.querySelector('#fee-paid-p2').selectionStart = 0;
    root.querySelector('[data-fee-paid-row="p2"]').click();
    assert.equal(modalRoot.innerHTML, '');
    const feeDock = root.querySelector('[data-fee-paid-keypad]');
    assert.ok(feeDock);
    assert.equal(root.querySelector('.app-shell').classList.contains('has-fee-paid-keypad'), true);
    assert.equal(root.querySelector('[data-fee-paid-row="p2"]').classList.contains('is-keypad-active'), true);
    assert.equal(root.querySelector('#fee-paid-p2').selectionStart, 1);
    assert.equal(feeDock.querySelector('[data-keypad-key="sign"]').disabled, false);

    // 既にアクティブな場代立替欄を再フォーカスした際もキャレットが末尾へ来ること
    root.querySelector('#fee-paid-p2').selectionStart = 0;
    root.querySelector('#fee-paid-p2').focus();
    assert.equal(root.querySelector('#fee-paid-p2').selectionStart, 1);

    const pressFeeKey = (key) => {
      const btn = root.querySelector(`[data-fee-paid-keypad] [data-keypad-key="${key}"]`);
      assert.ok(btn, `場代立替キーパッドキー ${key} が存在すること`);
      btn.click();
    };

    // 2. 負数先行入力（p2: -2000P）で確定 -> 例外停止せず 場代総額=-2,000P(赤字)・場代カード警告・各自場代負担0P・移動抑止・コピー無効・完了チェック消去
    pressFeeKey('sign');
    pressFeeKey('2');
    pressFeeKey('0');
    pressFeeKey('0');
    pressFeeKey('0');
    assert.equal(root.querySelector('#fee-paid-p2').value, '-2000');
    assert.equal(root.querySelector('#fee-paid-p2').classList.contains('tone-negative'), true);
    pressFeeKey('submit');

    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    const totalFeeEl = root.querySelector('[data-settlement-total-fee]');
    assert.equal(totalFeeEl.textContent, '場代総額: -2,000P');
    assert.equal(totalFeeEl.classList.contains('tone-negative'), true);
    assert.ok(root.querySelector('[data-negative-total-fee-warning]'));
    assert.match(root.querySelector('[data-negative-total-fee-warning]').textContent, /場代総額/);
    assert.ok(root.querySelector('[data-transfer-suppressed]'));
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, true);
    assert.equal(root.querySelectorAll('[data-action="toggle-transfer-settled"]').length, 0);
    assert.deepEqual(JSON.parse(storage.getItem('janbo_auto_state_v1')).settledTransfers, []);
    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      assert.equal(root.querySelector(`[data-settlement-fee-share="${pid}"]`).textContent, '0P');
    }
    assert.equal(root.querySelector('[data-settlement-fee-paid="p2"]').textContent, '-2,000P');
    assert.equal(root.querySelector('[data-settlement-fee-paid="p2"]').classList.contains('tone-negative'), true);

    // 3. 空欄および '-' のみの確定はエラー通知して拒否され、キーパッドと既存保存値が維持されること
    root.querySelector('[data-fee-paid-row="p1"]').click();
    pressFeeKey('clear');
    pressFeeKey('submit');
    assert.match(toastRoot.textContent, /場代立替は1P単位の整数/);
    assert.ok(root.querySelector('[data-fee-paid-keypad]'));
    pressFeeKey('sign');
    assert.equal(root.querySelector('#fee-paid-p1').value, '-');
    pressFeeKey('submit');
    assert.match(toastRoot.textContent, /場代立替は1P単位の整数/);
    assert.ok(root.querySelector('[data-fee-paid-keypad]'));

    // 外側タップで未確定値を破棄し元の保存値(0)へ戻して閉じる
    root.querySelector('[data-member-breakdown-card]').click();
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('#fee-paid-p1').value, '0');
    assert.equal(root.querySelector('#fee-paid-p2').value, '-2000');

    // 4. Escape破棄・◀/▶メンバー間循環移動・物理キーボード併用(1打鍵上書き・Enter確定)で p1=10000P にすると 場代総額=8,000P へ正常復帰する
    root.querySelector('[data-fee-paid-row="p2"]').click();
    pressFeeKey('9');
    pressPhysicalKey(root.querySelector('#fee-paid-p2'), 'Escape');
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('#fee-paid-p2').value, '-2000');

    root.querySelector('[data-fee-paid-row="p2"]').click();
    pressFeeKey('next');
    assert.equal(root.querySelector('[data-fee-paid-row="p3"]').classList.contains('is-keypad-active'), true);
    pressFeeKey('next');
    assert.equal(root.querySelector('[data-fee-paid-row="p4"]').classList.contains('is-keypad-active'), true);
    pressFeeKey('next');
    assert.equal(root.querySelector('[data-fee-paid-row="p1"]').classList.contains('is-keypad-active'), true);
    pressFeeKey('prev');
    assert.equal(root.querySelector('[data-fee-paid-row="p4"]').classList.contains('is-keypad-active'), true);
    pressFeeKey('next');
    assert.equal(root.querySelector('[data-fee-paid-row="p1"]').classList.contains('is-keypad-active'), true);
    pressPhysicalKey(root.querySelector('#fee-paid-p1'), '1');
    pressFeeKey('0');
    pressFeeKey('0');
    pressFeeKey('0');
    pressFeeKey('0');
    pressPhysicalKey(root.querySelector('#fee-paid-p1'), 'Enter');

    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('[data-settlement-total-fee]').textContent, '場代総額: 8,000P');
    assert.equal(root.querySelector('[data-settlement-total-fee]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-negative-total-fee-warning]'), null);
    assert.equal(root.querySelector('[data-transfer-suppressed]'), null);
    assert.equal(root.querySelector('[data-action="copy-settlement-text"]').disabled, false);
    assert.equal(root.querySelector('[data-settlement-fee-share="p2"]').textContent, '2,000P');
    assert.equal(root.querySelector('[data-settlement-net="p2"]').textContent, '-3,500P');

    // 4-b. 場代立替キーパッド表示中のタブ切替（00100へ遷移）、別操作（change-fee-split-mode）、およびフォーカス移動（Tab相当）で未確定値が破棄されキーパッドが閉じること
    root.querySelector('[data-fee-paid-row="p1"]').click();
    pressFeeKey('7');
    pressFeeKey('7');
    assert.equal(root.querySelector('#fee-paid-p1').value, '77');
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('#fee-paid-p1').value, '10000');

    // 00100 換算キーパッド表示中に Tab 相当で対象外要素（右下の半荘追加ボタン）へフォーカス移動すると未確定値が破棄されて閉じること
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    root.querySelector('[data-unit-price-box="rate"]').click();
    root.querySelector('[data-unit-price-keypad] [data-keypad-key="9"]').click();
    assert.equal(root.querySelector('#rate-input').value, '9');
    root.querySelector('[data-action="open-new-game-modal"]').focus();
    assert.equal(root.querySelector('[data-unit-price-keypad]'), null);
    assert.equal(root.querySelector('#rate-input').value, '50');
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.ok(root.querySelector('.app-shell.has-fixed-header'));
    assert.equal(root.querySelector('.session-fab-btn'), null);
    assert.ok(root.querySelector('#main-content .session-header-info'));

    // 00200 場代立替キーパッド表示中に Tab 相当で #fee-split-select へフォーカス移動すると未確定値が破棄されて閉じること
    root.querySelector('[data-fee-paid-row="p1"]').click();
    pressFeeKey('8');
    assert.equal(root.querySelector('#fee-paid-p1').value, '8');
    root.querySelector('#fee-split-select').focus();
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('#fee-paid-p1').value, '10000');

    // 00200 場代立替キーパッド表示中に直接 change-fee-split-mode が発火しても未確定値が破棄されて閉じること
    root.querySelector('[data-fee-paid-row="p1"]').click();
    pressFeeKey('6');
    const splitSelForDiscard = root.querySelector('#fee-split-select');
    splitSelForDiscard.value = 'last';
    splitSelForDiscard.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('#fee-paid-p1').value, '10000');

    // 5. 手動指定の各自の場代負担は inputmode="numeric" / unsigned-int の標準入力欄を維持し、負数・非整数は拒否されること
    const splitSel = root.querySelector('#fee-split-select');
    splitSel.value = 'manual';
    splitSel.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    const manualP1 = root.querySelector('#manual-fee-p1');
    assert.equal(manualP1.getAttribute('inputmode'), 'numeric');
    assert.equal(manualP1.dataset.numericMode, 'unsigned-int');
    manualP1.focus();
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(pressPhysicalKey(manualP1, '-').defaultPrevented, true);
    manualP1.value = '-500';
    manualP1.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.match(toastRoot.textContent, /1P単位の整数/);
    assert.equal(root.querySelector('#manual-fee-p1').value, '0');
  });

  it('00200の場代立替キーパッド一括確定で途中負総額経由時も不変移動明細の完了チェックが保持され、不正混在時は部分保存されないことを検証する（RULE-00100-015 / RULE-CMN-005）', () => {
    const { root, toastRoot, storage } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 's-fee-atomic-ui',
        date: '2026-07-08',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        rate: 0,
        chipPrice: 100,
        feeSplitMode: 'equal',
      });
      store.updateSessionChips('s-fee-atomic-ui', { p1: 0, p2: 0, p3: 30, p4: -30, p5: 0 });
      store.updateSessionFeePayments('s-fee-atomic-ui', { p1: 3000, p2: 0, p3: 1000, p4: 1000, p5: 0 });
    });

    let saveCount = 0;
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (k, v) => {
      saveCount += 1;
      origSetItem(k, v);
    };

    root.querySelector('[data-action="open-session"][data-session-id="s-fee-atomic-ui"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();

    // p4 -> p3 (3,000P) を完了チェック済みにする
    root.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p3"]').click();
    assert.equal(
      root.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p3"]').getAttribute('aria-pressed'),
      'true'
    );

    const pressFeeKey = (key) => {
      root.querySelector(`[data-fee-paid-keypad] [data-keypad-key="${key}"]`).click();
    };

    // p1 (現在 3000) を ± で -3000 へ変更し、p2 を空欄のまま確定 -> 拒否され p1 も部分保存されないこと
    const savesBeforeInvalid = saveCount;
    root.querySelector('[data-fee-paid-row="p1"]').click();
    pressFeeKey('sign');
    assert.equal(root.querySelector('#fee-paid-p1').value, '-3000');
    pressFeeKey('next');
    pressFeeKey('clear');
    pressFeeKey('submit');
    assert.match(toastRoot.textContent, /場代立替は1P単位の整数/);
    assert.ok(root.querySelector('[data-fee-paid-keypad]'));
    assert.equal(saveCount, savesBeforeInvalid);
    const persistedAfterInvalid = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    assert.equal(persistedAfterInvalid.sessionParticipants.find((r) => r.playerId === 'p1').feePaid, 3000);

    // p2 へ 6000 を入力して一括確定 -> 1回の保存で完了し、途中状態で場代総額<0Pとなる順序でも p4 -> p3 の完了チェックが保持される
    const savesBeforeSubmit = saveCount;
    pressFeeKey('6');
    pressFeeKey('0');
    pressFeeKey('0');
    pressFeeKey('0');
    pressFeeKey('submit');
    assert.equal(saveCount, savesBeforeSubmit + 1);
    assert.equal(root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(root.querySelector('[data-settlement-total-fee]').textContent, '場代総額: 5,000P');
    assert.equal(
      root.querySelector('[data-action="toggle-transfer-settled"][data-from-id="p4"][data-to-id="p3"]').getAttribute('aria-pressed'),
      'true'
    );
  });

  it('00200の場代立替キーパッド表示中はSW更新による自動再読み込みを保留し、確定・Escape・外側タップ閉鎖後に自動再読み込みすること（RULE-CMN-004）およびCSSルールを検証する', async () => {
    const createSwFeeEnv = async () => {
      const ctrlListeners = [];
      let reloadCount = 0;
      const env = mountTestApp(
        (store) => {
          store.load();
          store.addPlayer({ id: 'p1', name: '山田' });
          store.addPlayer({ id: 'p2', name: '佐藤' });
          store.addPlayer({ id: 'p3', name: '鈴木' });
          store.addPlayer({ id: 'p4', name: '高橋' });
          store.toggleSelfPlayer('p1');
          store.createSession({
            id: 's-sw-fee',
            date: '2026-07-06',
            ruleId: store.rules().first().id(),
            playerIds: ['p1', 'p2', 'p3', 'p4'],
            rate: 50,
            chipPrice: 200,
          });
        },
        {
          location: {
            protocol: 'https:',
            reload() {
              reloadCount += 1;
            },
          },
          navigator: {
            onLine: true,
            serviceWorker: {
              controller: { state: 'activated' },
              addEventListener(type, fn) {
                if (type === 'controllerchange') ctrlListeners.push(fn);
              },
              async register() {
                return { async update() {} };
              },
            },
          },
        }
      );
      await env.app.pwaRegistrationResult();
      env.root.querySelector('[data-action="open-session"][data-session-id="s-sw-fee"]').click();
      env.root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
      return { env, ctrlListeners, getReloadCount: () => reloadCount };
    };

    // ケース1: 確定保存完了後に保留再読み込みが発火する
    const submitCase = await createSwFeeEnv();
    submitCase.env.root.querySelector('[data-fee-paid-row="p1"]').click();
    assert.equal(submitCase.env.app.hasPendingPwaInteraction(), true);
    submitCase.ctrlListeners[0]();
    assert.equal(submitCase.getReloadCount(), 0);
    submitCase.env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="sign"]').click();
    submitCase.env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="5"]').click();
    submitCase.env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="0"]').click();
    submitCase.env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="0"]').click();
    submitCase.env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="submit"]').click();
    assert.equal(submitCase.getReloadCount(), 1);
    const savedPayload = JSON.parse(submitCase.env.storage.getItem('janbo_auto_state_v1'));
    assert.equal(savedPayload.sessionParticipants.find((r) => r.playerId === 'p1').feePaid, -500);

    // ケース2: Escapeキーによる closeFeePaidKeypad() 後に保留再読み込みが発火し未確定値は破棄される
    const escapeCase = await createSwFeeEnv();
    escapeCase.env.root.querySelector('[data-fee-paid-row="p1"]').click();
    escapeCase.env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="9"]').click();
    escapeCase.ctrlListeners[0]();
    assert.equal(escapeCase.getReloadCount(), 0);
    escapeCase.env.pressPhysicalKey(escapeCase.env.root.querySelector('#fee-paid-p1'), 'Escape');
    assert.equal(escapeCase.env.root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(escapeCase.env.root.querySelector('#fee-paid-p1').value, '0');
    assert.equal(escapeCase.getReloadCount(), 1);

    // ケース3: 外側タップによる closeFeePaidKeypad() 後に保留再読み込みが発火し未確定値は破棄される
    const outsideCase = await createSwFeeEnv();
    outsideCase.env.root.querySelector('[data-fee-paid-row="p1"]').click();
    outsideCase.env.root.querySelector('[data-fee-paid-keypad] [data-keypad-key="7"]').click();
    outsideCase.ctrlListeners[0]();
    assert.equal(outsideCase.getReloadCount(), 0);
    outsideCase.env.root.querySelector('[data-member-breakdown-card]').click();
    assert.equal(outsideCase.env.root.querySelector('[data-fee-paid-keypad]'), null);
    assert.equal(outsideCase.env.root.querySelector('#fee-paid-p1').value, '0');
    assert.equal(outsideCase.getReloadCount(), 1);

    // CSS検証: 00200場代立替キーパッドの下部余白・固定配置・タップ領域44px/16px以上が定義されていること
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /\.app-shell\.has-fee-paid-keypad/);
    assert.match(cssSource, /\.numeric-keypad-dock\.fee-paid-keypad-dock/);
    const feeInputBlock = cssSource.match(/\.fee-paid-input\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.ok(Number(feeInputBlock.match(/min-height:\s*(\d+)px;/)?.[1]) >= 44);
    assert.ok(Number(feeInputBlock.match(/font-size:\s*(\d+)px;/)?.[1]) >= 16);
  });

  it('RULE-00100-002: 新規対局の換算・チップ初期値が履歴0件時は50P/pt・100P/枚となり、2件目以降は直近対局の設定値（0P/pt・0P/枚含む）を引き継ぐこと', () => {
    const env = mountTestApp((store) => {
      store.load();
      store.registerInitialSelfPlayer({ id: 'p1', name: '東家' });
      store.addPlayer({ id: 'p2', name: '南家' });
      store.addPlayer({ id: 'p3', name: '西家' });
      store.addPlayer({ id: 'p4', name: '北家' });
    });

    const submitNewSession = () => {
      env.root.querySelector('[data-action="open-new-session"]').click();
      env.modalRoot
        .querySelector('form[data-modal-form="session"]')
        .dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    };

    // 履歴0件からの初回新規対局作成は 50P/pt・100P/枚
    submitNewSession();
    assert.equal(env.root.querySelector('#rate-input').value, '50');
    assert.equal(env.root.querySelector('#chip-price-input').value, '100');

    // 初回対局の換算=100、チップ=300 へ変更して確定
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="1"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="next"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="3"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    assert.equal(env.root.querySelector('#rate-input').value, '100');
    assert.equal(env.root.querySelector('#chip-price-input').value, '300');

    // 対局一覧へ戻り2件目の新規対局を作成すると 100P/pt・300P/枚 を引き継ぐ
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    submitNewSession();
    assert.equal(env.root.querySelector('#rate-input').value, '100');
    assert.equal(env.root.querySelector('#chip-price-input').value, '300');

    // 2件目の対局を 0P/pt・0P/枚 へ変更して確定し、3件目の新規対局で境界値 0・0 を引き継ぐ
    env.root.querySelector('[data-unit-price-box="rate"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="next"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="0"]').click();
    env.root.querySelector('[data-unit-price-keypad] [data-keypad-key="submit"]').click();
    env.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    submitNewSession();
    assert.equal(env.root.querySelector('#rate-input').value, '0');
    assert.equal(env.root.querySelector('#chip-price-input').value, '0');
  });
});

describe('UI検証: バックアップJSONマージ選択・複数ファイル同時選択一括マージ・衝突解決連動 (RULE-00400-006 / RULE-00400-012 / RULE-00500-003 / SCN-MJA-016)', () => {
  it('00400および初回自分登録モーダルでのバックアップJSONマージ／上書き選択、複数ファイル同時選択一括マージ、衝突切替時の内訳即時連動、0件バックアップ非活性、および復旧画面の単一限定を検証する', async () => {
    const dispatchMultipleFiles = async (env, inputSelector, files) => {
      const input =
        env.root.querySelector(inputSelector) || env.modalRoot.querySelector(inputSelector);
      assert.ok(input, `ファイル入力が見つからない: ${inputSelector}`);
      input.files = files.map((f) => ({
        name: f.name,
        text: async () => f.content,
      }));
      input.dispatchEvent(new FakeEvent('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    // 送り元データ: 2対局入りバックアップJSON（1件は既存衝突、1件は新規）と、独立対局JSON1件
    const srcStore = new JanboStore();
    srcStore.initializeEmpty({ confirmed: true });
    srcStore.registerInitialSelfPlayer({ id: 'sp1', name: '祥吾' });
    srcStore.addPlayer({ id: 'sp2', name: 'ふじ' });
    srcStore.addPlayer({ id: 'sp3', name: '亀井' });
    srcStore.addPlayer({ id: 'sp4', name: '山上理久' });
    srcStore.addPlayer({ id: 'sp5', name: '衝突専用太郎' });
    srcStore.addRule({
      id: 'rule-conflict-only',
      name: '衝突専用ルール',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [25, 10, -10, -25],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: false,
      tobiBonus: 0,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    srcStore.createSession({
      id: 'sess-conflict-ui',
      date: '2026-12-29',
      memo: '更新版衝突対局',
      inputMode: 'raw',
      ruleId: 'rule-conflict-only',
      playerIds: ['sp1', 'sp2', 'sp3', 'sp5'],
      rate: 100,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('sess-conflict-ui', {
      id: 'g-c-1',
      entries: [
        { playerId: 'sp1', seatOrder: 0, rawScore: 35000, bustedBy: null, yakitori: false },
        { playerId: 'sp2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
        { playerId: 'sp3', seatOrder: 2, rawScore: 20000, bustedBy: null, yakitori: false },
        { playerId: 'sp5', seatOrder: 3, rawScore: 15000, bustedBy: null, yakitori: false },
      ],
    });
    srcStore.createSession({
      id: 'sess-new-ui',
      date: '2026-12-26',
      memo: '追加対局1',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['sp1', 'sp2', 'sp3', 'sp4'],
      rate: 100,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('sess-new-ui', {
      id: 'g-n-1',
      entries: [
        { playerId: 'sp1', seatOrder: 0, rawScore: null, directPoint: 30, bustedBy: null, yakitori: false },
        { playerId: 'sp2', seatOrder: 1, rawScore: null, directPoint: 10, bustedBy: null, yakitori: false },
        { playerId: 'sp3', seatOrder: 2, rawScore: null, directPoint: -10, bustedBy: null, yakitori: false },
        { playerId: 'sp4', seatOrder: 3, rawScore: null, directPoint: -30, bustedBy: null, yakitori: false },
      ],
    });
    const backupWithTwo = srcStore.exportJson();
    const sessionFile1 = srcStore.exportSessionJson('sess-new-ui');

    const srcExtra = new JanboStore();
    srcExtra.initializeEmpty({ confirmed: true });
    srcExtra.addPlayer({ id: 'ep1', name: '祥吾' });
    srcExtra.addPlayer({ id: 'ep2', name: 'ふじ' });
    srcExtra.addPlayer({ id: 'ep3', name: '亀井' });
    srcExtra.addPlayer({ id: 'ep4', name: 'たくや' });
    srcExtra.createSession({
      id: 'sess-extra-ui',
      date: '2026-11-23',
      memo: '追加対局2',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['ep1', 'ep2', 'ep3', 'ep4'],
      rate: 100,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    const sessionFile2 = srcExtra.exportSessionJson('sess-extra-ui');

    const emptyBackupStore = new JanboStore();
    emptyBackupStore.initializeEmpty({ confirmed: true });
    const emptyBackupJson = emptyBackupStore.exportJson();

    // 受け取り先端末: 既存対局1件（sess-conflict-ui）＋「自分」=祥吾
    const destEnv = mountTestApp((store) => {
      store.load();
      store.registerInitialSelfPlayer({ id: 'p1', name: '祥吾' });
      store.addPlayer({ id: 'p2', name: 'ふじ' });
      store.addPlayer({ id: 'p3', name: '亀井' });
      store.addPlayer({ id: 'p4', name: '黒瀬' });
      store.createSession({
        id: 'sess-conflict-ui',
        date: '2026-12-29',
        memo: '既存版メモ',
        inputMode: 'point',
        ruleId: null,
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 100,
        chipPrice: 200,
        feeSplitMode: 'equal',
      });
    }, { referenceDate: '2026-12-31' });

    // 00400「データ・案内」タブへ移動し、multiple属性の存在を確認
    destEnv.root.querySelector('header [data-action="switch-screen"][data-screen="00400"]').click();
    destEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    const ledgerInput = destEnv.root.querySelector('#ledger-json-import');
    assert.ok(ledgerInput.hasAttribute('multiple'));

    // 1. 対局0件のバックアップJSON選択時はマージボタン非活性・警告表示・上書きボタン活性
    await dispatchMultipleFiles(destEnv, '#ledger-json-import', [
      { name: 'empty-backup.json', content: emptyBackupJson },
    ]);
    assert.equal(destEnv.modalRoot.querySelector('#janbo-modal-title').textContent, 'JSONバックアップをインポート');
    assert.ok(destEnv.modalRoot.querySelector('[data-batch-import-empty-sessions]'));
    assert.equal(destEnv.modalRoot.querySelector('[data-action="confirm-batch-merge"]').hasAttribute('disabled'), true);
    assert.equal(destEnv.modalRoot.querySelector('[data-action="confirm-backup-overwrite"]').hasAttribute('disabled'), false);
    destEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 2. 2対局入りバックアップJSON（1件衝突・1件新規）選択時: 初期は skip、切替で内訳が即時連動する
    await dispatchMultipleFiles(destEnv, '#ledger-json-import', [
      { name: 'backup-two.json', content: backupWithTwo },
    ]);
    assert.equal(destEnv.modalRoot.querySelectorAll('.btn-primary').length, 1);
    assert.ok(destEnv.modalRoot.querySelector('[data-batch-import-conflict]'));
    assert.equal(
      destEnv.modalRoot.querySelector('[data-action="select-batch-conflict-mode"][data-conflict-mode="skip"]').getAttribute('aria-checked'),
      'true'
    );
    assert.match(destEnv.modalRoot.querySelector('[data-batch-import-counts]').textContent, /1対局 \/ 1半荘（重複 1対局をスキップ）/);
    assert.match(destEnv.modalRoot.querySelector('[data-batch-import-new-players]').textContent, /山上理久（1人）/);
    assert.doesNotMatch(destEnv.modalRoot.querySelector('[data-batch-import-new-players]').textContent, /衝突専用太郎/);
    assert.equal(destEnv.modalRoot.querySelector('[data-batch-import-new-rules]').textContent, 'なし');

    // overwrite へ切り替えると 2対局・衝突専用太郎・衝突専用ルール へ即時連動する
    destEnv.modalRoot.querySelector('[data-action="select-batch-conflict-mode"][data-conflict-mode="overwrite"]').click();
    assert.match(destEnv.modalRoot.querySelector('[data-batch-import-counts]').textContent, /2対局 \/ 2半荘（新規 1・上書き 1）/);
    assert.match(destEnv.modalRoot.querySelector('[data-batch-import-new-players]').textContent, /衝突専用太郎/);
    assert.match(destEnv.modalRoot.querySelector('[data-batch-import-new-rules]').textContent, /衝突専用ルール（1件）/);

    // skip へ戻して「既存データへマージ」実行
    destEnv.modalRoot.querySelector('[data-action="select-batch-conflict-mode"][data-conflict-mode="skip"]').click();
    destEnv.modalRoot.querySelector('[data-action="confirm-batch-merge"]').click();
    assert.equal(destEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(destEnv.toastRoot.textContent, /1件の対局をマージしました（重複1件スキップ）/);
    const afterMergeState = JSON.parse(destEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(afterMergeState.sessions.length, 2);
    assert.equal(afterMergeState.selfPlayerId, 'p1');
    assert.equal(afterMergeState.players.some((p) => p.name === '衝突専用太郎'), false);
    assert.equal(afterMergeState.players.some((p) => p.name === '山上理久'), true);

    // 3. 複数ファイル同時選択（対局JSON 2件、うち1件重複・1件新規）の一括マージ
    await dispatchMultipleFiles(destEnv, '#ledger-json-import', [
      { name: 'sess-new.json', content: sessionFile1 },
      { name: 'sess-extra.json', content: sessionFile2 },
    ]);
    assert.equal(destEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '複数JSONをまとめてインポート');
    assert.equal(destEnv.modalRoot.querySelector('[data-batch-import-file-count]').textContent, '2件');
    assert.equal(destEnv.modalRoot.querySelectorAll('.btn-primary').length, 1);
    destEnv.modalRoot.querySelector('[data-action="confirm-batch-merge"]').click();
    assert.match(destEnv.toastRoot.textContent, /1件の対局をマージしました（重複1件スキップ）/);
    const afterMultiState = JSON.parse(destEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(afterMultiState.sessions.length, 3);
    assert.equal(afterMultiState.players.some((p) => p.name === 'たくや'), true);

    // 4. 複数ファイル内に同一対局ID重複がある場合はエラー停止し既存データを変更しない
    await dispatchMultipleFiles(destEnv, '#ledger-json-import', [
      { name: 'dup1.json', content: sessionFile2 },
      { name: 'dup2.json', content: sessionFile2 },
    ]);
    assert.equal(destEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(destEnv.root.querySelector('.banner-error[role="alert"]').textContent, /同一の対局セッションIDが重複/);

    // 5. 初回自分登録モーダルからも複数ファイル同時選択で一括マージでき、multiple属性がある
    const initialEnv = mountTestApp(undefined, { referenceDate: '2026-12-31' });
    const initialInput = initialEnv.modalRoot.querySelector('#initial-self-json-import');
    assert.ok(initialInput.hasAttribute('multiple'));
    await dispatchMultipleFiles(initialEnv, '#initial-self-json-import', [
      { name: 's1.json', content: sessionFile1 },
      { name: 's2.json', content: sessionFile2 },
    ]);
    assert.equal(initialEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '複数JSONをまとめてインポート');
    initialEnv.modalRoot.querySelector('[data-action="confirm-batch-merge"]').click();
    assert.equal(initialEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(initialEnv.root.querySelectorAll('[data-session-card]').length, 2);

    // 6. 起動エラー復旧画面（#boot-json-import）は multiple なし、複数ファイル投入時はエラーで拒否される
    const brokenStorage = new MemoryStorage();
    brokenStorage.setItem('janbo_auto_state_v1', '{broken');
    const brokenEnv = mountTestApp(null, { storage: brokenStorage, referenceDate: '2026-12-31' });
    const bootInput = brokenEnv.root.querySelector('#boot-json-import');
    assert.equal(bootInput.hasAttribute('multiple'), false);
    await dispatchMultipleFiles(brokenEnv, '#boot-json-import', [
      { name: 'b1.json', content: backupWithTwo },
      { name: 'b2.json', content: sessionFile2 },
    ]);
    assert.equal(brokenEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(brokenEnv.toastRoot.textContent, /単一の全バックアップJSONファイルのみ/);

    // 7. CSS定量基準: 衝突解決ラジオボタンの44px以上タップ領域・8px間隔・定義済みCSS変数（--fg / --surface-subtle）使用を確認
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    const optionBlock = cssSource.match(/\.import-conflict-option\s*\{([^}]*)\}/)?.[1] ?? '';
    const optionsGroupBlock = cssSource.match(/\.import-conflict-options\s*\{([^}]*)\}/)?.[1] ?? '';
    const selectedBlock = cssSource.match(/\.import-conflict-option\.is-selected\s*\{([^}]*)\}/)?.[1] ?? '';
    assert.ok(Number(optionBlock.match(/min-height:\s*(\d+)px;/)?.[1]) >= 44);
    assert.ok(Number(optionsGroupBlock.match(/gap:\s*(\d+)px;/)?.[1]) >= 8);
    assert.match(selectedBlock, /var\(--surface-subtle\)/);
    assert.match(selectedBlock, /border-color:\s*var\(--fg\)/);
    assert.match(selectedBlock, /color:\s*var\(--fg\)/);
    const referencedVars = [...selectedBlock.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]);
    assert.ok(referencedVars.length > 0);
    for (const varName of referencedVars) {
      assert.match(cssSource, new RegExp(`${varName}\\s*:`), `未定義のCSS変数が参照されている: ${varName}`);
    }
  });
});

describe('UI検証: 1行ヘッダー（雀卓・対局一覧・通算成績・設定）・横並びツールバー（新規対局・フィルターモーダル・自分のみ）・高密度カード、および下部固定新規対局モーダル＋ルール調整引き継ぎ・別モーダル (RULE-00100-001 / RULE-00100-002 / RULE-00500-002 / RULE-00500-004)', () => {
  it('1行ヘッダー横並び、横並びツールバー（新規対局・フィルターモーダル・自分のみ）、異常系拒否、および通算成績フィルタとの双方向独立性を検証する', () => {
    const { root, modalRoot, toastRoot } = mountTestApp(
      (store) => {
        store.initializeEmpty({ confirmed: true });
        for (const [id, name] of [
          ['p1', '祥吾'],
          ['p2', 'ふじ'],
          ['p3', '亀井'],
          ['p4', 'ぜに'],
          ['p5', '黒瀬'],
        ]) {
          store.addPlayer({ id, name });
        }
        store.setSelfPlayer('p1');
        store.createSession({
          id: 's-dec',
          date: '2026-12-30',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 100,
        });
        store.createSession({
          id: 's-nov',
          date: '2026-11-20',
          ruleId: 'rule-mleague',
          playerIds: ['p1', 'p2', 'p3', 'p5'],
          rate: 50,
          chipPrice: 100,
        });
        store.createSession({
          id: 's-pt',
          date: '2026-12-15',
          inputMode: 'point',
          ruleId: null,
          playerIds: ['p2', 'p3', 'p4', 'p5'],
          rate: 50,
          chipPrice: 100,
        });
      },
      { referenceDate: '2026-12-31' }
    );

    // 1. 最上段1行ヘッダーに「雀卓」と「対局一覧」「通算成績」「設定」が横並び配置されている
    const header = root.querySelector('header.app-header.app-header-first-tier');
    assert.ok(header);
    const firstRow = header.querySelector('.header-first-tier-row');
    assert.equal(firstRow.querySelector('h1').textContent, '雀卓');
    assert.ok(firstRow.querySelector('.nav-tabs.first-tier-nav [data-screen="00500"]'));
    assert.ok(firstRow.querySelector('.nav-tabs.first-tier-nav [data-screen="00600"]'));
    assert.ok(firstRow.querySelector('.nav-tabs.first-tier-nav [data-screen="00400"]'));
    assert.equal(header.querySelector('[data-action="open-new-session"]'), null);

    // 2. ヘッダー直下の横並びツールバーに「全3対局」「フィルター」「自分のみ」が並び、右下に丸い「＋」FAB・左下に「↑」ボタンが配置される
    const toolbar = root.querySelector('[data-session-list-toolbar]');
    assert.ok(toolbar);
    assert.equal(toolbar.querySelector('[data-session-list-count]').textContent.trim(), '全3対局');
    assert.equal(toolbar.querySelector('[data-action="open-new-session"]'), null);
    assert.equal(toolbar.querySelector('[data-action="open-session-list-filter"]').textContent.trim(), 'フィルター');
    const fabBtn = root.querySelector('.session-fab-btn[data-action="open-new-session"]');
    assert.ok(fabBtn);
    assert.equal(fabBtn.textContent.trim(), '＋');
    assert.equal(fabBtn.getAttribute('aria-label'), '新規対局を作成');
    const scrollTopBtn = root.querySelector('.scroll-top-btn[data-action="scroll-to-top"]');
    assert.ok(scrollTopBtn);
    assert.equal(scrollTopBtn.textContent.trim(), '↑');
    assert.equal(scrollTopBtn.getAttribute('aria-label'), 'ページのトップへ戻る');
    assert.ok(root.querySelector('.app-shell.has-session-fab'));
    const selfOnlyCheckbox = toolbar.querySelector('#session-list-self-only');
    assert.ok(selfOnlyCheckbox);
    assert.equal(selfOnlyCheckbox.disabled, false);
    assert.equal(selfOnlyCheckbox.checked, false);

    // 3. 高密度カードの上部行に対局日と半荘数が並び、3件すべて表示される
    assert.equal(root.querySelectorAll('[data-session-card]').length, 3);
    const firstCard = root.querySelector('[data-session-card="s-dec"]');
    assert.ok(firstCard.querySelector('.session-card-head .session-card-date'));
    assert.ok(firstCard.querySelector('.session-card-head .session-card-games'));

    // 4. 「自分のみ」チェックボックスONで自分が参加した2対局のみに絞り込まれる
    selfOnlyCheckbox.checked = true;
    selfOnlyCheckbox.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.deepEqual(
      root.querySelectorAll('[data-session-card]').map((el) => el.dataset.sessionCard),
      ['s-dec', 's-nov']
    );
    assert.match(root.querySelector('[data-session-list-filter-meta]').textContent, /2 \/ 3件/);

    // 5. 「フィルター」ボタンでモーダルが開き、メンバー名＋日付＋ルールで絞り込みできる
    root.querySelector('[data-action="open-session-list-filter"]').click();
    const filterForm = modalRoot.querySelector('form[data-modal-form="session-list-filter"]');
    assert.ok(filterForm);
    filterForm.querySelector('#session-filter-member-input').value = '黒瀬';
    filterForm.querySelector('#session-filter-rule-input').value = 'rule-mleague';
    filterForm.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.deepEqual(
      root.querySelectorAll('[data-session-card]').map((el) => el.dataset.sessionCard),
      ['s-nov']
    );
    assert.equal(
      root.querySelector('[data-action="open-session-list-filter"]').textContent.trim(),
      'フィルター(2)'
    );

    // 6. フィルターモーダルで期間指定の開始日>終了日逆転時はエラー通知してモーダルを維持する
    root.querySelector('[data-action="open-session-list-filter"]').click();
    const filterForm2 = modalRoot.querySelector('form[data-modal-form="session-list-filter"]');
    const periodSel = filterForm2.querySelector('#session-filter-period-input');
    periodSel.value = 'custom';
    periodSel.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    const filterForm2Reloaded = modalRoot.querySelector('form[data-modal-form="session-list-filter"]');
    filterForm2Reloaded.querySelector('#session-filter-start-date').value = '2026-12-31';
    filterForm2Reloaded.querySelector('#session-filter-end-date').value = '2026-12-01';
    filterForm2Reloaded.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true }));
    assert.ok(modalRoot.querySelector('form[data-modal-form="session-list-filter"]'));
    assert.match(toastRoot.textContent, /開始日/);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 7. 対局一覧のフィルター状態と通算成績画面（00600）のフィルター状態の双方向独立性
    root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelector('[data-stats-filter-error]'), null);
    assert.equal(root.querySelector('[data-action="open-stats-filter"]').textContent.trim(), 'フィルター');
    root.querySelector('[data-action="open-stats-filter"]').click();
    const statsPeriod = modalRoot.querySelector('#stats-filter-period');
    statsPeriod.value = 'thisMonth';
    statsPeriod.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(root.querySelector('[data-action="open-stats-filter"]').textContent.trim(), 'フィルター(1)');
    root.querySelector('[data-action="reset-stats-filter"]').click();
    assert.equal(root.querySelector('[data-action="open-stats-filter"]').textContent.trim(), 'フィルター');

    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(root.querySelector('#session-list-self-only').checked, true);
    assert.equal(root.querySelectorAll('[data-session-card]').length, 1);

    // 8. 絞り込み解除で全3件に戻る
    root.querySelector('[data-action="reset-session-list-filter"]').click();
    assert.equal(root.querySelector('#session-list-self-only').checked, false);
    assert.equal(root.querySelector('[data-action="open-session-list-filter"]').textContent.trim(), 'フィルター');
    assert.equal(root.querySelectorAll('[data-session-card]').length, 3);

    // 9. 自分未設定時は「自分のみ」チェックボックスが非活性になり、0件空状態に旧ボタン表記が残らない
    const { root: unsetRoot } = mountTestApp(
      (store) => {
        store.initializeEmpty({ confirmed: true });
        store.addPlayer({ id: 'p1', name: '祥吾' });
      },
      { referenceDate: '2026-12-31' }
    );
    assert.equal(unsetRoot.querySelector('#session-list-self-only').disabled, true);
    assert.equal(unsetRoot.querySelector('#session-list-self-only').checked, false);
    assert.equal(unsetRoot.textContent.includes('＋ 新規対局'), false);
    assert.match(unsetRoot.textContent, /右下の「＋」ボタンから対局を作成してください/);
  });

  it('新規対局モーダルの下部固定フッター、ルール調整別モーダル（4項目調整・適用・初期値復帰・ベース変更リセット）、およびメンバー選択別モーダルを検証する', () => {
    let initialRuleCount = 0;
    const { root, modalRoot, toastRoot, storage, doc } = mountTestApp(
      (store) => {
        store.initializeEmpty({ confirmed: true });
        for (const [id, name] of [
          ['p1', '祥吾'],
          ['p2', 'ふじ'],
          ['p3', '亀井'],
          ['p4', 'ぜに'],
          ['p5', '黒瀬'],
        ]) {
          store.addPlayer({ id, name });
        }
        store.setSelfPlayer('p1');
        initialRuleCount = store.rules().count();
      },
      { referenceDate: '2026-12-31' }
    );

    // 1. 新規対局モーダルは固定フッター（modal-panel-sticky + modal-sticky-footer）と別モーダル導線を持つ
    root.querySelector('[data-action="open-new-session"]').click();
    assert.ok(modalRoot.querySelector('.modal-panel.modal-panel-sticky'));
    assert.ok(modalRoot.querySelector('.modal-sticky-footer button[type="submit"]'));
    assert.equal(modalRoot.querySelector('[data-session-rule-adjusted]'), null);
    assert.equal(modalRoot.querySelector('[data-session-member-search]'), null);

    // 2. ルール調整サブモーダルで焼き鳥・飛び賞・同点処理・100点まで使うを設定して適用する
    modalRoot.querySelector('[data-action="open-session-rule-adjust"]').click();
    assert.ok(modalRoot.querySelector('form[data-modal-form="session-rule-adjust"]'));
    modalRoot.querySelector('[data-action="set-adjust-yakitori"][data-yakitori-preset="20"]').click();
    modalRoot.querySelector('[data-action="set-adjust-tobi"][data-tobi-preset="20"]').click();
    modalRoot.querySelector('[data-action="set-adjust-tie"][data-tie-rule="seat"]').click();
    modalRoot.querySelector('[data-action="set-adjust-rounding-unit"][data-rounding-unit="100"]').click();
    // 100点まで選択時は端数丸め方式の行が非表示になる
    assert.equal(modalRoot.querySelector('[data-action="set-adjust-rounding-method"]'), null);
    modalRoot.querySelector('form[data-modal-form="session-rule-adjust"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );

    // 親の新規対局モーダルへ復帰し、「調整あり」と4項目要約が表示される
    assert.ok(modalRoot.querySelector('form[data-modal-form="session"]'));
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));
    const summaryText = modalRoot.querySelector('[data-session-rule-summary]').textContent;
    assert.match(summaryText, /焼鳥:20pt/);
    assert.match(summaryText, /飛賞:20pt/);
    assert.match(summaryText, /同点:席順優先/);
    assert.match(summaryText, /100点まで/);

    // 3. ベース計算ルールを変更すると調整がリセットされ、再調整→Escape復帰・メンバー選択Enterエラー通知を検証する
    const ruleSelect = modalRoot.querySelector('#session-rule-input');
    ruleSelect.value = 'rule-mleague';
    ruleSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(modalRoot.querySelector('[data-session-rule-adjusted]'), null);
    ruleSelect.value = 'rule-one-three';
    ruleSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('[data-action="open-session-rule-adjust"]').click();
    modalRoot.querySelector('[data-action="set-adjust-yakitori"][data-yakitori-preset="20"]').click();
    modalRoot.querySelector('[data-action="set-adjust-tobi"][data-tobi-preset="20"]').click();
    modalRoot.querySelector('[data-action="set-adjust-tie"][data-tie-rule="seat"]').click();
    modalRoot.querySelector('[data-action="set-adjust-rounding-unit"][data-rounding-unit="100"]').click();
    modalRoot.querySelector('form[data-modal-form="session-rule-adjust"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));

    // サブモーダルで Escape キーを押すと全体閉鎖ではなく親の新規対局モーダルへ1段階復帰する
    modalRoot.querySelector('[data-action="open-session-rule-adjust"]').click();
    assert.ok(modalRoot.querySelector('form[data-modal-form="session-rule-adjust"]'));
    doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(modalRoot.querySelector('form[data-modal-form="session"]'));

    // メンバー選択サブモーダルで5人目追加・17文字Enter入力の例外捕捉トースト通知・キャンセル破棄を検証する
    modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    modalRoot.querySelector('[data-action="toggle-modal-player"][data-player-id="p5"]').click();
    assert.equal(modalRoot.querySelector('[data-picker-apply-btn]').textContent, '決定（5人）');
    const pickerSearch = modalRoot.querySelector('[data-session-member-search]');
    pickerSearch.value = 'あいうえおかきくけこさしすせそたち';
    const invalidEnter = new FakeEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    pickerSearch.dispatchEvent(invalidEnter);
    assert.equal(invalidEnter.defaultPrevented, true);
    assert.match(toastRoot.textContent, /16文字以下/);
    // キャンセルで親モーダルへ戻ると4人のまま
    modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.ok(modalRoot.querySelector('form[data-modal-form="session"]'));
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（4人）');

    // 4. 対局を作成するとルール台帳を増やさず 00100 ヘッダーに「（調整あり）」が表示され、調整済みルールが保存される
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(root.querySelector('.session-header-sub').textContent, /4麻10-30\(トビあり・焼鳥なし\)（調整あり）/);
    const saved = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    assert.equal(saved.rules.length, initialRuleCount);
    assert.deepEqual(saved.sessions[0].ruleAdjustment, {
      roundingUnit: 100,
      roundingMethod: 'none',
      tieRule: 'seat',
      tobiEnabled: true,
      tobiBonus: 20,
      hakoshita: true,
      yakitoriEnabled: true,
      yakitoriPenalty: 20,
      yakitoriMode: 'top',
    });

    // 5. 対局一覧へ戻って次の「＋ 新規対局」を開くと直近のルール調整が初期引き継ぎされる
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-new-session"]').click();
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));
    assert.match(modalRoot.querySelector('[data-session-rule-summary]').textContent, /焼鳥:20pt/);
    assert.match(modalRoot.querySelector('[data-session-rule-summary]').textContent, /100点まで/);

    // 5b. 直近対局としてポイント入力セッションを作成した後、
    //     (a) 0半荘ポイント入力対局の対局設定モーダルで「素点入力」へ切り替えたとき、
    //     (b) 対局一覧から次の新規対局を開き「素点入力」へ切り替えたとき、
    //     いずれも過去最新素点入力対局の ruleAdjustment が初期引き継ぎされること
    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').click();
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(root.querySelector('.session-header-sub').textContent, '0半荘 / ポイント入力');

    // (a) 0半荘ポイント入力対局の対局設定モーダル: point -> raw 切替で ruleAdjustment が引き継がれる
    root.querySelector('[data-action="open-edit-session"]').click();
    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]').click();
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));
    assert.match(modalRoot.querySelector('[data-session-rule-summary]').textContent, /焼鳥:20pt/);
    assert.match(modalRoot.querySelector('[data-session-rule-summary]').textContent, /100点まで/);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // (b) 対局一覧から次の新規対局を開く（直近がポイント入力）: point -> raw 切替で ruleAdjustment が引き継がれる
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').getAttribute('aria-pressed'),
      'true'
    );
    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]').click();
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));
    assert.match(modalRoot.querySelector('[data-session-rule-summary]').textContent, /焼鳥:20pt/);
    assert.match(modalRoot.querySelector('[data-session-rule-summary]').textContent, /100点まで/);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 先ほど作成した調整あり素点入力対局（2番目のカード）を開き直す
    root.querySelectorAll('[data-session-card] [data-action="open-session"]')[1].click();

    // 6. 対局設定モーダルからルール調整を開き「初期値に戻す」で調整解除できる
    root.querySelector('[data-action="open-edit-session"]').click();
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));
    modalRoot.querySelector('[data-action="open-session-rule-adjust"]').click();
    modalRoot.querySelector('[data-action="reset-rule-adjust"]').click();
    modalRoot.querySelector('form[data-modal-form="session-rule-adjust"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[data-session-rule-adjusted]'), null);
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(root.querySelector('.session-header-sub').textContent, '0半荘 / 4麻10-30(トビあり・焼鳥なし)');

    // 7. 縦長モーダル（計算ルール編集・ユーザ変更）の固定ヘッダー＆固定フッター構成を検証
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    root.querySelector('[data-action="open-new-rule"]').click();
    assert.ok(modalRoot.querySelector('.modal-panel.modal-panel-sticky'));
    assert.ok(modalRoot.querySelector('form[data-modal-form="rule"].modal-sticky-form'));
    assert.ok(modalRoot.querySelector('.modal-sticky-header'));
    assert.ok(modalRoot.querySelector('.modal-scroll-body'));
    assert.ok(modalRoot.querySelector('.modal-sticky-footer button[type="submit"]'));
    modalRoot.querySelector('[data-action="close-modal"]').click();

    root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    root.querySelector('[data-action="open-career-user-modal"]').click();
    assert.ok(modalRoot.querySelector('.modal-panel.modal-panel-sticky'));
    assert.ok(modalRoot.querySelector('.modal-sticky-header'));
    assert.ok(modalRoot.querySelector('.modal-scroll-body [data-career-user-list]'));
    assert.ok(modalRoot.querySelector('.modal-sticky-footer [data-action="close-modal"]'));
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 8. CSS定量基準: 1行ヘッダー・横並びツールバー・固定フッターモーダル・高密度カード・調整ボタンの44px以上タップ領域と8px間隔を確認
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /html,\s*body\s*\{[^}]*overflow-x:\s*clip;/s);
    assert.match(cssSource, /\.app-shell\s*\{[^}]*padding-bottom:\s*calc\(80px\s*\+/s);
    assert.match(cssSource, /\.app-shell\.has-fixed-header\s*\{[^}]*padding-top:\s*calc\(71px\s*\+/s);
    assert.match(cssSource, /\.app-header-fixed\s*\{[^}]*position:\s*fixed;[^}]*top:\s*0;[^}]*left:\s*0;[^}]*right:\s*0;/s);
    assert.match(cssSource, /\.app-header-fixed\s+\.header-top\s*\{[^}]*flex-wrap:\s*nowrap;/s);
    const definedCssVars = new Set([...cssSource.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const usedCssVars = [...cssSource.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]);
    const missingCssVars = [...new Set(usedCssVars.filter((v) => !definedCssVars.has(v)))];
    assert.deepEqual(missingCssVars, [], 'styles.css 内で参照する全CSSカスタムプロパティが定義済みであること');
    assert.match(cssSource, /\.header-first-tier-row\s*\{[^}]*flex-wrap:\s*nowrap;/s);
    assert.match(
      cssSource,
      /\.nav-tabs\.first-tier-nav\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);[^}]*gap:\s*8px;[^}]*flex:\s*0\s+1\s+auto;/s
    );
    assert.match(
      cssSource,
      /\.first-tier-nav\s+\.first-tier-nav-btn\s*\{[^}]*width:\s*100%;[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;[^}]*font-size:\s*14px;/s
    );
    assert.match(cssSource, /\[data-ledger-panel\]\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*gap:\s*10px;/s);
    assert.match(cssSource, /\.session-list-toolbar\s*\{[^}]*gap:\s*8px;/s);
    assert.match(
      cssSource,
      /\.session-list-toolbar\s+\.session-toolbar-filter-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;[^}]*padding:\s*6px\s+8px;[^}]*background:\s*var\(--surface\);[^}]*font-size:\s*13px;/s
    );
    assert.match(
      cssSource,
      /\.session-list-share-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;[^}]*padding:\s*6px\s+8px;[^}]*font-size:\s*13px;[^}]*white-space:\s*nowrap;/s
    );
    assert.match(cssSource, /\.session-fab-btn\s*\{[^}]*position:\s*fixed;[^}]*width:\s*52px;[^}]*height:\s*52px;[^}]*border-radius:\s*50%;/s);
    assert.match(cssSource, /\.app-shell\.has-session-fab\s+\.scroll-top-btn\s*\{[^}]*left:\s*calc\(16px/s);
    assert.match(cssSource, /\.stats-toolbar\s*\{[^}]*gap:\s*8px;/s);
    assert.match(cssSource, /\.stats-toolbar\s+\.stats-user-btn\s*\{[^}]*min-height:\s*44px;/s);
    assert.match(cssSource, /\.stats-user-name\s*\{[^}]*font-weight:\s*600;/s);
    assert.match(cssSource, /\.stats-toolbar-summary\s*\{[^}]*font-weight:\s*500;/s);
    assert.match(
      cssSource,
      /\.stats-toolbar\s+\.session-toolbar-filter-btn\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;[^}]*background:\s*var\(--surface\);/s
    );
    assert.match(cssSource, /\.session-self-only-toggle\s*\{[^}]*min-height:\s*44px;[^}]*min-width:\s*44px;/s);
    assert.match(cssSource, /\.card\.session-card\s*\{[^}]*padding:\s*0;[^}]*gap:\s*0;/s);
    assert.match(cssSource, /\.modal-panel-sticky\s*\{[^}]*overflow:\s*hidden;/s);
    assert.match(cssSource, /\.modal-scroll-body\s*\{[^}]*overflow-y:\s*auto;/s);
    const stickyFooterMatch = cssSource.match(/\.modal-sticky-footer\s*\{([^}]*)\}/s);
    assert.ok(stickyFooterMatch);
    assert.match(stickyFooterMatch[1], /flex-shrink:\s*0;/);
    assert.doesNotMatch(stickyFooterMatch[1], /safe-area-inset-bottom/);
    assert.match(cssSource, /\.adjust-choice-btn\s*\{[^}]*min-height:\s*44px;[^}]*padding:\s*8px\s+4px;/s);
    assert.match(cssSource, /\.adjust-choice-row\s+\.adjust-choice-btn\s*\{[^}]*width:\s*100%;[^}]*overflow:\s*hidden;/s);
    assert.match(cssSource, /\.session-card-list\s*\{[^}]*gap:\s*8px;/s);
    assert.match(cssSource, /\.session-card-body\s*\{[^}]*padding:\s*8px\s+12px;[^}]*gap:\s*6px;/s);
    assert.match(cssSource, /\.session-self-metrics\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*auto\s+minmax\(0,\s*1fr\)\s+12px;[^}]*row-gap:\s*4px;[^}]*margin-top:\s*6px;/s);
    assert.match(cssSource, /\.session-self-unit\s*\{[^}]*font-size:\s*11px;[^}]*font-weight:\s*400;/s);
    assert.match(cssSource, /\.session-self-ranks\s*\{[^}]*column-gap:\s*5px;[^}]*row-gap:\s*3px;/s);
    assert.match(cssSource, /\.session-card-date\s*\{[^}]*font-size:\s*13px;[^}]*font-weight:\s*500;/s);
    assert.match(cssSource, /\.session-card-members\s*\{[^}]*font-size:\s*14px;[^}]*font-weight:\s*500;/s);
    assert.match(cssSource, /\.session-self-value\s*\{[^}]*font-size:\s*17px;[^}]*font-weight:\s*600;/s);
    assert.match(cssSource, /\.session-self-value-balance\s*\{[^}]*font-size:\s*19px;[^}]*font-weight:\s*700;/s);
    assert.match(cssSource, /\.session-rank-count\s*\{[^}]*font-size:\s*14px;[^}]*font-weight:\s*400;/s);
  });
});


describe('UI検証: Phase 1 クラウドクライアント基礎・00400アカウントタブ・初回統合選択・5段階削除・承認待ちバッジ・プライバシー案内 (RULE-00400-008/009 / RULE-CLD-001〜005 / SCN-MJA-017)', () => {
  /**
   * テスト用の HTTP JSON 応答オブジェクトを生成する。
   * @param {number} status HTTP ステータスコード
   * @param {object} body JSON ボディ
   * @returns {{ ok: boolean, status: number, text: () => Promise<string> }} 擬似 Response
   */
  function createJsonResponse(status, body) {
    return {
      ok: status >= 200 && status < 300,
      status,
      async text() {
        return JSON.stringify(body);
      },
    };
  }

  it('CloudSyncClient の file: 環境通信遮断・トークン保管分離・401時1回リフレッシュ・initial-upload/bootstrap相互変換を検証する', async () => {
    // 1. file: プロトコル実行時は一切の外部 fetch を呼ばず明示エラーで停止する (RULE-CLD-001)
    let fileFetchCount = 0;
    const fileTokenStorage = new MemoryStorage();
    fileTokenStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-should-not-be-used');
    const fileClient = new CloudSyncClient({
      location: { protocol: 'file:' },
      tokenStorage: fileTokenStorage,
      fetch: async () => {
        fileFetchCount += 1;
        return createJsonResponse(200, {});
      },
    });
    assert.equal(fileClient.isFileProtocol(), true);
    assert.equal(fileClient.isCloudAvailable(), false);
    assert.equal(fileClient.hasStoredRefreshToken(), false);
    assert.deepEqual(await fileClient.restoreSession(), {
      restored: false,
      reason: 'file-protocol',
    });
    await assert.rejects(() => fileClient.healthCheck(), /file: 環境/);
    await assert.rejects(() => fileClient.requestOtp('user@example.com'), /file: 環境/);
    await assert.rejects(
      () => fileClient.verifyOtp({ challengeId: 'ch1', code: '123456' }),
      /file: 環境/
    );
    await assert.rejects(() => fileClient.obtainAppleCredentials(), /file: 環境/);
    await assert.rejects(() => fileClient.getAccount(), /file: 環境/);
    await assert.rejects(() => fileClient.getBootstrap(), /file: 環境/);
    assert.equal(fileFetchCount, 0);

    // 2. Access Token はメモリ保持のみ・Refresh Token のみストレージ保管・401時1回リフレッシュ試行（getAccount と logout の新トークン送信含む）
    const tokenStorage = new MemoryStorage();
    const calls = [];
    let accountCallCount = 0;
    let logoutCallCount = 0;
    const mockFetch = async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      const authHeader = init.headers?.Authorization ?? null;
      calls.push({ url, method: init.method, authHeader, body });

      if (url === 'https://api.janbo.test/api/v1/auth/otp/verify') {
        return createJsonResponse(200, {
          accessToken: 'at-1',
          accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
          refreshToken: 'rt-1',
          refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
          isNewUser: false,
          user: {
            userId: 'u-1',
            friendCode: 'ABCD1234',
            displayName: '山田',
            userStatus: 'ACTIVE',
          },
        });
      }
      if (url === 'https://api.janbo.test/api/v1/account' && init.method === 'GET') {
        accountCallCount += 1;
        if (accountCallCount === 1) {
          assert.equal(authHeader, 'Bearer at-1');
          return createJsonResponse(401, {
            error: { code: 'TOKEN_EXPIRED', message: 'トークンの有効期限が切れています。' },
          });
        }
        assert.equal(authHeader, 'Bearer at-2');
        return createJsonResponse(200, {
          user: {
            userId: 'u-1',
            friendCode: 'ABCD1234',
            displayName: '山田',
            userStatus: 'ACTIVE',
            registeredDatetime: '2026-06-01T00:00:00.000Z',
            lockVersion: 2,
          },
          authProviders: [
            {
              authProviderType: 'EMAIL_OTP',
              emailAddress: 'yamada@example.com',
              linkedDatetime: '2026-06-01T00:00:00.000Z',
            },
          ],
        });
      }
      if (url === 'https://api.janbo.test/api/v1/auth/refresh') {
        if (body.refreshToken === 'rt-1') {
          return createJsonResponse(200, {
            accessToken: 'at-2',
            accessTokenExpiresAt: '2026-07-01T00:30:00.000Z',
            refreshToken: 'rt-2',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: {
              userId: 'u-1',
              friendCode: 'ABCD1234',
              displayName: '山田',
              userStatus: 'ACTIVE',
            },
          });
        }
        if (body.refreshToken === 'rt-2') {
          return createJsonResponse(200, {
            accessToken: 'at-3',
            accessTokenExpiresAt: '2026-07-01T00:45:00.000Z',
            refreshToken: 'rt-3',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: {
              userId: 'u-1',
              friendCode: 'ABCD1234',
              displayName: '山田',
              userStatus: 'ACTIVE',
            },
          });
        }
        return createJsonResponse(401, {
          error: { code: 'REFRESH_TOKEN_REUSED', message: 'トークン再利用を検知しました。' },
        });
      }
      if (url === 'https://api.janbo.test/api/v1/auth/logout') {
        logoutCallCount += 1;
        if (logoutCallCount === 1) {
          assert.equal(authHeader, 'Bearer at-2');
          assert.equal(body.refreshToken, 'rt-2');
          return createJsonResponse(401, {
            error: { code: 'TOKEN_EXPIRED', message: '期限切れ' },
          });
        }
        // リフレッシュ後はローテーションされた新 refreshToken（rt-3）で再送されること
        assert.equal(authHeader, 'Bearer at-3');
        assert.equal(body.refreshToken, 'rt-3');
        return createJsonResponse(200, { loggedOut: true });
      }
      throw new Error(`未想定のAPI呼出: ${init.method} ${url}`);
    };

    const client = new CloudSyncClient({
      apiBaseUrl: 'https://api.janbo.test/',
      location: { protocol: 'https:' },
      tokenStorage,
      fetch: mockFetch,
      deviceName: 'Test Browser',
    });

    await client.verifyOtp({ challengeId: 'ch-login', code: '123456' });
    assert.equal(client.accessToken(), 'at-1');
    assert.equal(tokenStorage.getItem('janbo_auto_cloud_refresh_token_v1'), 'rt-1');
    // Access Token がストレージへ一切保存されていないこと
    assert.equal(JSON.stringify(tokenStorage.getItem('janbo_auto_cloud_refresh_token_v1')).includes('at-1'), false);

    // 401 → 1回リフレッシュ(rt-1→rt-2) → 新 Access Token(at-2) で getAccount 再試行成功
    const account = await client.getAccount();
    assert.equal(account.user.lockVersion, 2);
    assert.equal(client.accessToken(), 'at-2');
    assert.equal(tokenStorage.getItem('janbo_auto_cloud_refresh_token_v1'), 'rt-2');

    // logout 時も 401 → 1回リフレッシュ(rt-2→rt-3) → 新 refreshToken(rt-3) で再試行し、完了後ストレージから削除
    const logoutOutcome = await client.logout();
    assert.deepEqual(logoutOutcome, { loggedOut: true });
    assert.equal(client.isAuthenticated(), false);
    assert.equal(client.accessToken(), null);
    assert.equal(tokenStorage.getItem('janbo_auto_cloud_refresh_token_v1'), null);

    // 3. ローカルストア ⇔ initial-upload / bootstrap 変換（raw + ruleAdjustment + point + tenth単位 + WITHDRAWN枠 + 空クラウド）
    const localStore = new JanboStore({ storage: new MemoryStorage() });
    seedFivePlayersWithSelf(localStore);
    const rawSession = localStore.createSession({
      id: 'sess-raw-1',
      date: '2026-06-20',
      memo: 'セット対局',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      ruleAdjustment: { tieRule: 'seat' },
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    localStore.addHalfGame(rawSession.id(), {
      id: 'g-raw-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000, bustedBy: null, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, bustedBy: null, yakitori: false },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000, bustedBy: null, yakitori: false },
      ],
    });
    const ptSession = localStore.createSession({
      id: 'sess-pt-1',
      date: '2026-06-21',
      memo: 'ポイント戦',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 100,
      chipPrice: 0,
    });
    localStore.addHalfGame(ptSession.id(), {
      id: 'g-pt-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: null, directPoint: 25.5, bustedBy: null, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: null, directPoint: 5.5, bustedBy: null, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: null, directPoint: -10.5, bustedBy: null, yakitori: false },
        { playerId: 'p4', seatOrder: 3, rawScore: null, directPoint: -20.5, bustedBy: null, yakitori: false },
      ],
    });

    assert.equal(client.hasLocalUserData(localStore), true);
    const emptyStore = new JanboStore({ storage: new MemoryStorage() });
    emptyStore.initializeEmpty({ confirmed: true });
    assert.equal(client.hasLocalUserData(emptyStore), false);

    const uploadPayload = client.buildInitialUploadPayload(localStore, 'mut-fixed-1');
    assert.equal(uploadPayload.mutationId, 'mut-fixed-1');
    assert.equal(uploadPayload.selfPlayerId, 'p1');
    assert.equal(uploadPayload.players.length, 5);
    assert.equal(uploadPayload.rules.length, 8);
    assert.equal(uploadPayload.sessions.length, 2);
    const uploadedRaw = uploadPayload.sessions.find((s) => s.id === 'sess-raw-1');
    const uploadedPt = uploadPayload.sessions.find((s) => s.id === 'sess-pt-1');
    assert.deepEqual(uploadedRaw.ruleAdjustment, { tieRule: 'seat' });
    assert.equal('directPoint' in uploadedRaw.games[0].entries[0], false);
    assert.equal(uploadedPt.ruleId, null);
    assert.equal(uploadedPt.ruleAdjustment, null);
    assert.equal('rawScore' in uploadedPt.games[0].entries[0], false);
    assert.equal(uploadedPt.games[0].entries[0].directPoint, 25.5);

    // bootstrap → JanboStore 復元（tenth単位・凍結ルール差分・WITHDRAWN枠を含む）
    const bootstrapPayload = {
      account: {
        user: {
          userId: 'u-1',
          friendCode: 'ABCD1234',
          displayName: 'クラウド山田',
          userStatus: 'ACTIVE',
          registeredDatetime: '2026-06-01T00:00:00.000Z',
          lockVersion: 1,
        },
        authProviders: [],
      },
      guests: [
        { guestPlayerId: 'g-2', playerName: 'クラウド佐藤', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
        { guestPlayerId: 'g-3', playerName: 'クラウド鈴木', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [
        {
          scoringRuleId: 'r-cloud-1',
          ruleName: 'クラウドルール',
          gameFormatType: 'FOUR_PLAYER',
          isPreset: false,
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
          displayOrder: 0,
          lockVersion: 1,
        },
      ],
      sessions: [
        {
          gameSessionId: 'cs-1',
          gameDate: '2026-06-22',
          gameFormatType: 'FOUR_PLAYER',
          venueName: null,
          inputModeType: 'raw',
          scoringRuleId: 'r-cloud-1',
          appliedRule: {
            ruleName: 'クラウドルール',
            startScoreAmount: 25000,
            returnScoreAmount: 30000,
            uma1stTenth: 300,
            uma2ndTenth: 100,
            uma3rdTenth: -100,
            uma4thTenth: -300,
            roundingUnitAmount: 1000,
            roundingMethodType: 'goshya',
            tieRuleType: 'seat',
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
          memoText: '共有対局',
          shareScopeType: 'SHARED',
          sessionStatus: 'ACTIVE',
          createdUserId: 'u-1',
          lockVersion: 1,
          participants: [
            { slotNo: 1, participantType: 'USER', userId: 'u-1', ownerUserId: null, guestPlayerId: null, displayName: 'クラウド山田', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 2, participantType: 'GUEST', userId: null, ownerUserId: 'u-1', guestPlayerId: 'g-2', displayName: 'クラウド佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-1', guestPlayerId: 'g-3', displayName: 'クラウド鈴木', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 4, participantType: 'WITHDRAWN', userId: null, ownerUserId: null, guestPlayerId: null, displayName: '退会済高橋', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          ],
          halfGames: [
            {
              halfGameNo: 1,
              halfGameId: 'chg-1',
              lockVersion: 1,
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: 35000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: 25000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: 20000, directPointTenth: null, tobiTargetSlotNo: null, yakitori: false },
              ],
            },
          ],
          settledTransfers: [],
          publicShare: null,
        },
      ],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const restoredJson = client.buildLocalStoreJsonFromBootstrap(bootstrapPayload);
    const restoredStore = new JanboStore({ storage: new MemoryStorage() });
    restoredStore.importJson(restoredJson, { confirmed: true });
    assert.equal(restoredStore.selfPlayerId(), 'u-1');
    assert.equal(restoredStore.players().count(), 4);
    assert.equal(restoredStore.sessions().count(), 1);
    assert.equal(restoredStore.sessions().getById('cs-1').hasRuleAdjustment(), true);
  });

  it('00400アカウントタブのfile:遮断・メールOTPログイン・初回ローカルデータ統合2択（アップロード失敗保護/成功/クラウド上書き確認）・ローカル空時自動bootstrapを検証する', async () => {
    // 1. file: 環境の「アカウント」タブはオフライン専用案内のみを表示し、ログインフォームを配置しない (RULE-CLD-001)
    const fileEnv = mountTestApp(seedFivePlayersWithSelf, {
      location: { protocol: 'file:' },
      fetch: async () => {
        throw new Error('file: 環境で外部通信が呼ばれてはならない');
      },
    });
    fileEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    fileEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    assert.ok(fileEnv.root.querySelector('[data-account-file-offline]'));
    assert.equal(fileEnv.root.querySelector('form[data-form="account-otp-request"]'), null);
    assert.equal(fileEnv.root.querySelector('[data-action="account-apple-login"]'), null);

    // 2. ローカルデータありの状態でメール OTP ログイン → 初回統合選択モーダル表示 → アップロード失敗時保護 → 成功統合
    let failInitialUploadOnce = true;
    let uploadedPayloadCaptured = null;
    const authFetch = async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      if (url === '/api/v1/auth/otp/request') {
        assert.equal(body.email, 'yamada@example.com');
        return createJsonResponse(202, {
          challengeId: 'ch-100',
          expiresAt: '2026-07-01T00:10:00.000Z',
        });
      }
      if (url === '/api/v1/auth/otp/verify') {
        assert.equal(body.challengeId, 'ch-100');
        assert.equal(body.code, '654321');
        return createJsonResponse(200, {
          accessToken: 'at-otp-1',
          accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
          refreshToken: 'rt-otp-1',
          refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
          isNewUser: true,
          user: {
            userId: 'u-otp-1',
            friendCode: 'JANBO123',
            displayName: '山田',
            userStatus: 'ACTIVE',
          },
        });
      }
      if (url === '/api/v1/account' && init.method === 'GET') {
        return createJsonResponse(200, {
          user: {
            userId: 'u-otp-1',
            friendCode: 'JANBO123',
            displayName: '山田',
            userStatus: 'ACTIVE',
            registeredDatetime: '2026-06-01T00:00:00.000Z',
            lockVersion: 1,
          },
          authProviders: [
            {
              authProviderType: 'EMAIL_OTP',
              emailAddress: 'yamada@example.com',
              linkedDatetime: '2026-06-01T00:00:00.000Z',
            },
          ],
        });
      }
      if (url === '/api/v1/sync/initial-upload') {
        if (failInitialUploadOnce) {
          failInitialUploadOnce = false;
          return createJsonResponse(503, {
            error: { code: 'SERVICE_UNAVAILABLE', message: 'クラウドが一時的に利用できません。' },
          });
        }
        uploadedPayloadCaptured = body;
        return createJsonResponse(200, {
          mutationId: body.mutationId,
          uploaded: {
            guestCount: 4,
            ruleCount: 5,
            sessionCount: 1,
            halfGameCount: 0,
          },
        });
      }
      if (url === '/api/v1/sync/bootstrap') {
        return createJsonResponse(200, {
          account: {
            user: {
              userId: 'u-otp-1',
              friendCode: 'JANBO123',
              displayName: '山田',
              userStatus: 'ACTIVE',
              registeredDatetime: '2026-06-01T00:00:00.000Z',
              lockVersion: 1,
            },
            authProviders: [
              {
                authProviderType: 'EMAIL_OTP',
                emailAddress: 'yamada@example.com',
                linkedDatetime: '2026-06-01T00:00:00.000Z',
              },
            ],
          },
          guests: [
            { guestPlayerId: 'p2', playerName: '佐藤', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            { guestPlayerId: 'p3', playerName: '鈴木', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            { guestPlayerId: 'p4', playerName: '高橋', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            { guestPlayerId: 'p5', playerName: '田中', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
          ],
          rules: [],
          sessions: [],
          friends: [],
          guestClaims: [],
          pendingApprovalCount: 0,
        });
      }
      throw new Error(`未想定API: ${init.method} ${url}`);
    };

    const uploadEnv = mountTestApp(
      (store) => {
        seedFivePlayersWithSelf(store);
        store.createSession({
          id: 'local-s1',
          date: '2026-06-25',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 100,
        });
      },
      { location: { protocol: 'https:' }, fetch: authFetch }
    );
    uploadEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    uploadEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();

    uploadEnv.root.querySelector('#account-otp-email').value = 'yamada@example.com';
    uploadEnv.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await uploadEnv.app.lastCloudActionResult();
    assert.ok(uploadEnv.root.querySelector('[data-account-otp-sent]'));

    uploadEnv.root.querySelector('#account-otp-code').value = '654321';
    uploadEnv.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await uploadEnv.app.lastCloudActionResult();

    // ローカルデータ存在時は自動上書きせず初回統合選択モーダルが表示され、端末内・クラウド双方の件数とクラウド0件警告を明示する (RULE-CLD-003)
    assert.equal(uploadEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '初回クラウド同期の選択');
    assert.match(
      uploadEnv.modalRoot.querySelector('[data-initial-sync-local-summary]').textContent,
      /対局 1件・プレイヤー 5人・計算ルール 10件/
    );
    assert.match(
      uploadEnv.modalRoot.querySelector('[data-initial-sync-cloud-summary]').textContent,
      /対局 0件・ゲスト 4人・計算ルール 0件/
    );
    assert.match(
      uploadEnv.modalRoot.querySelector('[data-initial-sync-cloud-empty-warning]').textContent,
      /クラウド側の対局データは 0件 です。クラウド側のデータで上書きすると、端末内の対局 1件 が消去されます。/
    );
    assert.ok(uploadEnv.modalRoot.querySelector('[data-action="cloud-initial-upload"]'));
    assert.ok(uploadEnv.modalRoot.querySelector('[data-action="cloud-initial-download-confirm"]'));

    // アップロード通信失敗時は既存ローカルデータを破棄せずモーダル内エラーで停止する
    uploadEnv.modalRoot.querySelector('[data-action="cloud-initial-upload"]').click();
    await uploadEnv.app.lastCloudActionResult();
    assert.match(
      uploadEnv.modalRoot.querySelector('[data-cloud-sync-modal-error]').textContent,
      /クラウドが一時的に利用できません/
    );
    const preservedState = JSON.parse(uploadEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(preservedState.sessions.length, 1);

    // 再試行でアップロード成功しモーダルが閉じる
    uploadEnv.modalRoot.querySelector('[data-action="cloud-initial-upload"]').click();
    await uploadEnv.app.lastCloudActionResult();
    assert.equal(uploadEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(uploadedPayloadCaptured.sessions.length, 1);
    assert.equal(uploadedPayloadCaptured.selfPlayerId, 'p1');
    assert.equal(uploadEnv.root.querySelector('[data-account-friend-code]').textContent, 'JANBO123');

    // 3. 2択の「クラウド側のデータのみ読み込む」は上書き確認ステップを経てローカルを上書きする
    const downloadEnv = mountTestApp(
      (store) => {
        seedFivePlayersWithSelf(store);
      },
      {
        location: { protocol: 'https:' },
        fetch: async (url, init) => {
          if (url === '/api/v1/auth/otp/request') {
            return createJsonResponse(202, { challengeId: 'ch-dl', expiresAt: '2026-07-01T00:10:00.000Z' });
          }
          if (url === '/api/v1/auth/otp/verify') {
            return createJsonResponse(200, {
              accessToken: 'at-dl',
              accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
              refreshToken: 'rt-dl',
              refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
              user: { userId: 'u-dl', friendCode: 'DLCD5678', displayName: '別端末本人', userStatus: 'ACTIVE' },
            });
          }
          if (url === '/api/v1/account') {
            return createJsonResponse(200, {
              user: {
                userId: 'u-dl',
                friendCode: 'DLCD5678',
                displayName: '別端末本人',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'dl@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            });
          }
          if (url === '/api/v1/sync/bootstrap') {
            return createJsonResponse(200, {
              account: {
                user: {
                  userId: 'u-dl',
                  friendCode: 'DLCD5678',
                  displayName: '別端末本人',
                  userStatus: 'ACTIVE',
                  registeredDatetime: '2026-06-01T00:00:00.000Z',
                  lockVersion: 1,
                },
                authProviders: [
                  { authProviderType: 'EMAIL_OTP', emailAddress: 'dl@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
                ],
              },
              guests: [
                { guestPlayerId: 'cg-1', playerName: 'クラウド相手', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
              ],
              rules: [],
              sessions: [],
              friends: [],
              guestClaims: [],
              pendingApprovalCount: 0,
            });
          }
          throw new Error(`未想定API: ${init.method} ${url}`);
        },
      }
    );
    downloadEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    downloadEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    downloadEnv.root.querySelector('#account-otp-email').value = 'dl@example.com';
    downloadEnv.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await downloadEnv.app.lastCloudActionResult();
    downloadEnv.root.querySelector('#account-otp-code').value = '111222';
    downloadEnv.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await downloadEnv.app.lastCloudActionResult();

    downloadEnv.modalRoot.querySelector('[data-action="cloud-initial-download-confirm"]').click();
    assert.equal(downloadEnv.modalRoot.querySelector('#janbo-modal-title').textContent, 'クラウドデータで上書き確認');
    assert.match(
      downloadEnv.modalRoot.querySelector('[data-initial-sync-local-summary]').textContent,
      /対局 0件・プレイヤー 5人・計算ルール 10件/
    );
    assert.match(
      downloadEnv.modalRoot.querySelector('[data-initial-sync-cloud-summary]').textContent,
      /対局 0件・ゲスト 1人・計算ルール 0件/
    );
    assert.equal(
      downloadEnv.modalRoot.querySelector('[data-initial-sync-cloud-empty-warning]'),
      null,
      '端末内の対局が0件のときは対局消去警告バナーを表示しない'
    );
    downloadEnv.modalRoot.querySelector('[data-action="cloud-initial-download-execute"]').click();
    await downloadEnv.app.lastCloudActionResult();
    assert.equal(downloadEnv.modalRoot.querySelector('[role="dialog"]'), null);
    const overwrittenState = JSON.parse(downloadEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(overwrittenState.selfPlayerId, 'u-dl');
    assert.deepEqual(
      overwrittenState.players.map((p) => p.name),
      ['別端末本人', 'クラウド相手']
    );

    // 4. ローカルデータが空（初期状態）のログイン時は確認モーダルを省略して自動で bootstrap を読み込む (RULE-CLD-003)
    let emptyBootstrapCalled = false;
    const emptyLoginEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      fetch: async (url) => {
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-empty', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-empty',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-empty',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-empty', friendCode: 'EMPT9999', displayName: '空端末', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          emptyBootstrapCalled = true;
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-empty',
                friendCode: 'EMPT9999',
                displayName: '空端末',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'empty@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            },
            guests: [
              { guestPlayerId: 'eg-1', playerName: '同期ゲスト', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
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
    // 初回自分登録モーダルを閉じて 00400 アカウントタブへ移動
    emptyLoginEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    emptyLoginEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    emptyLoginEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    emptyLoginEnv.root.querySelector('#account-otp-email').value = 'empty@example.com';
    emptyLoginEnv.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await emptyLoginEnv.app.lastCloudActionResult();
    emptyLoginEnv.root.querySelector('#account-otp-code').value = '999888';
    emptyLoginEnv.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await emptyLoginEnv.app.lastCloudActionResult();
    assert.equal(emptyBootstrapCalled, true);
    assert.equal(emptyLoginEnv.modalRoot.querySelector('[role="dialog"]'), null);
    const autoSynced = JSON.parse(emptyLoginEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(autoSynced.selfPlayerId, 'u-empty');
  });

  it('Sign in with Apple（未提供環境の非表示・直接呼出エラー・注入成功）・追加認証連携（成功/409）・表示名更新（成功/409）・ログアウト・5段階アカウント削除（同意制御/503停止/確定）を検証する', async () => {
    // 1. appleAuthProvider 未提供環境では Sign in with Apple ログイン UI を非表示にし、直接呼出時も暗黙補完せず明示エラーを通知する
    const noAppleEnv = mountTestApp(seedFivePlayersWithSelf, {
      location: { protocol: 'https:' },
      fetch: async () => createJsonResponse(200, {}),
    });
    noAppleEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    noAppleEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    assert.equal(noAppleEnv.root.querySelector('[data-account-apple-card]'), null);
    assert.equal(noAppleEnv.root.querySelector('[data-action="account-apple-login"]'), null);
    await noAppleEnv.app.handleAccountAppleAuth({ linkToCurrentUser: false });
    assert.match(
      noAppleEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /認証プロバイダ未設定/
    );

    // 2. Apple ログイン → 追加メール連携(409→成功) → 表示名更新(409競合同期→成功) → 5段階削除(503停止→成功)
    let authProviders = [
      { authProviderType: 'APPLE', emailAddress: 'relay@privaterelay.appleid.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
    ];
    let currentDisplayName = 'アップル太郎';
    let currentLockVersion = 1;
    let emailLinkConflictOnce = true;
    let displayNameConflictOnce = true;
    let deleteFail503Once = true;
    let deletedCalled = false;

    const fullEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      appleAuthProvider: async () => ({
        idToken: 'apple-id-token-1',
        authorizationCode: 'apple-auth-code-1',
        displayName: 'アップル太郎',
      }),
      fetch: async (url, init) => {
        const body = init.body ? JSON.parse(init.body) : null;
        const auth = init.headers?.Authorization ?? null;

        if (url === '/api/v1/auth/apple' && !auth) {
          assert.equal(body.idToken, 'apple-id-token-1');
          assert.equal(body.authorizationCode, 'apple-auth-code-1');
          return createJsonResponse(200, {
            accessToken: 'at-apple-1',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-apple-1',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: {
              userId: 'u-apple-1',
              friendCode: 'APPL1234',
              displayName: currentDisplayName,
              userStatus: 'ACTIVE',
            },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-apple-1',
                friendCode: 'APPL1234',
                displayName: currentDisplayName,
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: currentLockVersion,
              },
              authProviders,
            },
            guests: [],
            rules: [],
            sessions: [],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-link-1', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          assert.equal(auth, 'Bearer at-apple-1');
          if (emailLinkConflictOnce) {
            emailLinkConflictOnce = false;
            return createJsonResponse(409, {
              error: {
                code: 'AUTH_PROVIDER_ALREADY_LINKED',
                message: 'このメールアドレスは既にアカウントへ連携されています。',
              },
            });
          }
          authProviders = [
            ...authProviders,
            { authProviderType: 'EMAIL_OTP', emailAddress: 'link@example.com', linkedDatetime: '2026-06-02T00:00:00.000Z' },
          ];
          return createJsonResponse(200, {
            linked: true,
            provider: 'EMAIL_OTP',
            user: {
              userId: 'u-apple-1',
              friendCode: 'APPL1234',
              displayName: currentDisplayName,
              userStatus: 'ACTIVE',
            },
          });
        }
        if (url === '/api/v1/account' && init.method === 'GET') {
          return createJsonResponse(200, {
            user: {
              userId: 'u-apple-1',
              friendCode: 'APPL1234',
              displayName: currentDisplayName,
              userStatus: 'ACTIVE',
              registeredDatetime: '2026-06-01T00:00:00.000Z',
              lockVersion: currentLockVersion,
            },
            authProviders,
          });
        }
        if (url === '/api/v1/account' && init.method === 'PATCH') {
          assert.equal(auth, 'Bearer at-apple-1');
          if (displayNameConflictOnce) {
            displayNameConflictOnce = false;
            currentDisplayName = '他端末更新名';
            currentLockVersion = 2;
            return createJsonResponse(409, {
              error: {
                code: 'VERSION_CONFLICT',
                message: 'プロフィールが他の端末で更新されています。最新状態を確認してください。',
                details: {
                  currentVersion: 2,
                  user: {
                    userId: 'u-apple-1',
                    friendCode: 'APPL1234',
                    displayName: currentDisplayName,
                    userStatus: 'ACTIVE',
                    registeredDatetime: '2026-06-01T00:00:00.000Z',
                    lockVersion: 2,
                  },
                },
              },
            });
          }
          assert.equal(body.baseVersion, 2);
          currentDisplayName = body.displayName;
          currentLockVersion = 3;
          return createJsonResponse(200, {
            user: {
              userId: 'u-apple-1',
              friendCode: 'APPL1234',
              displayName: currentDisplayName,
              userStatus: 'ACTIVE',
              registeredDatetime: '2026-06-01T00:00:00.000Z',
              lockVersion: 3,
            },
          });
        }
        if (url === '/api/v1/account' && init.method === 'DELETE') {
          assert.equal(auth, 'Bearer at-apple-1');
          assert.equal(body.baseVersion, 3);
          if (deleteFail503Once) {
            deleteFail503Once = false;
            return createJsonResponse(503, {
              error: {
                code: 'APPLE_REVOKE_FAILED',
                message: 'Apple トークンの失効に失敗しました。時間をおいて再度お試しください。',
              },
            });
          }
          deletedCalled = true;
          return createJsonResponse(200, {
            deleted: true,
            deletedAt: '2026-07-01T00:05:00.000Z',
          });
        }
        throw new Error(`未想定API: ${init.method} ${url}`);
      },
    });

    fullEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    fullEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    fullEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();

    // Apple ログイン成功（ローカル空なので自動 bootstrap 完了）
    fullEnv.root.querySelector('[data-action="account-apple-login"]').click();
    await fullEnv.app.lastCloudActionResult();
    assert.equal(fullEnv.root.querySelector('[data-account-friend-code]').textContent, 'APPL1234');
    assert.ok(fullEnv.root.querySelector('[data-auth-provider-row="APPLE"]'));
    assert.ok(fullEnv.root.querySelector('[data-account-link-email]'));

    // メール追加連携: 1回目は 409 Conflict を明示通知、2回目で連携完了
    fullEnv.root.querySelector('#account-link-email-input').value = 'link@example.com';
    fullEnv.root.querySelector('form[data-form="account-link-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await fullEnv.app.lastCloudActionResult();
    fullEnv.root.querySelector('#account-link-otp-code').value = '123456';
    fullEnv.root.querySelector('form[data-form="account-link-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await fullEnv.app.lastCloudActionResult();
    assert.match(
      fullEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /既にアカウントへ連携/
    );

    fullEnv.root.querySelector('#account-link-otp-code').value = '123456';
    fullEnv.root.querySelector('form[data-form="account-link-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await fullEnv.app.lastCloudActionResult();
    assert.ok(fullEnv.root.querySelector('[data-auth-provider-row="EMAIL_OTP"]'));
    assert.equal(fullEnv.root.querySelector('[data-account-link-email]'), null);

    // 表示名更新: 1回目は 409 Conflict で最新名・lockVersion=2 を同期しつつ明示エラー表示
    fullEnv.root.querySelector('#account-display-name').value = '新表示名';
    fullEnv.root.querySelector('form[data-form="account-update-display-name"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await fullEnv.app.lastCloudActionResult();
    assert.match(
      fullEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /他の端末で更新されています/
    );
    assert.equal(fullEnv.root.querySelector('#account-display-name').value, '他端末更新名');
    assert.equal(fullEnv.app.cloudClient().currentUser().lockVersion, 2);
    assert.equal(
      JSON.parse(fullEnv.storage.getItem('janbo_auto_state_v1')).players.find((p) => p.id === 'u-apple-1').name,
      '他端末更新名'
    );

    // 最新 lockVersion=2 で再送すると更新成功しローカル台帳の本人名も即時同期される
    fullEnv.root.querySelector('#account-display-name').value = '確定表示名';
    fullEnv.root.querySelector('form[data-form="account-update-display-name"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await fullEnv.app.lastCloudActionResult();
    assert.equal(fullEnv.root.querySelector('#account-display-name').value, '確定表示名');
    assert.equal(fullEnv.app.cloudClient().currentUser().lockVersion, 3);
    assert.equal(
      JSON.parse(fullEnv.storage.getItem('janbo_auto_state_v1')).players.find((p) => p.id === 'u-apple-1').name,
      '確定表示名'
    );

    // 4段階アカウント削除確認モーダル: 同意前非活性・キャンセル時無変更・503失敗時停止・確定後未ログイン復帰
    fullEnv.root.querySelector('[data-action="open-delete-account-modal"]').click();
    assert.equal(fullEnv.modalRoot.querySelector('#janbo-modal-title').textContent, 'アカウントを削除');
    assert.equal(fullEnv.modalRoot.querySelectorAll('[data-delete-account-steps] li').length, 4);
    assert.equal(fullEnv.modalRoot.querySelector('[data-action="execute-delete-account"]').disabled, true);
    fullEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(fullEnv.app.cloudClient().isAuthenticated(), true);

    fullEnv.root.querySelector('[data-action="open-delete-account-modal"]').click();
    const agreeCheck = fullEnv.modalRoot.querySelector('#delete-account-confirm-check');
    agreeCheck.checked = true;
    agreeCheck.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(fullEnv.modalRoot.querySelector('[data-action="execute-delete-account"]').disabled, false);

    // 1回目は Apple /auth/revoke 503 失敗 → 認証状態を握り潰さずエラー表示して停止
    fullEnv.modalRoot.querySelector('[data-action="execute-delete-account"]').click();
    await fullEnv.app.lastCloudActionResult();
    assert.match(
      fullEnv.modalRoot.querySelector('[data-delete-account-error]').textContent,
      /Apple トークンの失効に失敗/
    );
    assert.equal(fullEnv.app.cloudClient().isAuthenticated(), true);

    // 2回目で削除完了 → ローカル認証即時破棄＆未ログイン UI へ復帰
    fullEnv.modalRoot.querySelector('[data-action="execute-delete-account"]').click();
    await fullEnv.app.lastCloudActionResult();
    assert.equal(deletedCalled, true);
    assert.equal(fullEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(fullEnv.app.cloudClient().isAuthenticated(), false);
    assert.equal(fullEnv.storage.getItem('janbo_auto_cloud_refresh_token_v1'), null);
    assert.ok(fullEnv.root.querySelector('form[data-form="account-otp-request"]'));

    // 3. appleAuthProvider 提供環境でメール OTP ログイン後、Sign in with Apple 追加連携 UI が表示・実行され連携後に非表示へ切り替わる
    let linkAuthProviders = [
      { authProviderType: 'EMAIL_OTP', emailAddress: 'otp-only@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
    ];
    let appleLinkAuthHeader = null;
    let appleLinkBody = null;
    const linkAppleEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      appleAuthProvider: async () => ({
        idToken: 'apple-link-id-token',
        authorizationCode: 'apple-link-auth-code',
        displayName: '追加連携太郎',
      }),
      fetch: async (url, init) => {
        const body = init.body ? JSON.parse(init.body) : null;
        const auth = init.headers?.Authorization ?? null;
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-apple-link', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-otp-link',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-otp-link',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-otp-link', friendCode: 'OTPL1234', displayName: 'メール太郎', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-otp-link',
                friendCode: 'OTPL1234',
                displayName: 'メール太郎',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: linkAuthProviders,
            },
            guests: [],
            rules: [],
            sessions: [],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 0,
          });
        }
        if (url === '/api/v1/auth/apple') {
          appleLinkAuthHeader = auth;
          appleLinkBody = body;
          linkAuthProviders = [
            ...linkAuthProviders,
            { authProviderType: 'APPLE', emailAddress: null, linkedDatetime: '2026-06-02T00:00:00.000Z' },
          ];
          return createJsonResponse(200, { linked: true, provider: 'APPLE' });
        }
        if (url === '/api/v1/account' && init.method === 'GET') {
          return createJsonResponse(200, {
            user: {
              userId: 'u-otp-link',
              friendCode: 'OTPL1234',
              displayName: 'メール太郎',
              userStatus: 'ACTIVE',
              registeredDatetime: '2026-06-01T00:00:00.000Z',
              lockVersion: 1,
            },
            authProviders: linkAuthProviders,
          });
        }
        throw new Error(`未想定API: ${init.method} ${url}`);
      },
    });
    linkAppleEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    linkAppleEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    linkAppleEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    linkAppleEnv.root.querySelector('#account-otp-email').value = 'otp-only@example.com';
    linkAppleEnv.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await linkAppleEnv.app.lastCloudActionResult();
    linkAppleEnv.root.querySelector('#account-otp-code').value = '654321';
    linkAppleEnv.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await linkAppleEnv.app.lastCloudActionResult();

    assert.ok(linkAppleEnv.root.querySelector('[data-account-link-apple]'));
    const linkAppleBtn = linkAppleEnv.root.querySelector('[data-action="account-apple-link"]');
    assert.ok(linkAppleBtn);
    linkAppleBtn.click();
    await linkAppleEnv.app.lastCloudActionResult();

    assert.equal(appleLinkAuthHeader, 'Bearer at-otp-link');
    assert.deepEqual(appleLinkBody, {
      idToken: 'apple-link-id-token',
      authorizationCode: 'apple-link-auth-code',
    });
    assert.ok(linkAppleEnv.root.querySelector('[data-auth-provider-row="APPLE"]'));
    assert.equal(linkAppleEnv.root.querySelector('[data-account-link-apple]'), null);
    assert.equal(linkAppleEnv.root.querySelector('[data-action="account-apple-link"]'), null);
  });

  it('第1階層ヘッダー(00500/00600)の承認待ち件数バッジ・ログアウト時非表示・プライバシー案内更新(RULE-00400-008)・単一HTMLビルドおよびCSS定量基準を検証する', async () => {
    let pendingCountFromServer = 3;
    const badgeEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      fetch: async (url, init) => {
        if (url === '/api/v1/auth/otp/request') {
          return createJsonResponse(202, { challengeId: 'ch-badge', expiresAt: '2026-07-01T00:10:00.000Z' });
        }
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-badge',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-badge',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-badge', friendCode: 'BADG1234', displayName: 'バッジ確認', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-badge',
                friendCode: 'BADG1234',
                displayName: 'バッジ確認',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'badge@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            },
            guests: [],
            rules: [],
            sessions: [],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: pendingCountFromServer,
          });
        }
        if (url === '/api/v1/auth/logout') {
          return createJsonResponse(200, { loggedOut: true });
        }
        throw new Error(`未想定API: ${init.method} ${url}`);
      },
    });

    // 1. 未ログイン時は 00500 / 00600 とも承認待ちバッジ非表示
    badgeEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(badgeEnv.root.querySelector('[data-pending-approval-badge]'), null);
    badgeEnv.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(badgeEnv.root.querySelector('[data-pending-approval-badge]'), null);

    // 2. ログインして pendingApprovalCount = 3 になると 00500・00600 双方の「設定」ボタンにバッジ表示
    badgeEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    badgeEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    badgeEnv.root.querySelector('#account-otp-email').value = 'badge@example.com';
    badgeEnv.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await badgeEnv.app.lastCloudActionResult();
    badgeEnv.root.querySelector('#account-otp-code').value = '123456';
    badgeEnv.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await badgeEnv.app.lastCloudActionResult();
    // appleAuthProvider 未提供環境ではログイン後の Sign in with Apple 追加連携 UI も非表示であること
    assert.equal(badgeEnv.root.querySelector('[data-account-link-apple]'), null);
    assert.equal(badgeEnv.root.querySelector('[data-action="account-apple-link"]'), null);

    // 00600 へ戻ると承認待ちバッジ "3" が表示される
    badgeEnv.root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(badgeEnv.root.querySelector('[data-pending-approval-badge]').textContent, '3');
    // 00500 へ切り替えても承認待ちバッジ "3" が表示される
    badgeEnv.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(badgeEnv.root.querySelector('[data-pending-approval-badge]').textContent, '3');

    // 3. サーバー側 pendingApprovalCount が 0 に更新されたらバッジ非表示
    pendingCountFromServer = 0;
    badgeEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    badgeEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    badgeEnv.root.querySelector('[data-action="account-refresh-bootstrap"]').click();
    await badgeEnv.app.lastCloudActionResult();
    badgeEnv.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(badgeEnv.root.querySelector('[data-pending-approval-badge]'), null);

    // 4. pendingApprovalCount = 2 へ戻してログアウトするとバッジが非表示になり未ログイン状態へ戻る
    pendingCountFromServer = 2;
    badgeEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    badgeEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();
    badgeEnv.root.querySelector('[data-action="account-refresh-bootstrap"]').click();
    await badgeEnv.app.lastCloudActionResult();
    assert.equal(badgeEnv.app.cloudClient().pendingApprovalCount(), 2);
    badgeEnv.root.querySelector('[data-action="account-logout"]').click();
    await badgeEnv.app.lastCloudActionResult();
    assert.equal(badgeEnv.app.cloudClient().isAuthenticated(), false);
    assert.equal(badgeEnv.app.cloudClient().pendingApprovalCount(), 0);
    badgeEnv.root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(badgeEnv.root.querySelector('[data-pending-approval-badge]'), null);

    // 5. 「データ・案内」プライバシー案内更新 (RULE-00400-008): 未ログイン端末内保存方針とログイン時収集データ（メールアドレス・ユーザーID・対局データ）・アカウント削除案内を含む
    badgeEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    badgeEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="data"]').click();
    badgeEnv.root.querySelector('[data-action="open-privacy-support"]').click();
    const policyText = badgeEnv.modalRoot.querySelector('[data-privacy-policy-body]').textContent;
    assert.match(policyText, /外部サーバーへ送信せず/);
    assert.match(policyText, /メールアドレス/);
    assert.match(policyText, /ユーザーID/);
    assert.match(policyText, /対局データ/);
    assert.match(policyText, /アカウント削除/);
    badgeEnv.modalRoot.querySelector('[data-action="close-modal"]').click();

    // 6. 単一 HTML ビルドに CloudSyncClient が含まれ、CSS に4タブ(8px間隔)・バッジコントラストトークン・アカウントUI基準が定義されていること
    const builder = new SingleFileHtmlBuilder(rootDir);
    const bundled = builder.buildBundleScript();
    assert.match(bundled, /class CloudSyncClient/);
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(
      cssSource,
      /\.nav-tabs\.nav-tabs-4\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);[^}]*gap:\s*8px;/s
    );
    assert.match(cssSource, /--badge-bg:\s*#b91c1c;/);
    assert.match(cssSource, /--badge-bg:\s*#dc2626;/);
    assert.match(cssSource, /\.pending-badge\s*\{[^}]*background:\s*var\(--badge-bg\);[^}]*color:\s*var\(--badge-fg\);/s);
    assert.match(cssSource, /\.account-section-stack\s*\{/);
    assert.match(cssSource, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  it('監査強化: ゲスト複合主キー衝突回避・bootstrap異常データ拒否・refreshSession一時障害時Refresh Token保持と401破棄を検証する', async () => {
    // 1. 同一 guestPlayerId を持つ本人所有ゲストと他者所有ゲストを含む SHARED 対局の変換分離
    const tokenStorage = new MemoryStorage();
    const client = new CloudSyncClient({
      location: { protocol: 'https:' },
      tokenStorage,
      fetch: async () => createJsonResponse(200, {}),
    });

    const sharedCollisionBootstrap = {
      account: {
        user: {
          userId: 'u-self',
          friendCode: 'SELF1234',
          displayName: '自分太郎',
          userStatus: 'ACTIVE',
          registeredDatetime: '2026-06-01T00:00:00.000Z',
          lockVersion: 1,
        },
        authProviders: [],
      },
      guests: [
        { guestPlayerId: 'p2', playerName: '本人側佐藤', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
      ],
      rules: [],
      sessions: [
        {
          gameSessionId: 'shared-collision-1',
          gameDate: '2026-06-28',
          gameFormatType: 'FOUR_PLAYER',
          venueName: null,
          inputModeType: 'point',
          scoringRuleId: null,
          appliedRule: null,
          pointRateAmount: 50,
          chipRateAmount: 0,
          tableFeeSplitType: 'equal',
          memoText: '他者ゲストID重複テスト',
          shareScopeType: 'SHARED',
          sessionStatus: 'ACTIVE',
          createdUserId: 'u-other',
          lockVersion: 1,
          participants: [
            { slotNo: 1, participantType: 'USER', userId: 'u-self', ownerUserId: null, guestPlayerId: null, displayName: '自分太郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 2, participantType: 'USER', userId: 'u-other', ownerUserId: null, guestPlayerId: null, displayName: '相手次郎', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 3, participantType: 'GUEST', userId: null, ownerUserId: 'u-self', guestPlayerId: 'p2', displayName: '本人側佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
            { slotNo: 4, participantType: 'GUEST', userId: null, ownerUserId: 'u-other', guestPlayerId: 'p2', displayName: '他者側佐藤', chipDeltaCount: 0, tableFeePaidAmount: 0, manualTableFeeAmount: 0 },
          ],
          halfGames: [
            {
              halfGameNo: 1,
              halfGameId: 'hg-col-1',
              lockVersion: 1,
              entries: [
                { slotNo: 1, tiePriorityOrder: 0, rawScoreAmount: null, directPointTenth: 200, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 2, tiePriorityOrder: 1, rawScoreAmount: null, directPointTenth: 100, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 3, tiePriorityOrder: 2, rawScoreAmount: null, directPointTenth: -100, tobiTargetSlotNo: null, yakitori: false },
                { slotNo: 4, tiePriorityOrder: 3, rawScoreAmount: null, directPointTenth: -200, tobiTargetSlotNo: null, yakitori: false },
              ],
            },
          ],
          settledTransfers: [],
          publicShare: null,
        },
      ],
      friends: [],
      guestClaims: [],
      pendingApprovalCount: 0,
    };

    const convertedJson = client.buildLocalStoreJsonFromBootstrap(sharedCollisionBootstrap);
    const parsedConverted = JSON.parse(convertedJson);
    const convertedStore = new JanboStore({ storage: new MemoryStorage() });
    convertedStore.importJson(convertedJson, { confirmed: true });
    assert.equal(convertedStore.players().count(), 4);
    assert.equal(convertedStore.players().getById('p2').name(), '本人側佐藤');
    assert.equal(convertedStore.players().getById('guest_u-other_p2').name(), '他者側佐藤');
    assert.deepEqual(
      parsedConverted.sessionParticipants.map((p) => p.playerId),
      ['u-self', 'u-other', 'p2', 'guest_u-other_p2']
    );

    // 2. 異常データ拒否: 空表示名・非文字列表示名・uma4thTenth null・未知 inputModeType は暗黙補完せず例外停止する
    assert.throws(
      () =>
        client.buildLocalStoreJsonFromBootstrap({
          ...sharedCollisionBootstrap,
          guests: [{ guestPlayerId: 'g-empty', playerName: '   ', linkedUserId: null, linkedDatetime: null, lockVersion: 1 }],
          sessions: [],
        }),
      /プレイヤー表示名が未設定または不正/
    );
    assert.throws(
      () =>
        client.buildLocalStoreJsonFromBootstrap({
          ...sharedCollisionBootstrap,
          guests: [{ guestPlayerId: 'g-non-str', playerName: null, linkedUserId: null, linkedDatetime: null, lockVersion: 1 }],
          sessions: [],
        }),
      /プレイヤー表示名が未設定または不正/
    );
    assert.throws(
      () =>
        client.buildLocalStoreJsonFromBootstrap({
          ...sharedCollisionBootstrap,
          rules: [
            {
              scoringRuleId: 'r-bad-uma',
              ruleName: '欠損ウマルール',
              gameFormatType: 'FOUR_PLAYER',
              isPreset: false,
              startScoreAmount: 25000,
              returnScoreAmount: 30000,
              uma1stTenth: 300,
              uma2ndTenth: 100,
              uma3rdTenth: -100,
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
            },
          ],
          sessions: [],
        }),
      /ウマ4位.*未定義または不正/
    );
    assert.throws(
      () =>
        client.buildLocalStoreJsonFromBootstrap({
          ...sharedCollisionBootstrap,
          sessions: [
            {
              ...sharedCollisionBootstrap.sessions[0],
              inputModeType: 'unknown_mode',
            },
          ],
        }),
      /未定義の入力方式/
    );

    // 3. refreshSession(): NETWORK_ERROR および 503 一時障害時は Refresh Token を保持し、401 確定時のみ破棄する
    let refreshBehavior = 'network';
    const resilientStorage = new MemoryStorage();
    resilientStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-keep-me');
    const resilientClient = new CloudSyncClient({
      location: { protocol: 'https:' },
      tokenStorage: resilientStorage,
      fetch: async (url) => {
        if (url === '/api/v1/auth/otp/verify') {
          return createJsonResponse(200, {
            accessToken: 'at-initial',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-keep-me',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-res', friendCode: 'RES12345', displayName: '耐障害', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/auth/refresh') {
          if (refreshBehavior === 'network') {
            throw new TypeError('Failed to fetch');
          }
          if (refreshBehavior === '503') {
            return createJsonResponse(503, {
              error: { code: 'SERVICE_UNAVAILABLE', message: '一時的に利用できません。' },
            });
          }
          return createJsonResponse(401, {
            error: { code: 'REFRESH_TOKEN_REUSED', message: 'トークンが無効です。' },
          });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });

    await resilientClient.verifyOtp({ challengeId: 'ch-res', code: '123456' });
    assert.equal(resilientClient.accessToken(), 'at-initial');

    // NETWORK_ERROR: Refresh Token はストレージへ保持され、古い Access Token のみ無効化
    refreshBehavior = 'network';
    await assert.rejects(() => resilientClient.refreshSession(), /接続できませんでした/);
    assert.equal(resilientStorage.getItem('janbo_auto_cloud_refresh_token_v1'), 'rt-keep-me');
    assert.equal(resilientClient.hasStoredRefreshToken(), true);
    assert.equal(resilientClient.accessToken(), null);

    // 503 一時障害: Refresh Token はストレージへ保持されたまま
    refreshBehavior = '503';
    await assert.rejects(() => resilientClient.refreshSession(), /一時的に利用できません/);
    assert.equal(resilientStorage.getItem('janbo_auto_cloud_refresh_token_v1'), 'rt-keep-me');
    assert.equal(resilientClient.hasStoredRefreshToken(), true);

    // 401 認証無効確定: Refresh Token をストレージから完全破棄
    refreshBehavior = '401';
    await assert.rejects(() => resilientClient.refreshSession(), /トークンが無効/);
    assert.equal(resilientStorage.getItem('janbo_auto_cloud_refresh_token_v1'), null);
    assert.equal(resilientClient.hasStoredRefreshToken(), false);
  });

  it('監査強化: mount()起動時復元（正常/401破棄/503保持）・初回統合未選択キャンセル保護＆再実行導線・通信中二重送信およびモーダル閉鎖抑止を検証する', async () => {
    // 1. mount() 時の restoreCloudSessionOnBoot: ①正常復元（承認待ちバッジ反映）
    const okTokenStorage = new MemoryStorage();
    okTokenStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-boot-ok');
    const bootOkEnv = mountTestApp(seedFivePlayersWithSelf, {
      location: { protocol: 'https:' },
      cloudTokenStorage: okTokenStorage,
      fetch: async (url) => {
        if (url === '/api/v1/auth/refresh') {
          return createJsonResponse(200, {
            accessToken: 'at-boot-ok',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-boot-ok-2',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: { userId: 'u-boot', friendCode: 'BOOT1234', displayName: '起動復元', userStatus: 'ACTIVE' },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-boot',
                friendCode: 'BOOT1234',
                displayName: '起動復元',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [],
            },
            guests: [],
            rules: [],
            sessions: [],
            friends: [],
            guestClaims: [],
            pendingApprovalCount: 4,
          });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    // 復元完了前は「共有URLを開く」ボタンを非活性（aria-busy="true"）で保持し、復元完了後に有効化する
    const restoringShareBtn = bootOkEnv.root.querySelector('[data-action="open-public-share-input-modal"]');
    assert.ok(restoringShareBtn, 'セッション復元中も「共有URLを開く」ボタンを保持すること');
    assert.equal(restoringShareBtn.disabled, true);
    assert.equal(restoringShareBtn.getAttribute('aria-busy'), 'true');
    const okRes = await bootOkEnv.app.cloudRestoreResult();
    assert.equal(okRes.restored, true);
    assert.equal(okTokenStorage.getItem('janbo_auto_cloud_refresh_token_v1'), 'rt-boot-ok-2');
    assert.equal(bootOkEnv.root.querySelector('[data-pending-approval-badge]').textContent, '4');
    // 復元完了後は即座に有効化される
    const restoredShareBtn = bootOkEnv.root.querySelector('[data-action="open-public-share-input-modal"]');
    assert.ok(restoredShareBtn);
    assert.equal(restoredShareBtn.disabled, false);
    assert.equal(restoredShareBtn.getAttribute('aria-busy'), null);

    // 2. mount() 時の restoreCloudSessionOnBoot: ②401 失効時はストレージの Refresh Token を破棄しエラー通知（未ログインでも共有URLを開くは利用可能）
    const expiredTokenStorage = new MemoryStorage();
    expiredTokenStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-boot-expired');
    const boot401Env = mountTestApp(seedFivePlayersWithSelf, {
      location: { protocol: 'https:' },
      cloudTokenStorage: expiredTokenStorage,
      fetch: async (url) => {
        if (url === '/api/v1/auth/refresh') {
          return createJsonResponse(401, {
            error: { code: 'REFRESH_TOKEN_EXPIRED', message: '有効期限切れです。' },
          });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    assert.equal(boot401Env.root.querySelector('[data-action="open-public-share-input-modal"]').disabled, true);
    const expiredRes = await boot401Env.app.cloudRestoreResult();
    assert.equal(expiredRes.restored, false);
    assert.equal(expiredTokenStorage.getItem('janbo_auto_cloud_refresh_token_v1'), null);
    assert.equal(boot401Env.root.querySelector('[data-action="open-public-share-input-modal"]').disabled, false);
    assert.match(boot401Env.root.querySelector('.banner-error[role="alert"]').textContent, /復元に失敗/);

    // 3. mount() 時の restoreCloudSessionOnBoot: ③503/通信断時は Refresh Token を保持したままエラー通知
    const offlineTokenStorage = new MemoryStorage();
    offlineTokenStorage.setItem('janbo_auto_cloud_refresh_token_v1', 'rt-boot-503');
    const boot503Env = mountTestApp(seedFivePlayersWithSelf, {
      location: { protocol: 'https:' },
      cloudTokenStorage: offlineTokenStorage,
      fetch: async (url) => {
        if (url === '/api/v1/auth/refresh') {
          return createJsonResponse(503, {
            error: { code: 'SERVICE_UNAVAILABLE', message: 'サーバーメンテナンス中' },
          });
        }
        throw new Error(`未想定API: ${url}`);
      },
    });
    assert.equal(boot503Env.root.querySelector('[data-action="open-public-share-input-modal"]').disabled, true);
    const res503 = await boot503Env.app.cloudRestoreResult();
    assert.equal(res503.restored, false);
    assert.equal(offlineTokenStorage.getItem('janbo_auto_cloud_refresh_token_v1'), 'rt-boot-503');
    assert.equal(boot503Env.root.querySelector('[data-action="open-public-share-input-modal"]').disabled, false);
    assert.match(boot503Env.root.querySelector('.banner-error[role="alert"]').textContent, /復元に失敗/);

    // 4. 通信中 disabled/aria-busy・二重送信抑止・初回統合未選択キャンセル保護＆再実行・通信中モーダル閉鎖抑止
    let resolveOtpReq = null;
    let otpReqCallCount = 0;
    let resolveUploadReq = null;
    let resolveDeleteReq = null;

    const busyEnv = mountTestApp(
      (store) => {
        seedFivePlayersWithSelf(store);
        store.createSession({
          id: 'busy-s1',
          date: '2026-06-29',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 100,
        });
      },
      {
        location: { protocol: 'https:' },
        fetch: async (url, init) => {
          const body = init.body ? JSON.parse(init.body) : null;
          if (url === '/api/v1/auth/otp/request') {
            otpReqCallCount += 1;
            return await new Promise((resolve) => {
              resolveOtpReq = () =>
                resolve(
                  createJsonResponse(202, {
                    challengeId: 'ch-busy',
                    expiresAt: '2026-07-01T00:10:00.000Z',
                  })
                );
            });
          }
          if (url === '/api/v1/auth/otp/verify') {
            return createJsonResponse(200, {
              accessToken: 'at-busy',
              accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
              refreshToken: 'rt-busy',
              refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
              user: { userId: 'u-busy', friendCode: 'BUSY1234', displayName: '処理中', userStatus: 'ACTIVE' },
            });
          }
          if (url === '/api/v1/account' && init.method === 'GET') {
            return createJsonResponse(200, {
              user: {
                userId: 'u-busy',
                friendCode: 'BUSY1234',
                displayName: '処理中',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'EMAIL_OTP', emailAddress: 'busy@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            });
          }
          if (url === '/api/v1/sync/initial-upload') {
            return await new Promise((resolve) => {
              resolveUploadReq = () =>
                resolve(
                  createJsonResponse(200, {
                    mutationId: body.mutationId,
                    uploaded: { guestCount: 4, ruleCount: 5, sessionCount: 1, halfGameCount: 0 },
                  })
                );
            });
          }
          if (url === '/api/v1/sync/bootstrap') {
            return createJsonResponse(200, {
              account: {
                user: {
                  userId: 'u-busy',
                  friendCode: 'BUSY1234',
                  displayName: '処理中',
                  userStatus: 'ACTIVE',
                  registeredDatetime: '2026-06-01T00:00:00.000Z',
                  lockVersion: 1,
                },
                authProviders: [
                  { authProviderType: 'EMAIL_OTP', emailAddress: 'busy@example.com', linkedDatetime: '2026-06-01T00:00:00.000Z' },
                ],
              },
              guests: [],
              rules: [],
              sessions: [],
              friends: [],
              guestClaims: [],
              pendingApprovalCount: 0,
            });
          }
          if (url === '/api/v1/account' && init.method === 'DELETE') {
            return await new Promise((resolve) => {
              resolveDeleteReq = () =>
                resolve(
                  createJsonResponse(200, {
                    deleted: true,
                    deletedAt: '2026-07-01T00:10:00.000Z',
                  })
                );
            });
          }
          throw new Error(`未想定API: ${init.method} ${url}`);
        },
      }
    );

    busyEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').click();
    busyEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').click();

    // (a-1) OTP 送信中の disabled / aria-busy="true" と二重送信抑止
    busyEnv.root.querySelector('#account-otp-email').value = 'busy@example.com';
    busyEnv.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    const otpSendBtn = busyEnv.root.querySelector('form[data-form="account-otp-request"] button[type="submit"]');
    assert.equal(otpSendBtn.disabled, true);
    assert.equal(otpSendBtn.getAttribute('aria-busy'), 'true');
    // 2回目を連打しても fetch は 1 回のみ
    busyEnv.root.querySelector('form[data-form="account-otp-request"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(otpReqCallCount, 1);
    resolveOtpReq();
    await busyEnv.app.lastCloudActionResult();

    // ログインして初回統合選択モーダルを表示
    busyEnv.root.querySelector('#account-otp-code').value = '123456';
    busyEnv.root.querySelector('form[data-form="account-otp-verify"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    await busyEnv.app.lastCloudActionResult();
    assert.equal(busyEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '初回クラウド同期の選択');

    // (c) 未選択のまま閉じると既存ローカルデータ保持＋同期中断エラー明示通知＋再選択導線表示 (RULE-CLD-003)
    busyEnv.modalRoot.querySelector('[data-action="close-modal"]').click();
    assert.equal(busyEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.match(
      busyEnv.root.querySelector('.banner-error[role="alert"]').textContent,
      /初回クラウド同期の選択が未完了のため同期を中断しました/
    );
    assert.equal(JSON.parse(busyEnv.storage.getItem('janbo_auto_state_v1')).sessions.length, 1);
    assert.ok(busyEnv.root.querySelector('[data-account-pending-initial-sync]'));
    assert.ok(busyEnv.root.querySelector('[data-action="reopen-cloud-initial-sync"]'));

    // 再選択ボタンからモーダルを再表示し、アップロード通信中のモーダル閉鎖抑止を確認 (a-2)
    busyEnv.root.querySelector('[data-action="reopen-cloud-initial-sync"]').click();
    assert.equal(busyEnv.modalRoot.querySelector('#janbo-modal-title').textContent, '初回クラウド同期の選択');
    busyEnv.modalRoot.querySelector('[data-action="cloud-initial-upload"]').click();
    const uploadCloseBtn = busyEnv.modalRoot.querySelector('.modal-header [data-action="close-modal"]');
    assert.equal(uploadCloseBtn.disabled, true);
    assert.equal(uploadCloseBtn.getAttribute('aria-busy'), 'true');
    // 背景クリック・close-modal・Escape のいずれも通信中はモーダルを閉じない
    busyEnv.modalRoot.querySelector('[data-action="modal-backdrop"]').click();
    uploadCloseBtn.click();
    busyEnv.doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(busyEnv.modalRoot.querySelector('[role="dialog"]'));

    resolveUploadReq();
    await busyEnv.app.lastCloudActionResult();
    assert.equal(busyEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(busyEnv.root.querySelector('[data-account-pending-initial-sync]'), null);

    // (a-3) アカウント削除モーダル通信中のヘッダー✕・背景クリック・Escape 閉鎖抑止
    busyEnv.root.querySelector('[data-action="open-delete-account-modal"]').click();
    const delAgree = busyEnv.modalRoot.querySelector('#delete-account-confirm-check');
    delAgree.checked = true;
    delAgree.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    busyEnv.modalRoot.querySelector('[data-action="execute-delete-account"]').click();
    const delHeaderClose = busyEnv.modalRoot.querySelector('.modal-header [data-action="close-modal"]');
    const delExecBtn = busyEnv.modalRoot.querySelector('[data-action="execute-delete-account"]');
    assert.equal(delHeaderClose.disabled, true);
    assert.equal(delExecBtn.disabled, true);
    assert.equal(delExecBtn.getAttribute('aria-busy'), 'true');
    busyEnv.modalRoot.querySelector('[data-action="modal-backdrop"]').click();
    delHeaderClose.click();
    busyEnv.doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(busyEnv.modalRoot.querySelector('[role="dialog"]'));

    resolveDeleteReq();
    await busyEnv.app.lastCloudActionResult();
    assert.equal(busyEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(busyEnv.app.cloudClient().isAuthenticated(), false);
  });

  it('初回自分登録モーダルの任意アカウントログイン導線（非file表示・file非表示・メール遷移・Apple直接ログイン成功/ローカル有り統合切替・認証/読込失敗時エラーと再試行・通信中抑止）を検証する (RULE-00500-003 / RULE-00400-009)', async () => {
    // 1. file: プロトコル環境ではログイン導線を表示しない（RULE-CLD-001）
    const fileEnv = mountTestApp(undefined, {
      location: { protocol: 'file:' },
      appleAuthProvider: async () => ({
        idToken: 'unused',
        authorizationCode: 'unused',
      }),
    });
    assert.ok(fileEnv.modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    assert.equal(fileEnv.modalRoot.querySelector('[data-initial-self-cloud-login]'), null);
    assert.equal(fileEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]'), null);
    assert.equal(fileEnv.modalRoot.querySelector('[data-action="initial-self-email-login"]'), null);

    // 2. 非 file:・Apple未提供環境では「メールでログイン」のみ表示し、押下でモーダルを閉じて 00400 のアカウントタブを初期選択する (RULE-00400-009)
    const webNoAppleEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      fetch: async () => createJsonResponse(200, {}),
    });
    assert.ok(webNoAppleEnv.modalRoot.querySelector('[data-initial-self-cloud-login]'));
    assert.equal(webNoAppleEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]'), null);
    const emailLoginBtn = webNoAppleEnv.modalRoot.querySelector('[data-action="initial-self-email-login"]');
    assert.ok(emailLoginBtn);
    assert.equal(emailLoginBtn.textContent.trim(), 'メールでログイン');
    assert.equal(webNoAppleEnv.modalRoot.querySelectorAll('.btn-primary').length, 1);

    emailLoginBtn.click();
    assert.equal(webNoAppleEnv.modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(
      webNoAppleEnv.root.querySelector('.first-tier-nav [data-action="switch-screen"][data-screen="00400"]').getAttribute('aria-current'),
      'page'
    );
    assert.equal(
      webNoAppleEnv.root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="account"]').getAttribute('aria-selected'),
      'true'
    );
    assert.ok(webNoAppleEnv.root.querySelector('[data-ledger-panel="account"]'));

    // 3. Apple提供環境: 認証キャンセル/401エラー → 認証成功・bootstrap 503失敗 → 再試行ボタン表示＆再試行成功でモーダル自動閉鎖と通信中抑止を検証
    let appleAuthAttempt = 0;
    let bootstrapFailOnce = true;
    let resolveBootstrapGate = null;
    const bootstrapGatePromise = new Promise((resolve) => {
      resolveBootstrapGate = resolve;
    });
    let authCallCount = 0;
    let bootstrapCallCount = 0;

    const appleEnv = mountTestApp(undefined, {
      location: { protocol: 'https:' },
      appleAuthProvider: async () => {
        appleAuthAttempt += 1;
        if (appleAuthAttempt === 1) {
          throw new Error('Sign in with Apple がキャンセルされました。');
        }
        return {
          idToken: `apple-init-token-${appleAuthAttempt}`,
          authorizationCode: `apple-init-code-${appleAuthAttempt}`,
          displayName: '初回アップル',
        };
      },
      fetch: async (url) => {
        if (url === '/api/v1/auth/apple') {
          authCallCount += 1;
          if (authCallCount === 1) {
            return createJsonResponse(401, {
              error: { code: 'INVALID_APPLE_TOKEN', message: 'Apple 認証トークンが不正です。' },
            });
          }
          return createJsonResponse(200, {
            accessToken: 'at-init-apple',
            accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
            refreshToken: 'rt-init-apple',
            refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
            user: {
              userId: 'u-init-apple',
              friendCode: 'INIT1234',
              displayName: '初回アップル',
              userStatus: 'ACTIVE',
            },
          });
        }
        if (url === '/api/v1/sync/bootstrap') {
          bootstrapCallCount += 1;
          if (bootstrapFailOnce) {
            bootstrapFailOnce = false;
            return createJsonResponse(503, {
              error: { code: 'SERVICE_UNAVAILABLE', message: 'クラウド読込に失敗しました。' },
            });
          }
          await bootstrapGatePromise;
          return createJsonResponse(200, {
            account: {
              user: {
                userId: 'u-init-apple',
                friendCode: 'INIT1234',
                displayName: '初回アップル',
                userStatus: 'ACTIVE',
                registeredDatetime: '2026-06-01T00:00:00.000Z',
                lockVersion: 1,
              },
              authProviders: [
                { authProviderType: 'APPLE', emailAddress: null, linkedDatetime: '2026-06-01T00:00:00.000Z' },
              ],
            },
            guests: [
              { guestPlayerId: 'g-init-1', playerName: '同期済相手', linkedUserId: null, linkedDatetime: null, lockVersion: 1 },
            ],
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

    assert.ok(appleEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]'));
    assert.ok(appleEnv.modalRoot.querySelector('[data-action="initial-self-email-login"]'));
    assert.equal(appleEnv.modalRoot.querySelectorAll('.btn-primary').length, 1);

    // (a) Apple認証キャンセル時はモーダルを閉じずモーダル内エラーバナー＋トーストを表示し、背面エラーは二重表示しない
    appleEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]').click();
    await appleEnv.app.lastCloudActionResult();
    assert.ok(appleEnv.modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    assert.match(appleEnv.modalRoot.querySelector('[data-initial-self-error]').textContent, /キャンセル/);
    assert.match(appleEnv.toastRoot.textContent, /キャンセル/);
    assert.equal(appleEnv.root.querySelector('.banner-error'), null);

    // (b) サーバー認証エラー (401) 時もモーダル維持・モーダル内エラー表示
    appleEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]').click();
    await appleEnv.app.lastCloudActionResult();
    assert.ok(appleEnv.modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    assert.match(appleEnv.modalRoot.querySelector('[data-initial-self-error]').textContent, /Apple 認証トークンが不正/);
    assert.equal(appleEnv.root.querySelector('.banner-error'), null);

    // (c) 認証成功後に bootstrap が 503 失敗 → モーダルを閉じずローカル登録欄・JSON取込を非表示にして再試行ボタンを唯一の .btn-primary として表示し、暗黙補完しない
    appleEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]').click();
    await appleEnv.app.lastCloudActionResult();
    assert.equal(appleEnv.app.cloudClient().isAuthenticated(), true);
    assert.ok(appleEnv.modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    assert.match(appleEnv.modalRoot.querySelector('[data-initial-self-error]').textContent, /クラウド読込に失敗/);
    assert.equal(appleEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]'), null);
    assert.equal(appleEnv.modalRoot.querySelector('#initial-self-name-input'), null);
    assert.equal(appleEnv.modalRoot.querySelector('#initial-self-json-import'), null);
    assert.equal(appleEnv.modalRoot.querySelector('button[type="submit"]'), null);
    const retryBtn = appleEnv.modalRoot.querySelector('[data-action="initial-self-retry-bootstrap"]');
    assert.ok(retryBtn);
    assert.equal(retryBtn.classList.contains('btn-primary'), true);
    assert.equal(appleEnv.modalRoot.querySelectorAll('.btn-primary').length, 1);

    // 認証済み状態でフォーム直接送信が発火してもローカル登録を拒否しプレイヤー0人を維持する
    appleEnv.modalRoot.querySelector('form[data-modal-form="initial-self"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.match(appleEnv.modalRoot.querySelector('[data-initial-self-error]').textContent, /ローカル登録は実行できません/);
    const preRetryState = JSON.parse(appleEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(preRetryState.players.length, 0);
    assert.equal(preRetryState.selfPlayerId, null);

    // (d) 再試行通信中はモーダル閉鎖抑止・二重送信抑止され、完了後にモーダル自動閉鎖＋クラウドデータ反映
    retryBtn.click();
    const busyRetryBtn = appleEnv.modalRoot.querySelector('[data-action="initial-self-retry-bootstrap"]');
    const busyCloseBtn = appleEnv.modalRoot.querySelector('.modal-header [data-action="close-modal"]');
    assert.equal(busyRetryBtn.disabled, true);
    assert.equal(busyRetryBtn.getAttribute('aria-busy'), 'true');
    assert.equal(busyCloseBtn.disabled, true);
    // 通信中に連打・背景クリック・Escape を試みても閉じない・再送信されない
    busyRetryBtn.click();
    appleEnv.modalRoot.querySelector('[data-action="modal-backdrop"]').click();
    appleEnv.doc.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.ok(appleEnv.modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    assert.equal(bootstrapCallCount, 2);

    resolveBootstrapGate();
    await appleEnv.app.lastCloudActionResult();
    assert.equal(appleEnv.modalRoot.querySelector('[role="dialog"]'), null);
    const syncedState = JSON.parse(appleEnv.storage.getItem('janbo_auto_state_v1'));
    assert.equal(syncedState.selfPlayerId, 'u-init-apple');
    assert.ok(syncedState.players.some((p) => p.name === '初回アップル'));
    assert.ok(syncedState.players.some((p) => p.name === '同期済相手'));

    // 4. プレイヤー0人だがカスタムルールが存在する端末で初回モーダルから Apple ログインした場合は初回統合確認モーダルへ切り替わる (RULE-CLD-003)
    const customRuleEnv = mountTestApp(
      (store) => {
        store.load();
        store.duplicateRule('rule-one-three', 'rule-local-custom', 'ローカル独自ルール');
      },
      {
        location: { protocol: 'https:' },
        appleAuthProvider: async () => ({
          idToken: 'apple-custom-rule-token',
          authorizationCode: 'apple-custom-rule-code',
          displayName: 'カスタム太郎',
        }),
        fetch: async (url) => {
          if (url === '/api/v1/auth/apple') {
            return createJsonResponse(200, {
              accessToken: 'at-custom-rule',
              accessTokenExpiresAt: '2026-07-01T00:15:00.000Z',
              refreshToken: 'rt-custom-rule',
              refreshTokenExpiresAt: '2026-07-31T00:00:00.000Z',
              user: {
                userId: 'u-custom-rule',
                friendCode: 'CUST1234',
                displayName: 'カスタム太郎',
                userStatus: 'ACTIVE',
              },
            });
          }
          if (url === '/api/v1/sync/bootstrap') {
            return createJsonResponse(200, {
              account: {
                user: {
                  userId: 'u-custom-rule',
                  friendCode: 'CUST1234',
                  displayName: 'カスタム太郎',
                  userStatus: 'ACTIVE',
                  registeredDatetime: '2026-06-01T00:00:00.000Z',
                  lockVersion: 1,
                },
                authProviders: [
                  { authProviderType: 'APPLE', emailAddress: null, linkedDatetime: '2026-06-01T00:00:00.000Z' },
                ],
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
      }
    );
    assert.ok(customRuleEnv.modalRoot.querySelector('form[data-modal-form="initial-self"]'));
    customRuleEnv.modalRoot.querySelector('[data-action="initial-self-apple-login"]').click();
    await customRuleEnv.app.lastCloudActionResult();
    assert.equal(
      customRuleEnv.modalRoot.querySelector('#janbo-modal-title').textContent,
      '初回クラウド同期の選択'
    );
  });
});

describe('UI検証: 3人麻雀セット (THREE_PLAYER) 全画面一貫フロー (RULE-00100-001〜019 / RULE-00200-002〜007 / RULE-00400-004/013 / RULE-00500-002/004 / RULE-00600-001〜004 / RULE-00700-001 / SCN-MJA-022)', () => {
  it('00400 計算ルールタブの 4人用/3人用 切替・3人用ルール作成(ウマ3枠)・複製・既存ルール形式変更不可・参照中削除不可・形式別最後の1件削除不可を検証する', () => {
    const { root, modalRoot, storage } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.createSession({
        id: 'sess-ref-sanma',
        date: '2026-08-01',
        gameFormat: 'THREE_PLAYER',
        ruleId: 'rule-sanma-0-30',
        playerIds: ['p1', 'p2', 'p3'],
        rate: 50,
        chipPrice: 100,
      });
    });

    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();

    // 初期状態は 4人用（プリセット5種）のみ表示
    const fourBtn = root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="FOUR_PLAYER"]');
    const threeBtn = root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="THREE_PLAYER"]');
    assert.equal(fourBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(threeBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(root.querySelectorAll('[data-ledger-rule-row]').length, 5);

    // 3人用へ切替 → 三麻プリセット3種のみ表示
    threeBtn.click();
    assert.equal(
      root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="THREE_PLAYER"]').getAttribute('aria-pressed'),
      'true'
    );
    const sanmaRows = root.querySelectorAll('[data-ledger-rule-row]');
    assert.equal(sanmaRows.length, 3);
    assert.deepEqual(
      sanmaRows.map((el) => el.dataset.ledgerRuleRow),
      ['rule-sanma-0-20', 'rule-sanma-0-30', 'rule-sanma-simple']
    );

    // 参照中ルール（rule-sanma-0-30）は編集モーダルで削除ボタン非表示、かつ既存ルールの形式変更不可
    root.querySelector('[data-action="open-edit-rule"][data-rule-id="rule-sanma-0-30"]').click();
    assert.equal(modalRoot.querySelector('[data-action="confirm-delete-rule"]'), null);
    assert.equal(modalRoot.querySelector('select[name="gameFormat"]'), null);
    // 隠しフィールドを不正に FOUR_PLAYER へ書き換えて送信しても拒否され THREE_PLAYER のまま維持される
    modalRoot.querySelector('input[name="gameFormat"]').value = 'FOUR_PLAYER';
    modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(modalRoot.querySelector('[role="dialog"]'), '既存ルールの形式変更はエラーで拒否されること');
    const storedRefRule = JSON.parse(storage.getItem('janbo_auto_state_v1')).rules.find(
      (r) => r.id === 'rule-sanma-0-30'
    );
    assert.equal(storedRefRule.gameFormat, 'THREE_PLAYER');
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 3人用選択中の新規作成は THREE_PLAYER・ウマ3順位のみ（uma3 非表示）・先頭追加
    root.querySelector('[data-action="open-new-rule"]').click();
    assert.equal(modalRoot.querySelector('[data-rule-modal-format]').dataset.ruleModalFormat, 'THREE_PLAYER');
    assert.equal(modalRoot.querySelector('[data-rule-modal-format-label]').textContent, '3人用');
    assert.ok(modalRoot.querySelector('input[name="uma0"]'));
    assert.ok(modalRoot.querySelector('input[name="uma1"]'));
    assert.ok(modalRoot.querySelector('input[name="uma2"]'));
    assert.equal(modalRoot.querySelector('input[name="uma3"]'), null);

    const nameInput = modalRoot.querySelector('#rule-name-input');
    nameInput.value = '三麻カスタム0-25';
    nameInput.dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.match(modalRoot.querySelector('[data-rule-preview]').textContent, /1位.*2位.*3位/);
    assert.doesNotMatch(modalRoot.querySelector('[data-rule-preview]').textContent, /4位/);
    modalRoot.querySelector('input[name="uma0"]').value = '25';
    modalRoot.querySelector('input[name="uma1"]').value = '0';
    modalRoot.querySelector('input[name="uma2"]').value = '-25';
    modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    const afterCreateRows = root.querySelectorAll('[data-ledger-rule-row]');
    assert.equal(afterCreateRows.length, 4);
    assert.equal(afterCreateRows[0].querySelector('.flat-row-name').textContent, '三麻カスタム0-25');

    // 複製も複製元形式（THREE_PLAYER）を維持して先頭追加
    const createdRuleId = afterCreateRows[0].dataset.ledgerRuleRow;
    root.querySelector(`[data-action="open-duplicate-rule"][data-rule-id="${createdRuleId}"]`).click();
    assert.equal(modalRoot.querySelector('[data-rule-modal-format]').dataset.ruleModalFormat, 'THREE_PLAYER');
    assert.equal(modalRoot.querySelector('input[name="uma3"]'), null);
    modalRoot.querySelector('form[data-modal-form="rule"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(root.querySelectorAll('[data-ledger-rule-row]').length, 5);

    // 参照中の対局を削除した後、3人用ルールを残り1件まで削除すると最後の1件は削除ボタン非表示になる（4人用は5件のまま独立）
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-session"][data-session-id="sess-ref-sanma"]').click();
    root.querySelector('[data-action="open-edit-session"]').click();
    modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    root.querySelector('[data-action="switch-ledger-tab"][data-ledger-tab="rules"]').click();
    root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="THREE_PLAYER"]').click();

    while (root.querySelectorAll('[data-ledger-rule-row]').length > 1) {
      const targetId = root.querySelectorAll('[data-ledger-rule-row]')[0].dataset.ledgerRuleRow;
      root.querySelector(`[data-action="open-edit-rule"][data-rule-id="${targetId}"]`).click();
      assert.ok(modalRoot.querySelector('[data-action="confirm-delete-rule"]'));
      modalRoot.querySelector('[data-action="confirm-delete-rule"]').click();
      modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    }
    const lastSanmaId = root.querySelectorAll('[data-ledger-rule-row]')[0].dataset.ledgerRuleRow;
    root.querySelector(`[data-action="open-edit-rule"][data-rule-id="${lastSanmaId}"]`).click();
    assert.equal(modalRoot.querySelector('[data-action="confirm-delete-rule"]'), null);
    modalRoot.querySelector('[data-action="close-modal"]').click();
    root.querySelector('[data-action="switch-ledger-rule-format"][data-game-format="FOUR_PLAYER"]').click();
    assert.equal(root.querySelectorAll('[data-ledger-rule-row]').length, 5);
  });

  it('新規対局・対局設定モーダルの4人/3人切替・0半荘時形式/入力方式切替・参加3〜5人制約・半荘後ロック・00100/00200 3人回し入力と集計＆テキストコピー・00500三麻バッジと形式フィルターを検証する', () => {
    const { root, modalRoot, toastRoot } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      store.addPlayer({ id: 'p6', name: '六郎' });
      // 4人セット対局を1件作成（ルール調整あり・比較用）
      store.createSession({
        id: 'sess-4p-base',
        date: '2025-12-10',
        gameFormat: 'FOUR_PLAYER',
        ruleId: 'rule-one-three',
        ruleAdjustment: { tieRule: 'seat' },
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 100,
      });
      store.addHalfGame('sess-4p-base', {
        id: 'g-4p-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 45000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 15000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
    }, { referenceDate: '2026-08-15' });

    // 1. 新規対局作成モーダル: 直近対局の 4人セット（ルール調整あり）が初期選択 → 3人セット へ切替で 3人用ルールのみ表示・調整リセット
    root.querySelector('[data-action="open-new-session"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FOUR_PLAYER"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(modalRoot.querySelectorAll('#session-rule-input option').length, 5);
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));

    modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="THREE_PLAYER"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="THREE_PLAYER"]').getAttribute('aria-pressed'),
      'true'
    );
    assert.equal(modalRoot.querySelectorAll('#session-rule-input option').length, 3);
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-sanma-0-20');
    assert.equal(modalRoot.querySelector('[data-session-rule-adjusted]'), null);

    // 3人セット参加人数制約: 6人目選択は拒否（最大5人）、2人確定もエラー拒否
    modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    modalRoot.querySelector('[data-session-candidate-area] [data-player-id="p5"]').click();
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（5人）');
    modalRoot.querySelector('[data-session-candidate-area] [data-player-id="p6"]').click();
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（5人）');
    assert.match(toastRoot.textContent, /5人まで/);
    // 一旦2人にして適用→確定エラーを検証
    modalRoot.querySelector('[data-session-selected-list] [data-player-id="p5"]').click();
    modalRoot.querySelector('[data-session-selected-list] [data-player-id="p4"]').click();
    modalRoot.querySelector('[data-session-selected-list] [data-player-id="p3"]').click();
    modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    assert.equal(modalRoot.querySelector('[data-session-selected-count]').textContent, '参加メンバー（2人）');
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.ok(modalRoot.querySelector('form[data-modal-form="session"]'), '3人セットの2人確定はエラー拒否されること');
    assert.match(toastRoot.textContent, /3人以上5人以下/);

    // 4人回し（p1, p2, p3, p4）にして作成確定 → 00100 へ遷移
    modalRoot.querySelector('[data-action="open-session-member-picker"]').click();
    modalRoot.querySelector('[data-session-candidate-area] [data-player-id="p3"]').click();
    modalRoot.querySelector('[data-session-candidate-area] [data-player-id="p4"]').click();
    modalRoot.querySelector('[data-action="apply-session-member-picker"]').click();
    modalRoot.querySelector('form[data-modal-form="session"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('.session-header-sub').textContent, '0半荘 / 3麻0-20(トビあり・焼鳥なし)');

    // 2. 0半荘時の対局設定モーダル: 対局形式・入力方式切替が可能で、4人セットへ切替→初期候補（調整あり）適用、3人セットへ戻し→三麻候補適用、point→raw 切替も正常動作
    root.querySelector('[data-action="open-edit-session"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FOUR_PLAYER"]').disabled,
      false
    );
    modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FOUR_PLAYER"]').click();
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-one-three');
    assert.ok(modalRoot.querySelector('[data-session-rule-adjusted]'));
    modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="THREE_PLAYER"]').click();
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-sanma-0-20');
    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').click();
    assert.equal(modalRoot.querySelector('#session-rule-input'), null);
    modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="raw"]').click();
    assert.equal(modalRoot.querySelector('#session-rule-input').value, 'rule-sanma-0-20');
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 3. 00100 3人セット4人回し: 半荘ポップアップが3枠表示（is-three-player）・抜け番切替「参加3人:」表示・2人入力で3人目自動入力
    root.querySelector('[data-action="open-new-game-modal"]').click();
    assert.ok(modalRoot.querySelector('.inline-score-grid.is-three-player'));
    const scoreInputs = modalRoot.querySelectorAll('[data-inline-score]');
    assert.equal(scoreInputs.length, 3);
    assert.ok(modalRoot.querySelector('[data-participant-section]'));
    assert.match(modalRoot.querySelector('[data-participant-section]').textContent, /参加3人:/);

    scoreInputs[0].value = '450';
    scoreInputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    scoreInputs[1].value = '350';
    scoreInputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(scoreInputs[2].value, '250');
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelectorAll('.game-row').length, 1);
    assert.equal(root.querySelectorAll('.score-cell-absent').length, 1);
    assert.ok(root.querySelector('[data-action="open-fu-guide"]'));
    assert.ok(root.querySelector('[data-action="open-yaku-guide"]'));

    // 4. 半荘1件以上登録後は対局設定モーダルで対局形式・入力方式が非活性＋理由1行表示
    root.querySelector('[data-action="open-edit-session"]').click();
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-game-format"][data-game-format="FOUR_PLAYER"]').disabled,
      true
    );
    assert.equal(
      modalRoot.querySelector('[data-action="select-session-input-mode"][data-input-mode="point"]').disabled,
      true
    );
    assert.equal(
      modalRoot.querySelector('[data-input-mode-lock-note]').textContent.trim(),
      '半荘が登録されているため対局形式・入力方式は変更できません'
    );
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 5. 00200 対局集計: 参加メンバーの平均着順（1.00〜3.00）・抜け番0戦の「—」表示・テキストコピー出力
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('[data-settlement-avg-rank="p1"]').textContent, '1.00');
    assert.equal(root.querySelector('[data-settlement-avg-rank="p1"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-settlement-avg-rank="p2"]').textContent, '2.00');
    assert.equal(root.querySelector('[data-settlement-avg-rank="p2"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-settlement-avg-rank="p3"]').textContent, '3.00');
    assert.equal(root.querySelector('[data-settlement-avg-rank="p3"]').classList.contains('tone-negative'), true);
    assert.equal(root.querySelector('[data-settlement-avg-rank="p4"]').textContent, '—');
    assert.equal(root.querySelector('[data-settlement-avg-rank="p4"]').classList.contains('tone-zero'), true);

    root.querySelector('[data-action="copy-settlement-text"]').click();
    const copyTextarea = modalRoot.querySelector('[data-copy-textarea]');
    assert.ok(copyTextarea, '集計テキストコピー用ダイアログが開くこと');
    assert.match(copyTextarea.value, /【雀卓 集計】/);
    assert.match(copyTextarea.value, /平均着順 1\.00/);
    assert.match(copyTextarea.value, /平均着順 —/);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 6. 00500 対局一覧: 三麻バッジ・1着〜3着3行表示・フィルター(N)カウント連動と形式変更時の不一致ルールリセット
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    const cards = root.querySelectorAll('[data-session-card]');
    assert.equal(cards.length, 2);
    const sanmaCard = cards.find((c) => c.dataset.sessionGameFormat === 'THREE_PLAYER');
    const fourCard = cards.find((c) => c.dataset.sessionGameFormat === 'FOUR_PLAYER');
    assert.equal(sanmaCard.querySelector('[data-session-format-badge="THREE_PLAYER"]').textContent, '三麻');
    assert.equal(sanmaCard.querySelectorAll('[data-session-self-rank-row]').length, 3);
    assert.equal(sanmaCard.querySelector('[data-session-self-rank-row="4"]'), null);
    assert.equal(fourCard.querySelector('[data-session-format-badge]'), null);
    assert.equal(fourCard.querySelectorAll('[data-session-self-rank-row]').length, 4);

    // フィルターモーダル: 4人用ルールを選択後に「3人セット」へ切替えると不一致ルールが自動リセットされ、適用でフィルター(1)表示
    root.querySelector('[data-action="open-session-list-filter"]').click();
    const ruleSelect = modalRoot.querySelector('#session-filter-rule-input');
    ruleSelect.value = 'rule-one-three';
    ruleSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    const fmtSelect = modalRoot.querySelector('#session-filter-game-format-input');
    fmtSelect.value = 'THREE_PLAYER';
    fmtSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    assert.equal(modalRoot.querySelector('#session-filter-rule-input').value, '');
    modalRoot.querySelector('form[data-modal-form="session-list-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.equal(root.querySelector('[data-action="open-session-list-filter"]').textContent.trim(), 'フィルター(1)');
    assert.equal(root.querySelectorAll('[data-session-card]').length, 1);
    assert.equal(root.querySelector('[data-session-card]').dataset.sessionGameFormat, 'THREE_PLAYER');
    root.querySelector('[data-action="reset-session-list-filter"]').click();
    assert.equal(root.querySelector('[data-action="open-session-list-filter"]').textContent.trim(), 'フィルター');
    assert.equal(root.querySelectorAll('[data-session-card]').length, 2);

    // 7. CSS 定量基準確認（3人入力グリッド・ツールバー折り返し・3列ウマ入力幅）
    const cssSource = readFileSync(resolve(rootDir, 'src/ui/styles.css'), 'utf8');
    assert.match(cssSource, /\.inline-score-grid\.is-three-player\s*\{/);
    assert.match(cssSource, /\.session-list-toolbar\s*\{[^}]*flex-wrap:\s*wrap;/s);
    assert.match(cssSource, /\.form-grid-3\s+input\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;/s);
  });

  it('3人セット固定(抜け番非表示)・5人回し・ポイント入力(2人入力→3人目自動入力)・同点優先(2人/3人同点)・トビ・焼き鳥を検証する', () => {
    const { root, modalRoot } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      // 3人固定・席順優先・トビON・焼き鳥ONの3人用ルールを作成
      store.addRule({
        id: 'rule-sanma-full',
        name: '三麻席順トビ焼鳥',
        gameFormat: 'THREE_PLAYER',
        startPoints: 35000,
        returnPoints: 40000,
        uma: [20, 0, -20, null],
        roundingUnit: 1000,
        roundingMethod: 'goshya',
        tieRule: 'seat',
        tobiEnabled: true,
        tobiBonus: 10,
        hakoshita: true,
        yakitoriEnabled: true,
        yakitoriPenalty: 10,
        yakitoriMode: 'top',
      });
      // 3人固定セッション
      store.createSession({
        id: 'sess-3p-fixed',
        date: '2026-08-16',
        gameFormat: 'THREE_PLAYER',
        ruleId: 'rule-sanma-full',
        playerIds: ['p1', 'p2', 'p3'],
        rate: 50,
        chipPrice: 100,
      });
      // 5人回しセッション
      store.createSession({
        id: 'sess-3p-5rot',
        date: '2026-08-17',
        gameFormat: 'THREE_PLAYER',
        ruleId: 'rule-sanma-0-20',
        playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        rate: 50,
        chipPrice: 100,
      });
      // 3人ポイント入力セッション
      store.createSession({
        id: 'sess-3p-point',
        date: '2026-08-18',
        gameFormat: 'THREE_PLAYER',
        inputMode: 'point',
        ruleId: null,
        playerIds: ['p1', 'p2', 'p3'],
        rate: 50,
        chipPrice: 0,
      });
    });

    // 1. 3人固定セッション: 抜け番切替非表示・2人同点/3人同点優先・トビ・焼き鳥表示＆登録
    root.querySelector('[data-action="open-session"][data-session-id="sess-3p-fixed"]').click();
    root.querySelector('[data-action="open-new-game-modal"]').click();
    assert.equal(modalRoot.querySelector('[data-participant-section]'), null, '3人固定では抜け番切替非表示');
    assert.ok(modalRoot.querySelector('[data-yakitori-section]'), '焼き鳥ON時は焼き鳥欄表示');

    const inputs = modalRoot.querySelectorAll('[data-inline-score]');
    // 3人同点（350 / 350 / 350）→ ↑/↓ 操作付き同点優先セクション表示
    inputs[0].value = '350';
    inputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    inputs[1].value = '350';
    inputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(inputs[2].value, '350');
    assert.ok(modalRoot.querySelector('[data-tie-section]'));
    assert.equal(modalRoot.querySelectorAll('[data-action="move-tie-player"]').length, 6);

    // 2人同点（550 / 550 / -50）→ トビ飛ばし相手選択＆2人同点1タップ選択表示
    inputs[0].value = '550';
    inputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    inputs[1].value = '550';
    inputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(inputs[2].value, '-50');
    assert.ok(modalRoot.querySelector('[data-tobi-section]'), 'マイナス素点発生時は飛ばし相手選択表示');
    assert.equal(modalRoot.querySelectorAll('[data-action="set-tie-winner"]').length, 2);
    // p2を上位選択・飛ばし相手p1・焼き鳥p3を指定して確定
    modalRoot.querySelector('[data-action="set-tie-winner"][data-player-id="p2"]').click();
    const tobiSelect = modalRoot.querySelector('[data-action="change-busted-by"][data-player-id="p3"]');
    tobiSelect.value = 'p1';
    tobiSelect.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    modalRoot.querySelector('[data-action="toggle-inline-yakitori"][data-player-id="p3"]').click();
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelectorAll('.game-row').length, 1);

    // 2. 5人回しセッション: 場代割り勘初期値「参加半荘数で按分」・半荘ポップアップに5人分の抜け番切替表示
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-session"][data-session-id="sess-3p-5rot"]').click();
    root.querySelector('[data-action="switch-screen"][data-screen="00200"]').click();
    assert.equal(root.querySelector('#fee-split-select').value, 'games');
    root.querySelector('[data-action="switch-screen"][data-screen="00100"]').click();
    root.querySelector('[data-action="open-new-game-modal"]').click();
    assert.equal(modalRoot.querySelectorAll('[data-action="toggle-inline-participant"]').length, 5);
    modalRoot.querySelector('[data-action="close-modal"]').click();

    // 3. 3人ポイント入力セッション: 2人入力で3人目自動入力・合計 0.0pt で確定
    root.querySelector('header [data-action="switch-screen"][data-screen="00500"]').click();
    root.querySelector('[data-action="open-session"][data-session-id="sess-3p-point"]').click();
    root.querySelector('[data-action="open-new-game-modal"]').click();
    const ptInputs = modalRoot.querySelectorAll('[data-inline-score]');
    assert.equal(ptInputs.length, 3);
    ptInputs[0].value = '32.5';
    ptInputs[0].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    ptInputs[1].value = '-10.2';
    ptInputs[1].dispatchEvent(new FakeEvent('input', { bubbles: true }));
    assert.equal(ptInputs[2].value, '-22.3');
    modalRoot.querySelector('[data-keypad-key="submit"]').click();
    assert.equal(modalRoot.querySelector('[role="dialog"]'), null);
    assert.equal(root.querySelector('[data-score-footer-points="p3"]').textContent, '-22.3');
  });

  it('00600 通算成績・00700 対戦相手別成績の形式切替・不一致ルール解除・連対率(1〜2着)・推移粒度/対象年再判定・年別/月別推移と相手別成績の形式分離を検証する', () => {
    const { root, modalRoot } = mountTestApp((store) => {
      seedFivePlayersWithSelf(store);
      // 4人セット: 2025年と2026年の2年間（初期粒度「年別」）
      store.createSession({
        id: 'sess-4p-2025',
        date: '2025-11-10',
        gameFormat: 'FOUR_PLAYER',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 0,
      });
      store.addHalfGame('sess-4p-2025', {
        id: 'g-4p-2025-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 45000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 15000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
        ],
      });
      store.createSession({
        id: 'sess-4p-2026',
        date: '2026-02-10',
        gameFormat: 'FOUR_PLAYER',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 0,
      });
      store.addHalfGame('sess-4p-2026', {
        id: 'g-4p-2026-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 20000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 40000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
          { playerId: 'p4', seatOrder: 3, rawScore: 15000 },
        ],
      });

      // 3人セット: 2026年のみ（1年間なので初期粒度「月別」）、p1は1着1回・2着1回・3着1回 → 連対率 66.7%、平均着順 2.00
      store.createSession({
        id: 'sess-3p-2026',
        date: '2026-08-15',
        gameFormat: 'THREE_PLAYER',
        ruleId: 'rule-sanma-0-20',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 0,
      });
      store.addHalfGame('sess-3p-2026', {
        id: 'g-3p-1',
        entries: [
          { playerId: 'p1', seatOrder: 0, rawScore: 45000 },
          { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
        ],
      });
      store.addHalfGame('sess-3p-2026', {
        id: 'g-3p-2',
        entries: [
          { playerId: 'p2', seatOrder: 0, rawScore: 45000 },
          { playerId: 'p1', seatOrder: 1, rawScore: 35000 },
          { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
        ],
      });
      store.addHalfGame('sess-3p-2026', {
        id: 'g-3p-3',
        entries: [
          { playerId: 'p2', seatOrder: 0, rawScore: 45000 },
          { playerId: 'p3', seatOrder: 1, rawScore: 35000 },
          { playerId: 'p1', seatOrder: 2, rawScore: 25000 },
        ],
      });
    }, { referenceDate: '2026-08-20' });

    // 1. 00600 初期表示（4人セット・2年間）→ 4人戦成績・年別推移（2025, 2026）
    root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelector('[data-career-stats-card-title]').textContent, '4人戦成績');
    assert.equal(root.querySelectorAll('[data-career-rank-row]').length, 4);
    assert.equal(
      root.querySelector('[data-monthly-stats-card]').dataset.periodStatsGranularity,
      'yearly'
    );
    assert.equal(root.querySelectorAll('[data-yearly-row]').length, 2);

    // 4人用ルールで絞り込み後に 3人セット へ切替 → ルール自動解除・3人戦成績・連対率66.7%(1〜2着)・月別(2026年)へ自動再判定
    root.querySelector('[data-action="open-stats-filter"]').click();
    modalRoot.querySelector('#stats-filter-rule').value = 'rule-one-three';
    modalRoot.querySelector('form[data-modal-form="stats-filter"]').dispatchEvent(
      new FakeEvent('submit', { bubbles: true, cancelable: true })
    );
    assert.match(root.querySelector('[data-stats-filter-summary]').textContent, /4麻10-30\(トビあり・焼鳥なし\)/);

    root.querySelector('[data-action="set-stats-game-format"][data-game-format="THREE_PLAYER"]').click();
    assert.equal(root.querySelector('[data-career-stats-card-title]').textContent, '3人戦成績');
    assert.equal(root.querySelectorAll('[data-career-rank-row]').length, 3);
    assert.equal(root.querySelector('[data-career-rank-row="4"]'), null);
    assert.equal(root.querySelector('[data-summary-field="gamesPlayed"]').textContent, '3回');
    assert.equal(root.querySelector('[data-summary-field="rentaiRate"]').textContent, '66.7%');
    assert.equal(root.querySelector('[data-summary-field="averageRank"]').textContent, '2.00');
    assert.equal(root.querySelector('[data-summary-field="averageRank"]').classList.contains('tone-positive'), true);
    assert.equal(root.querySelector('[data-stats-filter-meta]'), null);
    assert.equal(
      root.querySelector('[data-monthly-stats-card]').dataset.periodStatsGranularity,
      'monthly'
    );
    assert.equal(root.querySelector('[data-monthly-target-year]').textContent, '2026年');
    assert.equal(root.querySelectorAll('[data-monthly-row]').length, 1);
    assert.equal(root.querySelector('[data-monthly-row]').dataset.monthlyRow, '2026-08');

    // 2. 00700 対戦相手別成績へ遷移すると 3人セット が引き継がれ、抜け番の p4 は含まれず p2・p3 のみ表示
    root.querySelector('[data-action="open-opponent-stats"]').click();
    assert.equal(
      root.querySelector('[data-action="set-stats-game-format"][data-game-format="THREE_PLAYER"]').getAttribute('aria-pressed'),
      'true'
    );
    const oppCards3p = root.querySelectorAll('[data-opponent-card]').map((el) => el.dataset.opponentCard);
    assert.equal(oppCards3p.length, 2);
    assert.equal(oppCards3p.includes('p4'), false);

    // 3. 00700 上で 4人セット へ切り替えると p4 を含む3人表示になり、00600 へ戻っても 4人セット（年別）が引き継がれる
    root.querySelector('[data-action="set-stats-game-format"][data-game-format="FOUR_PLAYER"]').click();
    assert.equal(root.querySelectorAll('[data-opponent-card]').length, 3);
    root.querySelector('[data-action="switch-screen"][data-screen="00600"]').click();
    assert.equal(root.querySelector('[data-career-stats-card-title]').textContent, '4人戦成績');
    assert.equal(
      root.querySelector('[data-monthly-stats-card]').dataset.periodStatsGranularity,
      'yearly'
    );
  });
});
