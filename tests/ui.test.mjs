import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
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
      setProperty(prop, val) {
        this[prop] = val;
      },
    };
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
function mountTestApp(seedFn) {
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

  const app = new JanboApp({ root, modalRoot, toastRoot, storage });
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

    // 2. デスクトップ表・モバイルカードの双方で「場代精算」（+3,000円 標準色 / -1,000円 赤字 / 0円 補助色）が表示されること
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

  it('00100のスコア表下に符計算・役一覧ボタンを表示して各モーダル操作でき、トップへ戻るボタンで先頭へスクロールできることを検証する', () => {
    const { root, modalRoot } = mountTestApp();

    // 対局を開き、スコア表(.score-card)の直下に符計算・役一覧ボタンが配置されていること
    root.querySelector('[data-action="open-session"][data-session-id="sess-sample-1"]').click();
    const mainChildren = root.querySelector('#main-content').children;
    assert.equal(mainChildren[0].classList.contains('score-card'), true);
    assert.equal(mainChildren[1].hasAttribute('data-score-guide-actions'), true);
    assert.equal(root.querySelectorAll('.btn-primary').length, 1);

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
