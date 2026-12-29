import { MahjongTile } from './MahjongTile.js';

/**
 * 符計算および役一覧モーダルに表示する1件の麻雀牌姿図解を表す不変データ構造クラスである。
 * 面子・雀頭・待ち単位の牌グループ列と任意見出しを保持し、枚数整合性の検証・読み上げラベル生成・HTML描画を担う。
 */
export class MahjongHandDiagram {
  /** @type {string|null} */
  #caption;
  /** @type {ReadonlyArray<ReadonlyArray<{ tile: MahjongTile, sideways: boolean, winning: boolean }>>} */
  #groups;

  /**
   * 牌姿記法文字列と見出しを検証して牌姿図解オブジェクトを生成する。
   * 記法は `|` で面子グループを区切り、空白で各牌を区切り、先頭 `~` を横向き副露牌、先頭 `+` を和了牌として解釈する。
   * @param {{ notation: string, caption?: string|null }} params 牌姿図解の定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('牌姿図解の定義はオブジェクトである必要がある');
    }
    const { notation, caption = null } = params;
    if (typeof notation !== 'string' || notation.trim().length === 0) {
      throw new Error('牌姿記法文字列は非空文字列である必要がある');
    }
    if (caption !== null && (typeof caption !== 'string' || caption.trim().length === 0)) {
      throw new Error('牌姿図解の見出しは null または非空文字列である必要がある');
    }

    const rawGroups = notation.split('|');
    const parsedGroups = [];
    const faceCounts = new Map();

    for (const rawGroup of rawGroups) {
      const tokens = rawGroup.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) {
        throw new Error(`牌姿記法に空の面子グループが含まれている: ${notation}`);
      }
      const entries = [];
      for (const token of tokens) {
        let rest = token;
        let sideways = false;
        let winning = false;
        while (rest.startsWith('~') || rest.startsWith('+')) {
          if (rest.startsWith('~')) {
            if (sideways) {
              throw new Error(`横向き修飾子 ~ が重複している: ${token}`);
            }
            sideways = true;
            rest = rest.slice(1);
          } else if (rest.startsWith('+')) {
            if (winning) {
              throw new Error(`和了牌修飾子 + が重複している: ${token}`);
            }
            winning = true;
            rest = rest.slice(1);
          }
        }
        if (rest.length === 0) {
          throw new Error(`牌コードが欠落している: ${token}`);
        }
        const tile = MahjongTile.of(rest);
        if (!tile.isBack()) {
          const nextCount = (faceCounts.get(tile.code()) ?? 0) + 1;
          if (nextCount > 4) {
            throw new Error(`同一牌 ${tile.code()} が5枚以上指定されている: ${notation}`);
          }
          faceCounts.set(tile.code(), nextCount);
        }
        entries.push(Object.freeze({ tile, sideways, winning }));
      }
      parsedGroups.push(Object.freeze(entries));
    }

    this.#caption = caption === null ? null : caption.trim();
    this.#groups = Object.freeze(parsedGroups);
    Object.freeze(this);
  }

  /**
   * 図解の補足見出し文字列（未設定時は `null`）を返す。
   * 複数の比較図解を並べる行の識別ラベル表示に用いる。
   * @returns {string|null} 図解見出しまたは `null`
   */
  caption() {
    return this.#caption;
  }

  /**
   * 図解に含まれる牌の合計枚数を返す。
   * 手牌構成役の規定枚数（14枚・槓子役17〜18枚）の検証に用いる。
   * @returns {number} 合計牌枚数
   */
  tileCount() {
    let total = 0;
    for (const group of this.#groups) {
      total += group.length;
    }
    return total;
  }

  /**
   * 図解内で最も多く使用されている同一表面牌の枚数を返す。
   * 麻雀牌の同一種4枚上限の検証に用いる。
   * @returns {number} 同一表面牌の最大使用枚数
   */
  maxSameTileCount() {
    const counts = new Map();
    let max = 0;
    for (const group of this.#groups) {
      for (const entry of group) {
        if (!entry.tile.isBack()) {
          const next = (counts.get(entry.tile.code()) ?? 0) + 1;
          counts.set(entry.tile.code(), next);
          if (next > max) {
            max = next;
          }
        }
      }
    }
    return max;
  }

  /**
   * スクリーンリーダー向けの日本語読み上げラベルを生成して返す。
   * 見出し・面子区切り・横向き副露・和了牌の状態を含めてテキスト化する。
   * @returns {string} 読み上げ用ラベル文字列
   */
  ariaLabel() {
    const groupTexts = this.#groups.map((group) =>
      group
        .map((entry) => {
          const prefix = `${entry.winning ? '和了' : ''}${entry.sideways ? '横向き' : ''}`;
          return `${prefix}${entry.tile.label()}`;
        })
        .join(' ')
    );
    const prefix = this.#caption ? `${this.#caption}: ` : '牌姿例: ';
    return `${prefix}${groupTexts.join(' / ')}`;
  }

  /**
   * HTML特殊文字をエスケープした上で牌姿図解のDOMマークアップ文字列を生成して返す。
   * 面子グループ単位の折り返し構造と和了牌の `＋` 記号併記により、モバイル幅での横はみ出し抑止と視認性を両立する。
   * @returns {string} 牌姿図解HTML文字列
   */
  toHtml() {
    const captionHtml = this.#caption
      ? `<span class="mj-diagram-caption">${this.#caption
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;')}</span>`
      : '';

    const groupsHtml = this.#groups
      .map((group) => {
        const tilesHtml = group
          .map((entry) => {
            const tileHtml = entry.tile.toTileHtml({
              sideways: entry.sideways,
              winning: entry.winning,
            });
            if (entry.winning) {
              return `<span class="mj-win-unit"><span class="mj-win-plus" aria-hidden="true">＋</span>${tileHtml}</span>`;
            }
            return tileHtml;
          })
          .join('');
        return `<span class="mj-meld">${tilesHtml}</span>`;
      })
      .join('');

    const escapedAria = this.ariaLabel()
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    return `<div class="mj-diagram" role="img" aria-label="${escapedAria}" data-mj-diagram>${captionHtml}<div class="mj-hand">${groupsHtml}</div></div>`;
  }
}
