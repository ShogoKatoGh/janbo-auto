import { AppliedYaku } from './AppliedYaku.js';
import { AppliedYakuList } from './AppliedYakuList.js';
import { FuBreakdown } from './FuBreakdown.js';
import { HandLocalRule } from './HandLocalRule.js';
import { MeldList } from './MeldList.js';
import { TileKind } from './TileKind.js';
import { TileKindList } from './TileKindList.js';
import { WinCondition } from './WinCondition.js';
import { YakuKind } from './YakuKind.js';

/**
 * 1通りの和了形解釈（4面子1雀頭・七対子・国士無双）を表す不変結果クラスである。
 * 解釈を構成する全牌（赤ドラ含む）・面子構成・雀頭・待ち種別を保持し、成立役一覧と符内訳を導出する（RULE-00100-023〜025）。
 */
export class HandDecomposition {
  /** @type {ReadonlySet<string>} */
  static #VALID_FORMS = new Set(['standard', 'chiitoitsu', 'kokushi']);
  /** @type {ReadonlySet<string>} */
  static #VALID_WAITS = new Set(['ryanmen', 'shanpon', 'kanchan', 'penchan', 'tanki']);

  /** @type {'standard'|'chiitoitsu'|'kokushi'} */
  #formType;
  /** @type {TileKindList} */
  #allTiles;
  /** @type {TileKind|null} */
  #pairTile;
  /** @type {MeldList} */
  #closedMelds;
  /** @type {MeldList} */
  #openMelds;
  /** @type {TileKind} */
  #winningTile;
  /** @type {'ryanmen'|'shanpon'|'kanchan'|'penchan'|'tanki'|null} */
  #waitType;

  /**
   * 1通りの和了形解釈を検証して生成する。
   * @param {{
   *   formType: 'standard'|'chiitoitsu'|'kokushi',
   *   allTiles: TileKindList,
   *   pairTile?: TileKind|null,
   *   closedMelds?: MeldList,
   *   openMelds?: MeldList,
   *   winningTile: TileKind,
   *   waitType?: 'ryanmen'|'shanpon'|'kanchan'|'penchan'|'tanki'|null
   * }} params 和了形解釈パラメータ
   */
  constructor(params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('和了形解釈パラメータはオブジェクトである必要がある');
    }
    const {
      formType,
      allTiles,
      pairTile = null,
      closedMelds = new MeldList(),
      openMelds = new MeldList(),
      winningTile,
      waitType = null,
    } = params;

    if (typeof formType !== 'string' || !HandDecomposition.#VALID_FORMS.has(formType)) {
      throw new Error(`未定義の和了形種別である: ${String(formType)}`);
    }
    if (!(allTiles instanceof TileKindList)) {
      throw new Error('allTiles は TileKindList である必要がある');
    }
    if (!(closedMelds instanceof MeldList) || !(openMelds instanceof MeldList)) {
      throw new Error('closedMelds および openMelds は MeldList である必要がある');
    }
    const resolvedWinningTile = TileKind.of(winningTile);
    if (resolvedWinningTile.isBack()) {
      throw new Error('和了牌に裏牌は指定できない');
    }
    if (waitType !== null && (typeof waitType !== 'string' || !HandDecomposition.#VALID_WAITS.has(waitType))) {
      throw new Error(`未定義の待ち種別である: ${String(waitType)}`);
    }
    if (formType === 'standard') {
      if (!(pairTile instanceof TileKind)) {
        throw new Error('通常形（4面子1雀頭）には雀頭牌（pairTile）が必須である');
      }
      if (closedMelds.count() + openMelds.count() !== 4) {
        throw new Error('通常形（4面子1雀頭）の面子数は合計4組である必要がある');
      }
      if (waitType === null) {
        throw new Error('通常形（4面子1雀頭）には待ち種別（waitType）が必須である');
      }
    }

    this.#formType = /** @type {'standard'|'chiitoitsu'|'kokushi'} */ (formType);
    this.#allTiles = allTiles;
    this.#pairTile = pairTile === null ? null : pairTile.baseTile();
    this.#closedMelds = closedMelds;
    this.#openMelds = openMelds;
    this.#winningTile = resolvedWinningTile;
    this.#waitType = /** @type {'ryanmen'|'shanpon'|'kanchan'|'penchan'|'tanki'|null} */ (waitType);
    Object.freeze(this);
  }

  /**
   * 和了形種別（`'standard'`/`'chiitoitsu'`/`'kokushi'`）を返す。
   * @returns {'standard'|'chiitoitsu'|'kokushi'} 和了形種別
   */
  formType() {
    return this.#formType;
  }

  /**
   * 解釈を構成する全牌（赤ドラを含む門前手牌・和了牌・副露構成牌）を返す。
   * @returns {TileKindList} 全構成牌一覧
   */
  allTiles() {
    return this.#allTiles;
  }

  /**
   * 通常形の雀頭通常牌（七対子・国士無双時は `null`）を返す。
   * @returns {TileKind|null} 雀頭通常牌または `null`
   */
  pairTile() {
    return this.#pairTile;
  }

  /**
   * 門前手牌から分解された面子一覧を返す。
   * @returns {MeldList} 門前面子一覧
   */
  closedMelds() {
    return this.#closedMelds;
  }

  /**
   * プレイヤーが宣言した副露・暗槓一覧を返す。
   * @returns {MeldList} 宣言副露一覧
   */
  openMelds() {
    return this.#openMelds;
  }

  /**
   * 門前面子と宣言副露を合算した全面子一覧を返す。
   * @returns {MeldList} 全面子一覧
   */
  allMelds() {
    return this.#closedMelds.concat(this.#openMelds);
  }

  /**
   * 和了牌を返す。
   * @returns {TileKind} 和了牌
   */
  winningTile() {
    return this.#winningTile;
  }

  /**
   * 待ち種別（国士無双時は `null`）を返す。
   * @returns {'ryanmen'|'shanpon'|'kanchan'|'penchan'|'tanki'|null} 待ち種別
   */
  waitType() {
    return this.#waitType;
  }

  /**
   * 門前状態（チー・ポン・明槓が0組、暗槓のみは門前）であるかを判定する（RULE-00100-021）。
   * @returns {boolean} 門前であれば `true`
   */
  isMenzen() {
    return this.#openMelds.isMenzen();
  }

  /**
   * 当該解釈で平和（門前・4順子・非役牌雀頭・両面待ち）が成立するか判定する（RULE-00100-024）。
   * @param {WinCondition} condition 対局条件
   * @returns {boolean} 平和成立時は `true`
   */
  isPinfu(condition) {
    if (this.#formType !== 'standard' || !this.isMenzen() || this.#waitType !== 'ryanmen' || this.#pairTile === null) {
      return false;
    }
    if (this.allMelds().sequenceCount() !== 4) {
      return false;
    }
    if (this.#pairTile.isDragon()) {
      return false;
    }
    if (this.#pairTile.sameBaseAs(condition.roundWind()) || this.#pairTile.sameBaseAs(condition.seatWind())) {
      return false;
    }
    return true;
  }

  /**
   * 当該解釈における全43役および表ドラ・裏ドラ・赤ドラを判定して AppliedYakuList を返す（RULE-00100-024）。
   * 固有役満12種が1種以上成立した場合は通常役およびドラを非加算とし、別種役満同士の複合倍率を合算する。
   * @param {WinCondition} condition 対局条件
   * @param {TileKindList} doraIndicators 表ドラ表示牌一覧
   * @param {TileKindList} uraDoraIndicators 裏ドラ表示牌一覧
   * @param {HandLocalRule} localRule ローカルルール設定
   * @returns {AppliedYakuList} 成立役・ドラ一覧
   */
  evaluateYaku(condition, doraIndicators, uraDoraIndicators, localRule) {
    const menzen = this.isMenzen();
    const melds = this.allMelds();
    const noDeclaredMelds = this.#openMelds.isEmpty();

    /** @type {AppliedYaku[]} */
    const nativeYakumans = [];
    const addNativeYakuman = (id) => {
      const kind = YakuKind.of(id);
      nativeYakumans.push(
        new AppliedYaku({
          yakuKind: kind,
          code: kind.id(),
          name: kind.name(),
          han: 0,
          yakumanMultiplier: kind.yakumanMultiplier(),
          isDora: false,
        })
      );
    };

    if (condition.hasFlag('tenhou') && noDeclaredMelds) {
      addNativeYakuman('tenhou');
    }
    if (condition.hasFlag('chiihou') && noDeclaredMelds) {
      addNativeYakuman('chiihou');
    }
    if (this.#formType === 'kokushi') {
      addNativeYakuman('kokushi');
    }
    if (this.#formType === 'standard' && menzen && melds.closedTripletOrKanCount() === 4) {
      addNativeYakuman('suuankou');
    }
    if (this.#formType === 'standard' && melds.dragonTripletOrKanCount() === 3) {
      addNativeYakuman('daisangen');
    }
    if (this.#allTiles.allHonor()) {
      addNativeYakuman('tsuuiisou');
    }
    if (this.#formType === 'standard') {
      const windTriplets = melds.windTripletOrKanCount();
      if (windTriplets === 4) {
        addNativeYakuman('daisuushii');
      } else if (windTriplets === 3 && this.#pairTile !== null && this.#pairTile.isWind()) {
        addNativeYakuman('shousuushii');
      }
    }
    if (this.#allTiles.allGreen()) {
      addNativeYakuman('ryuuiisou');
    }
    if (this.#allTiles.allTerminal()) {
      addNativeYakuman('chinroutou');
    }
    if (this.#formType === 'standard' && melds.kanCount() === 4) {
      addNativeYakuman('suukantsu');
    }
    if (noDeclaredMelds && this.#allTiles.isChuurenpoutouShape()) {
      addNativeYakuman('chuurenpoutou');
    }

    if (nativeYakumans.length > 0) {
      return new AppliedYakuList(nativeYakumans);
    }

    /** @type {AppliedYaku[]} */
    const regularYakus = [];
    const addRegular = (id) => {
      const kind = YakuKind.of(id);
      regularYakus.push(
        new AppliedYaku({
          yakuKind: kind,
          code: kind.id(),
          name: kind.name(),
          han: kind.hanFor(menzen),
          yakumanMultiplier: 0,
          isDora: false,
        })
      );
    };

    // 状況役
    if (condition.hasFlag('doubleRiichi')) {
      addRegular('doubleRiichi');
    } else if (condition.hasFlag('riichi')) {
      addRegular('riichi');
    }
    if (condition.hasFlag('ippatsu')) {
      addRegular('ippatsu');
    }
    if (menzen && condition.isTsumo()) {
      addRegular('menzenTsumo');
    }
    if (condition.hasFlag('rinshan')) {
      addRegular('rinshan');
    }
    if (condition.hasFlag('chankan')) {
      addRegular('chankan');
    }
    if (condition.hasFlag('haitei')) {
      addRegular('haitei');
    }
    if (condition.hasFlag('houtei')) {
      addRegular('houtei');
    }

    // 断么九
    if (this.#allTiles.allSimple() && (menzen || localRule.isKuitanEnabled())) {
      addRegular('tanyao');
    }

    // 七対子
    if (this.#formType === 'chiitoitsu') {
      addRegular('chiitoitsu');
    }

    // 通常形（4面子1雀頭）固有役
    if (this.#formType === 'standard' && this.#pairTile !== null) {
      if (this.isPinfu(condition)) {
        addRegular('pinfu');
      }
      if (menzen) {
        const seqPairs = this.#closedMelds.closedIdenticalSequencePairCount();
        if (seqPairs === 2) {
          addRegular('ryanpeikou');
        } else if (seqPairs === 1) {
          addRegular('ipeikou');
        }
      }
      if (melds.hasTripletOrKanOf(condition.roundWind())) {
        addRegular('yakuhaiRoundWind');
      }
      if (melds.hasTripletOrKanOf(condition.seatWind())) {
        addRegular('yakuhaiSeatWind');
      }
      if (melds.hasTripletOrKanOf('5z')) {
        addRegular('yakuhaiHaku');
      }
      if (melds.hasTripletOrKanOf('6z')) {
        addRegular('yakuhaiHatsu');
      }
      if (melds.hasTripletOrKanOf('7z')) {
        addRegular('yakuhaiChun');
      }
      if (melds.tripletOrKanCount() === 4) {
        addRegular('toitoi');
      }
      if (melds.closedTripletOrKanCount() === 3) {
        addRegular('sanankou');
      }
      if (melds.hasSanshokuDoujun()) {
        addRegular('sanshokuDoujun');
      }
      if (melds.hasIttsu()) {
        addRegular('ittsu');
      }
      if (melds.hasSanshokuDoukou()) {
        addRegular('sanshokuDoukou');
      }
      if (melds.kanCount() === 3) {
        addRegular('sankantsu');
      }
      if (melds.dragonTripletOrKanCount() === 2 && this.#pairTile.isDragon()) {
        addRegular('shousangen');
      }
    }

    // 么九系（上位包含: 混老頭・純全帯么九 → 混全帯么九を非加算）
    const isHonroutou = this.#allTiles.allTerminalOrHonor() && this.#allTiles.hasTerminal() && this.#allTiles.hasHonor();
    if (isHonroutou) {
      addRegular('honroutou');
    } else if (this.#formType === 'standard' && this.#pairTile !== null && melds.sequenceCount() >= 1) {
      if (this.#pairTile.isTerminal() && melds.allContainTerminal()) {
        addRegular('junchan');
      } else if (this.#pairTile.isTerminalOrHonor() && melds.allContainTerminalOrHonor()) {
        addRegular('chanta');
      }
    }

    // 色系（上位包含: 清一色 → 混一色を非加算）
    if (this.#allTiles.numberSuitCount() === 1) {
      if (!this.#allTiles.hasHonor()) {
        addRegular('chinitsu');
      } else {
        addRegular('honitsu');
      }
    }

    // ドラ（役なし判定は AppliedYakuList.hasValidYaku でドラ除外して行う）
    const frontDoraCount = this.#allTiles.countDoraHits(doraIndicators);
    if (frontDoraCount > 0) {
      regularYakus.push(
        new AppliedYaku({
          yakuKind: null,
          code: 'dora',
          name: 'ドラ',
          han: frontDoraCount,
          yakumanMultiplier: 0,
          isDora: true,
        })
      );
    }
    if (condition.hasAnyRiichi()) {
      const uraDoraCount = this.#allTiles.countDoraHits(uraDoraIndicators);
      if (uraDoraCount > 0) {
        regularYakus.push(
          new AppliedYaku({
            yakuKind: null,
            code: 'uraDora',
            name: '裏ドラ',
            han: uraDoraCount,
            yakumanMultiplier: 0,
            isDora: true,
          })
        );
      }
    }
    const redDoraCount = this.#allTiles.redDoraCount();
    if (redDoraCount > 0) {
      regularYakus.push(
        new AppliedYaku({
          yakuKind: null,
          code: 'redDora',
          name: '赤ドラ',
          han: redDoraCount,
          yakumanMultiplier: 0,
          isDora: true,
        })
      );
    }

    return new AppliedYakuList(regularYakus);
  }

  /**
   * 通常和了時の符内訳を算出する（RULE-00100-025）。
   * 固有役満成立時は呼び出し側で符計算をスキップする。
   * @param {WinCondition} condition 対局条件
   * @param {HandLocalRule} localRule ローカルルール設定
   * @returns {FuBreakdown} 符内訳
   */
  calculateFu(condition, localRule) {
    if (this.#formType === 'chiitoitsu') {
      return new FuBreakdown({
        baseFu: 25,
        winFu: 0,
        meldFu: 0,
        pairFu: 0,
        waitFu: 0,
        rawTotalFu: 25,
        roundedFu: 25,
        isFixedSpecial: true,
      });
    }
    if (this.#formType !== 'standard' || this.#pairTile === null) {
      throw new Error(`通常形・七対子以外の和了形では符計算を行えない: ${this.#formType}`);
    }

    const menzen = this.isMenzen();
    const pinfu = this.isPinfu(condition);
    if (pinfu && condition.isTsumo()) {
      return new FuBreakdown({
        baseFu: 20,
        winFu: 0,
        meldFu: 0,
        pairFu: 0,
        waitFu: 0,
        rawTotalFu: 20,
        roundedFu: 20,
        isFixedSpecial: true,
      });
    }

    const baseFu = 20;
    let winFu = 0;
    if (condition.isTsumo()) {
      winFu = 2;
    } else if (menzen) {
      winFu = 10;
    }

    const meldFu = this.allMelds().totalFu();

    let pairFu = 0;
    if (this.#pairTile.isDragon()) {
      pairFu = 2;
    } else if (condition.isDoubleWind(this.#pairTile)) {
      pairFu = localRule.doubleWindPairFu();
    } else if (this.#pairTile.sameBaseAs(condition.roundWind()) || this.#pairTile.sameBaseAs(condition.seatWind())) {
      pairFu = 2;
    }

    const waitFu =
      this.#waitType === 'tanki' || this.#waitType === 'kanchan' || this.#waitType === 'penchan' ? 2 : 0;

    const rawTotalFu = baseFu + winFu + meldFu + pairFu + waitFu;

    // 副露ありかつ副底以外の加算符が0符となる喰い平和形ロンは30符へ切り上げる（RULE-00100-025）
    if (!menzen && condition.isRon() && rawTotalFu === 20) {
      return new FuBreakdown({
        baseFu,
        winFu,
        meldFu,
        pairFu,
        waitFu,
        rawTotalFu,
        roundedFu: 30,
        isFixedSpecial: true,
      });
    }

    const roundedFu = Math.ceil(rawTotalFu / 10) * 10;
    return new FuBreakdown({
      baseFu,
      winFu,
      meldFu,
      pairFu,
      waitFu,
      rawTotalFu,
      roundedFu,
      isFixedSpecial: false,
    });
  }
}
