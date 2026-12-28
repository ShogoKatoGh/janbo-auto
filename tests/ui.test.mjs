import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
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

describe('UI検証: 対局一覧画面 (00500) のプレイヤー別通算平均着順一覧', () => {
  it('実績保持者0人（対局0件および半荘0件対局のみ）のときは通算平均着順セクションを非表示とする', () => {
    const emptyEnv = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
    });
    assert.equal(emptyEnv.root.querySelector('[data-average-rank-section]'), null);

    const noGameEnv = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-no-halfgame',
        title: '半荘0件の対局',
        date: '2026-05-01',
        ruleId: 'rule-one-three',
        playerIds: ['p1', 'p2', 'p3', 'p4'],
        rate: 50,
        chipPrice: 200,
      });
    });
    assert.ok(noGameEnv.root.querySelector('[data-action="open-session"]'));
    assert.equal(noGameEnv.root.querySelector('[data-average-rank-section]'), null);
  });

  it('1戦以上プレイヤーの3段階整列・小数第2位固定・標準文字色・符号なし・初期10人上限と10人単位の段階表示を検証する', () => {
    const { root, modalRoot } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      for (let i = 5; i <= 26; i += 1) {
        store.addPlayer({ id: `p${i}`, name: `メンバー${String(i).padStart(2, '0')}` });
      }
      // p26 は未参加0戦のまま残し、p1〜p25 の25人に実績を作る
      const groups = [
        ['s1', 'rule-one-three', ['p4', 'p3', 'p2', 'p1']],
        ['s2', 'rule-gotto', ['p5', 'p6', 'p7', 'p8']],
        ['s3', 'rule-gotto', ['p9', 'p10', 'p11', 'p12']],
        ['s4', 'rule-gotto', ['p13', 'p14', 'p15', 'p16']],
        ['s5', 'rule-gotto', ['p17', 'p18', 'p19', 'p20']],
        ['s6', 'rule-gotto', ['p21', 'p22', 'p23', 'p24']],
        ['s7', 'rule-gotto', ['p1', 'p25', 'p2', 'p3']],
      ];
      for (const [sid, ruleId, pids] of groups) {
        store.createSession({
          id: sid,
          title: sid,
          date: '2026-05-10',
          ruleId,
          playerIds: pids,
          rate: 50,
          chipPrice: 0,
        });
        if (sid === 's1') {
          // 同点折半: p2, p1 同点トップ(1.5位), p4(3位), p3(4位)
          store.addHalfGame(sid, {
            id: `g-${sid}`,
            entries: [
              { playerId: 'p2', seatOrder: 0, rawScore: 35000 },
              { playerId: 'p1', seatOrder: 1, rawScore: 35000 },
              { playerId: 'p4', seatOrder: 2, rawScore: 20000 },
              { playerId: 'p3', seatOrder: 3, rawScore: 10000 },
            ],
          });
        } else {
          store.addHalfGame(sid, {
            id: `g-${sid}`,
            entries: [
              { playerId: pids[0], seatOrder: 0, rawScore: 40000 },
              { playerId: pids[1], seatOrder: 1, rawScore: 30000 },
              { playerId: pids[2], seatOrder: 2, rawScore: 20000 },
              { playerId: pids[3], seatOrder: 3, rawScore: 10000 },
            ],
          });
        }
      }
    });

    const section = root.querySelector('[data-average-rank-section]');
    assert.ok(section);

    // 初期表示は上限10人、残り15人
    let rows = section.querySelectorAll('[data-average-rank-row]');
    assert.equal(rows.length, 10);
    let loadMoreBtn = section.querySelector('[data-action="load-more-average-ranks"]');
    assert.ok(loadMoreBtn);
    assert.equal(loadMoreBtn.textContent, 'さらに表示（残り 15人）');

    // 先頭行の書式・クラス検証（p5: 1.00 / 1戦、標準文字色 tone-positive、tabular-nums .num、先頭符号なし）
    const firstRow = rows[0];
    assert.equal(firstRow.dataset.averageRankRow, 'p5');
    const valEl = firstRow.querySelector('[data-average-rank-value]');
    const gamesEl = firstRow.querySelector('[data-average-rank-games]');
    assert.equal(valEl.textContent, '1.00');
    assert.equal(valEl.classList.contains('num'), true);
    assert.equal(valEl.classList.contains('tone-positive'), true);
    assert.equal(gamesEl.textContent, '1戦');
    assert.equal(gamesEl.classList.contains('num'), true);
    assert.equal(gamesEl.classList.contains('tone-positive'), true);

    // p1: (1.5 + 1) / 2 = 1.25（2戦）が7番目（1.00の5人 p5,p9,p13,p17,p21 の次）に入ること
    assert.equal(rows[5].dataset.averageRankRow, 'p1');
    assert.equal(rows[5].querySelector('[data-average-rank-value]').textContent, '1.25');
    assert.equal(rows[5].querySelector('[data-average-rank-games]').textContent, '2戦');

    // 1回目の「さらに表示」で20人表示・残り5人
    loadMoreBtn.click();
    rows = section.querySelectorAll('[data-average-rank-row]');
    assert.equal(rows.length, 20);
    loadMoreBtn = section.querySelector('[data-action="load-more-average-ranks"]');
    assert.ok(loadMoreBtn);
    assert.equal(loadMoreBtn.textContent, 'さらに表示（残り 5人）');

    // 2回目の「さらに表示」で25人全件表示・ボタン消滅・未参加p26非表示
    loadMoreBtn.click();
    rows = section.querySelectorAll('[data-average-rank-row]');
    assert.equal(rows.length, 25);
    assert.equal(section.querySelector('[data-action="load-more-average-ranks"]'), null);
    assert.equal(rows.some((r) => r.dataset.averageRankRow === 'p26'), false);

    // 設定画面へ遷移して戻ると初期上限10人にリセットされる
    root.querySelector('[data-action="switch-screen"][data-screen="00400"]').click();
    // 設定画面およびルール作成モーダルにはアプリ内数値キーパッドを適用しない（省略境界）
    assert.equal(root.querySelector('[data-numeric-keypad]'), null);
    root.querySelector('[data-action="switch-screen"][data-screen="00500"]').click();
    assert.equal(root.querySelectorAll('[data-average-rank-row]').length, 10);

    // 「さらに表示」で20人に展開したあと、対局を開いて対局削除で 00500 へ遷移した際も上限10人へリセットされる
    root.querySelector('[data-action="load-more-average-ranks"]').click();
    assert.equal(root.querySelectorAll('[data-average-rank-row]').length, 20);
    root.querySelector('[data-action="open-session"][data-session-id="s7"]').click();
    root.querySelector('[data-action="open-edit-session"]').click();
    modalRoot.querySelector('[data-action="confirm-delete-session"]').click();
    modalRoot.querySelector('[data-action="confirm-modal-ok"]').click();
    assert.equal(root.querySelectorAll('[data-average-rank-row]').length, 10);
    assert.equal(
      root.querySelector('[data-action="load-more-average-ranks"]').textContent,
      'さらに表示（残り 14人）'
    );

    // 10人ちょうどのときは「さらに表示」ボタンを表示しない
    const exact10Env = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      for (let i = 5; i <= 10; i += 1) {
        store.addPlayer({ id: `p${i}`, name: `十人検証${i}` });
      }
      for (const [sid, pids] of [
        ['sx1', ['p1', 'p2', 'p3', 'p4']],
        ['sx2', ['p5', 'p6', 'p7', 'p8']],
        ['sx3', ['p9', 'p10', 'p1', 'p2']],
      ]) {
        store.createSession({ id: sid, title: sid, date: '2026-05-11', ruleId: 'rule-gotto', playerIds: pids, rate: 50, chipPrice: 0 });
        store.addHalfGame(sid, {
          id: `g-${sid}`,
          entries: pids.map((pid, idx) => ({ playerId: pid, seatOrder: idx, rawScore: 40000 - idx * 10000 })),
        });
      }
    });
    const exact10Sec = exact10Env.root.querySelector('[data-average-rank-section]');
    assert.equal(exact10Sec.querySelectorAll('[data-average-rank-row]').length, 10);
    assert.equal(exact10Sec.querySelector('[data-action="load-more-average-ranks"]'), null);
  });
});

describe('UI検証: 対局精算画面 (00200) の平均着順表示とスコア帳 (00100) 集計表の分離', () => {
  it('精算画面のデスクトップ表・モバイルカード双方に平均着順（1戦以上は小数第2位標準色、0戦は—補助色）を表示し、スコア帳には表示しない', () => {
    const { root } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.addPlayer({ id: 'p5', name: '抜け番メンバー' });
      store.createSession({
        id: 's-settle',
        title: '5人回し精算検証',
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
  });
});

describe('UI検証: 半荘・チップポップアップのアプリ内数値キーパッドと高さ固定 (RULE-00100-016)', () => {
  it('半荘追加・編集ポップアップでOSキーボード抑止・select()非呼出・1打鍵上書き・自動計算連動・物理キーボード併用・主操作1箇所限定を検証する', () => {
    const { root, modalRoot, pressPhysicalKey } = mountTestApp((store) => {
      store.initializeEmpty({ confirmed: true });
      store.createSession({
        id: 's-keypad',
        title: 'キーパッド検証対局',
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
        title: 'チップキーパッド検証',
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
});
