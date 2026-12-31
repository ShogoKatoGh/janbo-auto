import { EffectiveRank } from './EffectiveRank.js';
import { GameFormat } from './GameFormat.js';
import { HalfGameEntry } from './HalfGameEntry.js';
import { PointValue } from './PointValue.js';
import { RawScore } from './RawScore.js';
import { ScoringRule } from './ScoringRule.js';

/**
 * 1半荘の対局記録とポイント計算を担う結果クラスである。
 * 対局形式に応じた参加人数（4人セット `4人` / 3人セット `3人`）の半荘明細を保持し、素点合計一致検証、トビ・箱下清算、順位・同点処理、端数丸め、焼き鳥、および内訳別0.1pt端数調整を実行する。
 */
export class HalfGame {
  /** @type {string} */
  #id;
  /** @type {number} */
  #gameNumber;
  /** @type {GameFormat} */
  #gameFormat;
  /** @type {HalfGameEntry[]} */
  #entries;

  /**
   * 半荘情報と対局形式に応じた参加明細を検証して半荘オブジェクトを生成する。
   * 参加人数が対局形式の1半荘人数と厳密に一致すること、プレイヤーID重複がないこと、および席順（`0〜3` または `0〜2`）が過不足なく揃うことを検証する。
   * @param {{
   *   id: string,
   *   gameNumber: number,
   *   gameFormat?: GameFormat|'FOUR_PLAYER'|'THREE_PLAYER',
   *   entries: Array<HalfGameEntry|object>
   * }} params 半荘定義
   */
  constructor(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('半荘定義オブジェクトが必須である');
    }
    const { id, gameNumber, entries } = params;
    const format = GameFormat.resolveCompatibleFrom(params);
    const tableSize = format.tableSize();
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new Error('半荘IDは非空文字列である必要がある');
    }
    if (typeof gameNumber !== 'number' || !Number.isSafeInteger(gameNumber) || gameNumber < 1) {
      throw new Error(`半荘順番号は1以上の整数である必要がある: ${String(gameNumber)}`);
    }
    if (!Array.isArray(entries) || entries.length !== tableSize) {
      throw new Error(
        `半荘の参加明細は厳密に${tableSize}人分である必要がある: 件数=${Array.isArray(entries) ? entries.length : '不正'}`
      );
    }

    const parsedEntries = entries.map((item) => {
      if (item instanceof HalfGameEntry) {
        format.validateSeatOrder(item.seatOrder());
        return item;
      }
      return new HalfGameEntry({ ...item, gameFormat: format });
    });
    const firstIsPoint = parsedEntries[0].isPointEntry();
    const seenPlayers = new Set();
    const seenSeats = new Set();
    for (const entry of parsedEntries) {
      if (entry.isPointEntry() !== firstIsPoint) {
        throw new Error('半荘明細の入力方式（素点入力とポイント入力）が混在している');
      }
      if (seenPlayers.has(entry.playerId())) {
        throw new Error(`半荘内の参加プレイヤーが重複している: ${entry.playerId()}`);
      }
      if (seenSeats.has(entry.seatOrder())) {
        throw new Error(`半荘内の席順が重複している: ${entry.seatOrder()}`);
      }
      seenPlayers.add(entry.playerId());
      seenSeats.add(entry.seatOrder());
    }
    for (let seat = 0; seat < tableSize; seat += 1) {
      if (!seenSeats.has(seat)) {
        throw new Error(`席順0〜${format.maxSeatOrder()}が揃っていない: 欠落席順=${seat}`);
      }
    }

    parsedEntries.sort((a, b) => a.seatOrder() - b.seatOrder());
    this.#id = id.trim();
    this.#gameNumber = gameNumber;
    this.#gameFormat = format;
    this.#entries = parsedEntries;
  }

  /**
   * 本半荘の対局形式区分を返す。
   * セッション・計算ルールとの対局形式一致検証に用いる。
   * @returns {GameFormat} 対局形式区分
   */
  gameFormat() {
    return this.#gameFormat;
  }

  /**
   * 席順（4人セット `0→3` / 3人セット `0→2`）で半荘明細を走査する反復子を返す。
   * 描画や集計での安全な反復アクセスに用いる。
   * @returns {Iterator<HalfGameEntry>} 半荘明細反復子
   */
  [Symbol.iterator]() {
    return this.#entries[Symbol.iterator]();
  }

  /**
   * 半荘識別子を返す。
   * 半荘の編集・削除および半荘明細の親キーとして用いる。
   * @returns {string} 半荘ID
   */
  id() {
    return this.#id;
  }

  /**
   * セッション内の半荘順番号（1始まり）を返す。
   * スコア帳の局番号表示および削除後の連番管理に用いる。
   * @returns {number} 半荘順番号
   */
  gameNumber() {
    return this.#gameNumber;
  }

  /**
   * 半荘順番号を新しい1以上の整数へ再採番する。
   * 半荘削除後の昇順連番再採番に用いる。
   * @param {number} newGameNumber 新しい半荘順番号
   */
  renumber(newGameNumber) {
    if (typeof newGameNumber !== 'number' || !Number.isSafeInteger(newGameNumber) || newGameNumber < 1) {
      throw new Error(`再採番する半荘順番号は1以上の整数である必要がある: ${String(newGameNumber)}`);
    }
    this.#gameNumber = newGameNumber;
  }

  /**
   * 指定プレイヤーが当該半荘に参加しているかを判定する。
   * 抜け番判定および実績保持メンバー削除保護に用いる。
   * @param {string} playerId プレイヤーID
   * @returns {boolean} 参加していれば `true`
   */
  hasPlayer(playerId) {
    return this.#entries.some((entry) => entry.playerId() === playerId);
  }

  /**
   * 指定プレイヤーの半荘明細を取得する。
   * 抜け番（不参加）の場合は `null` を返す。
   * @param {string} playerId プレイヤーID
   * @returns {HalfGameEntry|null} 該当明細または `null`
   */
  entryFor(playerId) {
    return this.#entries.find((entry) => entry.playerId() === playerId) ?? null;
  }

  /**
   * 本半荘がポイント直接入力の半荘かを判定する。
   * 対局セッションの入力方式との整合検証および計算分岐に用いる。
   * @returns {boolean} ポイント入力の半荘であれば `true`
   */
  isPointGame() {
    return this.#entries[0].isPointEntry();
  }

  /**
   * 適用計算ルールに対して半荘の入力制約（素点合計一致・飛ばし相手指定、またはポイント合計0.0pt一致）を検証する。
   * 入力方式と計算ルール有無の不一致、合計不一致、および不正な飛ばし相手指定をエラーで拒否する。
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   */
  validate(rule = null) {
    if (this.isPointGame()) {
      if (rule !== null && rule !== undefined) {
        throw new Error('ポイント入力の半荘に計算ルールは指定できない');
      }
      let pointSum = new PointValue(0);
      for (const entry of this.#entries) {
        pointSum = pointSum.add(entry.directPoint());
      }
      if (!pointSum.isZero()) {
        throw new Error(`ポイント合計が0ptと一致しない: 合計=${pointSum.format({ signed: true })}pt`);
      }
      return;
    }

    if (!(rule instanceof ScoringRule)) {
      throw new Error('適用ルールは ScoringRule インスタンスである必要がある');
    }
    if (!rule.gameFormat().equals(this.#gameFormat)) {
      throw new Error(
        `半荘の対局形式と適用計算ルールの対局形式が一致しない: 半荘=${this.#gameFormat.code()}, ルール=${rule.gameFormat().code()}`
      );
    }
    let rawSum = new RawScore(0);
    for (const entry of this.#entries) {
      rawSum = rawSum.add(entry.rawScore());
    }
    const expectedSum = rule.expectedTotalScore();
    if (!rawSum.equals(expectedSum)) {
      const diff = rawSum.subtract(expectedSum).value();
      throw new Error(
        `素点合計が持ち点×${this.#gameFormat.tableSize()}と一致しない: 合計=${rawSum.value()}, 期待=${expectedSum.value()}, 差分=${diff > 0 ? `+${diff}` : String(diff)}`
      );
    }
    for (const entry of this.#entries) {
      const targetEntry = entry.bustedBy() !== null ? this.entryFor(entry.bustedBy()) : null;
      entry.validateBustedTarget(rule, targetEntry);
    }
  }

  /**
   * 入力方式および適用計算ルールに基づき半荘の全参加者ポイントと順位・内訳を算出する。
   * 素点入力時は箱下清算・順位/同点処理・端数丸め・1位逆算・トビ賞・焼き鳥・0.1pt端数調整を実行し、ポイント入力時は直接入力ポイントをそのまま最終ポイントとして同点折半で順位・実効着順を算出する。
   * @param {ScoringRule|null} [rule=null] 適用計算ルール（ポイント入力時は `null`）
   * @returns {{
   *   gameId: string,
   *   gameNumber: number,
   *   rawSum: RawScore|null,
   *   expectedSum: RawScore|null,
   *   pointSum: PointValue,
   *   effectiveRankSum: EffectiveRank,
   *   entryResultFor: (playerId: string) => object|null,
   *   [Symbol.iterator]: () => Iterator<object>
   * }} 半荘計算結果
   */
  calculate(rule = null) {
    this.validate(rule);

    if (this.isPointGame()) {
      const sorted = [...this.#entries].sort((a, b) => {
        const diff = b.directPoint().compareTo(a.directPoint());
        return diff !== 0 ? diff : a.seatOrder() - b.seatOrder();
      });

      /** @type {Map<string, number>} */
      const rankMap = new Map();
      /** @type {Map<string, EffectiveRank>} */
      const effectiveRankMap = new Map();

      let i = 0;
      while (i < sorted.length) {
        const basePoint = sorted[i].directPoint();
        let j = i;
        while (j + 1 < sorted.length && sorted[j + 1].directPoint().equals(basePoint)) {
          j += 1;
        }
        const groupEffectiveRank = new EffectiveRank(
          { startRank: i + 1, endRank: j + 1 },
          { gameFormat: this.#gameFormat }
        );
        for (let k = i; k <= j; k += 1) {
          rankMap.set(sorted[k].playerId(), i + 1);
          effectiveRankMap.set(sorted[k].playerId(), groupEffectiveRank);
        }
        i = j + 1;
      }

      const zeroPoint = new PointValue(0);
      const entryResults = [];
      const entryResultIndex = new Map();
      let pointSum = new PointValue(0);
      let effectiveRankSum = new EffectiveRank(0);

      for (const entry of this.#entries) {
        const pid = entry.playerId();
        const directPoint = entry.directPoint();
        const effectiveRank = effectiveRankMap.get(pid);
        pointSum = pointSum.add(directPoint);
        effectiveRankSum = effectiveRankSum.add(effectiveRank);
        const item = Object.freeze({
          playerId: pid,
          seatOrder: entry.seatOrder(),
          rawScore: null,
          effectiveRawScore: null,
          roundedRawScore: null,
          rank: rankMap.get(pid),
          effectiveRank,
          basePoint: directPoint,
          umaPoint: zeroPoint,
          tobiPoint: zeroPoint,
          yakitoriPoint: zeroPoint,
          totalPoint: directPoint,
          isBusted: false,
          bustedBy: null,
          yakitori: false,
        });
        entryResults.push(item);
        entryResultIndex.set(pid, item);
      }

      effectiveRankSum.validateHalfGameTotal(this.#gameFormat);
      if (!pointSum.isZero()) {
        throw new Error(
          `半荘最終ポイントの${this.#gameFormat.tableSize()}人合計が0.0ptと一致しない: 合計=${pointSum.value()}`
        );
      }

      return Object.freeze({
        gameId: this.#id,
        gameNumber: this.#gameNumber,
        rawSum: null,
        expectedSum: null,
        pointSum,
        effectiveRankSum,
        entryResultFor(playerId) {
          return entryResultIndex.get(playerId) ?? null;
        },
        [Symbol.iterator]() {
          return entryResults[Symbol.iterator]();
        },
      });
    }

    const expectedSum = rule.expectedTotalScore();
    let rawSum = new RawScore(0);
    for (const entry of this.#entries) {
      rawSum = rawSum.add(entry.rawScore());
    }

    // 箱下清算による計算用素点算出（RULE-00100-007）
    /** @type {Map<string, RawScore>} */
    const effectiveScoreMap = new Map();
    for (const entry of this.#entries) {
      effectiveScoreMap.set(entry.playerId(), entry.rawScore());
    }
    if (rule.tobiEnabled() && !rule.hakoshita()) {
      const sortedByRaw = [...this.#entries].sort((a, b) => {
        const diff = b.rawScore().compareTo(a.rawScore());
        return diff !== 0 ? diff : a.seatOrder() - b.seatOrder();
      });
      const highestEntry = sortedByRaw[0];
      for (const entry of this.#entries) {
        if (entry.rawScore().isNegative()) {
          const excess = entry.rawScore();
          effectiveScoreMap.set(entry.playerId(), new RawScore(0));
          const targetId = entry.bustedBy() ?? highestEntry.playerId();
          const currentTargetScore = effectiveScoreMap.get(targetId);
          if (!currentTargetScore) {
            throw new Error(`箱下超過分の加算先が存在しない: ${String(targetId)}`);
          }
          effectiveScoreMap.set(targetId, currentTargetScore.add(excess));
        }
      }
      let effectiveSum = new RawScore(0);
      for (const score of effectiveScoreMap.values()) {
        effectiveSum = effectiveSum.add(score);
      }
      if (!effectiveSum.equals(expectedSum)) {
        throw new Error(
          `箱下清算後の計算用素点合計が持ち点×${this.#gameFormat.tableSize()}と一致しない: 合計=${effectiveSum.value()}, 期待=${expectedSum.value()}`
        );
      }
    }

    // 順位決定とルール基準の同点処理（RULE-00100-008, RULE-00100-013）
    const effectiveTieRule = rule.tieRule();
    if (effectiveTieRule !== 'split' && effectiveTieRule !== 'seat') {
      throw new Error(`未定義の同点処理区分である: ${String(effectiveTieRule)}`);
    }
    const sorted = [...this.#entries].sort((a, b) => {
      const diff = effectiveScoreMap.get(b.playerId()).compareTo(effectiveScoreMap.get(a.playerId()));
      return diff !== 0 ? diff : a.seatOrder() - b.seatOrder();
    });

    /** @type {Map<string, number>} */
    const rankMap = new Map();
    /** @type {Map<string, EffectiveRank>} */
    const effectiveRankMap = new Map();
    /** @type {Map<string, PointValue>} */
    const umaMap = new Map();

    if (effectiveTieRule === 'split') {
      let i = 0;
      while (i < sorted.length) {
        const baseScore = effectiveScoreMap.get(sorted[i].playerId());
        let j = i;
        while (j + 1 < sorted.length && effectiveScoreMap.get(sorted[j + 1].playerId()).equals(baseScore)) {
          j += 1;
        }
        const groupCount = j - i + 1;
        const groupUmaSum = rule.umaSumInRange(i, j);
        const groupEffectiveRank = new EffectiveRank(
          { startRank: i + 1, endRank: j + 1 },
          { gameFormat: this.#gameFormat }
        );
        for (let k = i; k <= j; k += 1) {
          rankMap.set(sorted[k].playerId(), i + 1);
          effectiveRankMap.set(sorted[k].playerId(), groupEffectiveRank);
          umaMap.set(sorted[k].playerId(), groupUmaSum.distributeShareAt(groupCount, k - i));
        }
        i = j + 1;
      }
    } else {
      for (let idx = 0; idx < sorted.length; idx += 1) {
        const rank = idx + 1;
        rankMap.set(sorted[idx].playerId(), rank);
        effectiveRankMap.set(
          sorted[idx].playerId(),
          new EffectiveRank({ startRank: rank, endRank: rank }, { gameFormat: this.#gameFormat })
        );
        umaMap.set(sorted[idx].playerId(), rule.umaAt(idx));
      }
    }

    // 端数丸めと素点換算pt・1位逆算集約（RULE-00100-009, RULE-00100-010, RULE-00100-013）
    /** @type {Map<string, RawScore>} */
    const roundedScoreMap = new Map();
    /** @type {Map<string, PointValue>} */
    const basePointMap = new Map();

    const firstGroup = sorted.filter((entry) => rankMap.get(entry.playerId()) === 1);
    const nonFirstGroup = sorted.filter((entry) => rankMap.get(entry.playerId()) !== 1);

    let nonFirstBaseSum = new PointValue(0);
    for (const entry of nonFirstGroup) {
      const eff = effectiveScoreMap.get(entry.playerId());
      const rounded = rule.roundScore(eff);
      roundedScoreMap.set(entry.playerId(), rounded);
      const basePoint = rule.toBasePoint(rounded);
      basePointMap.set(entry.playerId(), basePoint);
      nonFirstBaseSum = nonFirstBaseSum.add(basePoint);
    }
    const firstPool = nonFirstBaseSum.negate();
    for (let idx = 0; idx < firstGroup.length; idx += 1) {
      const entry = firstGroup[idx];
      const eff = effectiveScoreMap.get(entry.playerId());
      roundedScoreMap.set(entry.playerId(), rule.roundScore(eff));
      basePointMap.set(entry.playerId(), firstPool.distributeShareAt(firstGroup.length, idx));
    }

    // トビ賞ポイントの加減算（RULE-00100-011）
    /** @type {Map<string, PointValue>} */
    const tobiPointMap = new Map();
    for (const entry of this.#entries) {
      tobiPointMap.set(entry.playerId(), new PointValue(0));
    }
    if (rule.tobiEnabled() && !rule.tobiBonus().isZero()) {
      const bonus = rule.tobiBonus();
      for (const entry of this.#entries) {
        if (entry.rawScore().isNegative() && entry.bustedBy() !== null) {
          const targetId = entry.bustedBy();
          tobiPointMap.set(entry.playerId(), tobiPointMap.get(entry.playerId()).subtract(bonus));
          tobiPointMap.set(targetId, tobiPointMap.get(targetId).add(bonus));
        }
      }
    }
    let tobiSum = new PointValue(0);
    for (const pt of tobiPointMap.values()) {
      tobiSum = tobiSum.add(pt);
    }
    if (!tobiSum.isZero()) {
      throw new Error(
        `トビ賞ポイントの${this.#gameFormat.tableSize()}人合計が0ptと一致しない: 合計=${tobiSum.value()}`
      );
    }

    // 焼き鳥ペナルティの加減算と分配（RULE-00100-012, RULE-00100-013）
    /** @type {Map<string, PointValue>} */
    const yakitoriPointMap = new Map();
    for (const entry of this.#entries) {
      yakitoriPointMap.set(entry.playerId(), new PointValue(0));
    }
    if (rule.yakitoriEnabled() && !rule.yakitoriPenalty().isZero()) {
      const penalty = rule.yakitoriPenalty();
      const yakiEntries = this.#entries.filter((entry) => entry.yakitori());
      const nonYakiEntries = this.#entries.filter((entry) => !entry.yakitori());
      if (this.#gameFormat.isValidYakitoriActiveCount(yakiEntries.length)) {
        let totalPenalty = new PointValue(0);
        for (const entry of yakiEntries) {
          yakitoriPointMap.set(entry.playerId(), yakitoriPointMap.get(entry.playerId()).subtract(penalty));
          totalPenalty = totalPenalty.add(penalty);
        }
        const mode = rule.yakitoriMode();
        const recipients = mode === 'top' ? firstGroup : nonYakiEntries;
        for (let idx = 0; idx < recipients.length; idx += 1) {
          const recipient = recipients[idx];
          const share = totalPenalty.distributeShareAt(recipients.length, idx);
          yakitoriPointMap.set(recipient.playerId(), yakitoriPointMap.get(recipient.playerId()).add(share));
        }
      }
    }

    // 実効着順合計・最終ポイント合算とゼロサム検証（RULE-00100-008, RULE-00100-013）
    const entryResults = [];
    const entryResultIndex = new Map();
    let pointSum = new PointValue(0);
    let effectiveRankSum = new EffectiveRank(0);
    for (const entry of this.#entries) {
      const pid = entry.playerId();
      const effectiveRank = effectiveRankMap.get(pid);
      const basePoint = basePointMap.get(pid);
      const umaPoint = umaMap.get(pid);
      const tobiPoint = tobiPointMap.get(pid);
      const yakitoriPoint = yakitoriPointMap.get(pid);
      const totalPoint = basePoint.add(umaPoint).add(tobiPoint).add(yakitoriPoint);
      pointSum = pointSum.add(totalPoint);
      effectiveRankSum = effectiveRankSum.add(effectiveRank);
      const item = Object.freeze({
        playerId: pid,
        seatOrder: entry.seatOrder(),
        rawScore: entry.rawScore(),
        effectiveRawScore: effectiveScoreMap.get(pid),
        roundedRawScore: roundedScoreMap.get(pid),
        rank: rankMap.get(pid),
        effectiveRank,
        basePoint,
        umaPoint,
        tobiPoint,
        yakitoriPoint,
        totalPoint,
        isBusted: entry.isBusted(rule),
        bustedBy: entry.isBusted(rule) ? entry.bustedBy() : null,
        yakitori: rule.yakitoriEnabled() && entry.yakitori(),
      });
      entryResults.push(item);
      entryResultIndex.set(pid, item);
    }

    effectiveRankSum.validateHalfGameTotal(this.#gameFormat);

    if (!pointSum.isZero()) {
      throw new Error(
        `半荘最終ポイントの${this.#gameFormat.tableSize()}人合計が0.0ptと一致しない: 合計=${pointSum.value()}`
      );
    }

    return Object.freeze({
      gameId: this.#id,
      gameNumber: this.#gameNumber,
      rawSum,
      expectedSum,
      pointSum,
      effectiveRankSum,
      entryResultFor(playerId) {
        return entryResultIndex.get(playerId) ?? null;
      },
      [Symbol.iterator]() {
        return entryResults[Symbol.iterator]();
      },
    });
  }

  /**
   * 永続化およびJSON出力用の半荘ストアレコードへ変換する。
   * 半荘ストアの1レコード構造を返す。
   * @param {string} sessionId 親対局セッションID
   * @returns {{ id: string, sessionId: string, gameNumber: number }} 半荘レコード
   */
  toGameRecord(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new Error('対局セッションIDは非空文字列である必要がある');
    }
    return {
      id: this.#id,
      sessionId: sessionId.trim(),
      gameNumber: this.#gameNumber,
    };
  }

  /**
   * 永続化およびJSON出力用の半荘明細ストアレコード配列（4人セット4件 / 3人セット3件）へ変換する。
   * 半荘明細ストアの境界電文配列を返す。
   * @returns {Array<{ halfGameId: string, playerId: string, seatOrder: number, rawScore: number|null, directPoint?: number, bustedBy: string|null, yakitori: boolean }>} 半荘明細レコード配列
   */
  toEntryRecords() {
    return this.#entries.map((entry) => entry.toRecord(this.#id));
  }
}
