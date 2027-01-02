import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as domainExports from '../src/domain/index.js';
import {
  AverageRank,
  BatchSessionImportPlan,
  EffectiveRank,
  GameDate,
  GameFormat,
  GameSession,
  GameSessionList,
  HalfGame,
  HalfGameEntry,
  JanboStore,
  MonthlyPlayerStat,
  MonthlyPlayerStatList,
  OpponentStat,
  OpponentStatList,
  PercentageRate,
  Player,
  PlayerCareerDetail,
  PlayerList,
  PointAmount,
  PointValue,
  RankCounts,
  RawScore,
  RuleAdjustment,
  ScoringRule,
  ScoringRuleList,
  SessionImportPlan,
  SettlementResult,
  TransferItem,
  YearlyPlayerStat,
  YearlyPlayerStatList,
} from '../src/domain/index.js';

/**
 * テスト用のインメモリストレージアダプタクラスである。
 * ブラウザの `localStorage` と同一インタフェースをメモリ上で再現する。
 */
class MemoryStorage {
  #map = new Map();

  /**
   * 指定キーの保存文字列を取得する。
   * @param {string} key キー
   * @returns {string|null} 保存値または `null`
   */
  getItem(key) {
    return this.#map.has(key) ? this.#map.get(key) : null;
  }

  /**
   * 指定キーへ文字列を保存する。
   * @param {string} key キー
   * @param {string} value 保存文字列
   */
  setItem(key, value) {
    this.#map.set(key, String(value));
  }

  /**
   * 指定キーのデータを削除する。
   * @param {string} key キー
   */
  removeItem(key) {
    this.#map.delete(key);
  }
}

/**
 * テスト事前データとして標準プレイヤー5人（`p1` を初回自分登録、残り4人を追加）を登録する。
 * 0人初期化済みのストアに対して対局作成テスト用の台帳を構築する。
 * @param {JanboStore} store 対象ストア
 */
function seedStandardFivePlayers(store) {
  store.registerInitialSelfPlayer({ id: 'p1', name: '祥吾' });
  store.addPlayer({ id: 'p2', name: 'ふじ' });
  store.addPlayer({ id: 'p3', name: '亀井' });
  store.addPlayer({ id: 'p4', name: '恵一' });
  store.addPlayer({ id: 'p5', name: '黒瀬' });
}

/**
 * テスト事前データとして標準5人と3半荘の5人回し対局セッション1件を構築する。
 * JSONバックアップ復元および旧データ互換読込テストの基準データを登録する。
 * @param {JanboStore} store 対象ストア
 * @param {string} [dateText='2026-04-15'] 対局日文字列
 */
function seedStandardFivePlayerSession(store, dateText = '2026-04-15') {
  seedStandardFivePlayers(store);
  store.createSession({
    id: 'sess-sample-1',
    date: dateText,
    memo: '5人抜け番あり・トビと焼鳥の基準データ',
    ruleId: 'rule-yakitori-set',
    playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    rate: 50,
    chipPrice: 200,
  });
  store.updateSessionChips('sess-sample-1', { p1: 3, p2: -2, p3: 1, p4: -3, p5: 1 });
  store.updateSessionFeePayment('sess-sample-1', 'p1', 8000);
  store.updateSessionFeePayment('sess-sample-1', 'p2', 4000);
  store.addHalfGame('sess-sample-1', {
    id: 'g1',
    entries: [
      { playerId: 'p1', seatOrder: 0, rawScore: 42300, bustedBy: null, yakitori: false },
      { playerId: 'p2', seatOrder: 1, rawScore: 28400, bustedBy: null, yakitori: false },
      { playerId: 'p3', seatOrder: 2, rawScore: 19800, bustedBy: null, yakitori: false },
      { playerId: 'p4', seatOrder: 3, rawScore: 9500, bustedBy: null, yakitori: true },
    ],
  });
  store.addHalfGame('sess-sample-1', {
    id: 'g2',
    entries: [
      { playerId: 'p2', seatOrder: 0, rawScore: 51200, bustedBy: null, yakitori: false },
      { playerId: 'p3', seatOrder: 1, rawScore: 31400, bustedBy: null, yakitori: false },
      { playerId: 'p5', seatOrder: 2, rawScore: 20600, bustedBy: null, yakitori: false },
      { playerId: 'p4', seatOrder: 3, rawScore: -3200, bustedBy: 'p2', yakitori: true },
    ],
  });
  store.addHalfGame('sess-sample-1', {
    id: 'g3',
    entries: [
      { playerId: 'p1', seatOrder: 0, rawScore: 35500, bustedBy: null, yakitori: false },
      { playerId: 'p5', seatOrder: 1, rawScore: 35500, bustedBy: null, yakitori: false },
      { playerId: 'p2', seatOrder: 2, rawScore: 18000, bustedBy: null, yakitori: false },
      { playerId: 'p3', seatOrder: 3, rawScore: 11000, bustedBy: null, yakitori: false },
    ],
  });
}

describe('横断共通・データ整合性ルール (RULE-CMN-001〜003)', () => {
  it('RULE-CMN-001: 初回起動時はプリセット8種（4人用5種・3人用3種）のみ・プレイヤー0人・対局0件で初期化し、既存データ読込と破損データ停止を検証する', () => {
    assert.equal('loadDefaultMembers' in PlayerList.prototype, false);
    assert.equal('resetToSample' in JanboStore.prototype, false);
    assert.equal('playerRankings' in JanboStore.prototype, false);

    const storage = new MemoryStorage();
    const store = new JanboStore({ storage });
    const firstLoad = store.load();

    assert.equal(firstLoad.initialized, true);
    assert.equal(store.rules().count(), 8);
    assert.equal(store.rules().countByFormat(GameFormat.FOUR_PLAYER), 5);
    assert.equal(store.rules().countByFormat(GameFormat.THREE_PLAYER), 3);
    assert.equal(store.players().count(), 0);
    assert.equal(store.selfPlayerId(), null);
    assert.equal(store.selfPlayer(), null);
    assert.equal(store.sessions().count(), 0);
    assert.equal(store.currentSessionId(), null);
    assert.equal(store.currentSession(), null);
    assert.equal('title' in GameSession.prototype, false);

    const initialSaved = JSON.parse(storage.getItem('janbo_auto_state_v1'));
    assert.deepEqual(initialSaved.players, []);
    assert.equal(initialSaved.selfPlayerId, null);
    assert.deepEqual(initialSaved.sessions, []);
    assert.equal(initialSaved.rules.length, 8);

    // メンバー登録＋対局保存後の再起動読込（初期化されず登録内容・「自分」指定が維持される）
    seedStandardFivePlayerSession(store, '2026-04-15');
    assert.equal('title' in JSON.parse(store.exportJson()).sessions[0], false);

    const store2 = new JanboStore({ storage });
    const secondLoad = store2.load();
    assert.equal(secondLoad.initialized, false);
    assert.equal(store2.players().count(), 5);
    assert.equal(store2.selfPlayerId(), 'p1');
    assert.equal(store2.selfPlayer().name(), '祥吾');
    assert.equal(store2.sessions().count(), 1);
    assert.equal(store2.currentSession().date(), '2026-04-15');

    // 破損データ時は初期データで暗黙上書きせず即エラー停止する
    const brokenRaw = '{broken json';
    storage.setItem('janbo_auto_state_v1', brokenRaw);
    const brokenStore = new JanboStore({ storage });
    assert.throws(() => brokenStore.load(), /JSON構文が不正/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), brokenRaw);

    // 参照不整合データ（不在ルールID・不在自分プレイヤーID）も初期データ上書きせず即エラー停止する
    const exported = JSON.parse(store2.exportJson());
    exported.sessions[0].ruleId = 'non-existent-rule';
    const invalidRefRaw = JSON.stringify(exported);
    storage.setItem('janbo_auto_state_v1', invalidRefRaw);
    const invalidRefStore = new JanboStore({ storage });
    assert.throws(() => invalidRefStore.load(), /計算ルールが存在しない/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), invalidRefRaw);

    const brokenSelfExported = JSON.parse(store2.exportJson());
    brokenSelfExported.selfPlayerId = 'non-existent-player';
    const invalidSelfRaw = JSON.stringify(brokenSelfExported);
    storage.setItem('janbo_auto_state_v1', invalidSelfRaw);
    const invalidSelfStore = new JanboStore({ storage });
    assert.throws(() => invalidSelfStore.load(), /自分プレイヤーに指定されたプレイヤーが存在しない/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), invalidSelfRaw);

    // 廃止済みのクラスが domain/index.js から完全に撤去されていること
    for (const deprecatedExport of [
      'YenAmount',
      'SettlementCategory',
      'CategorySettlement',
      'PlayerRankingEntry',
      'PlayerRankingList',
      'CumulativeTrendPoint',
      'CumulativeTrendList',
    ]) {
      assert.equal(deprecatedExport in domainExports, false);
    }
    assert.equal('PointAmount' in domainExports, true);
    assert.equal('multiplyRateToYen' in PointValue.prototype, false);
    assert.equal('multiplyToPointAmount' in PointValue.prototype, true);
    assert.equal('yenAmount' in TransferItem.prototype, false);
    assert.equal('pointAmount' in TransferItem.prototype, true);

    // 第1段階: 未定義の旧区分値および廃止区分 score/fee レコード内の不正参照・不正ポイント量は初期データで上書きせず即エラー停止する
    const brokenCatExported = JSON.parse(store2.exportJson());
    brokenCatExported.settledTransfers = [
      { sessionId: 'sess-sample-1', category: 'unknown', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
    ];
    const invalidCatRaw = JSON.stringify(brokenCatExported);
    storage.setItem('janbo_auto_state_v1', invalidCatRaw);
    const invalidCatStore = new JanboStore({ storage });
    assert.throws(() => invalidCatStore.load(), /未定義の旧区分値/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), invalidCatRaw);

    const brokenScoreRefExported = JSON.parse(store2.exportJson());
    brokenScoreRefExported.settledTransfers = [
      { sessionId: 'sess-sample-1', category: 'score', fromPlayerId: 'p999', toPlayerId: 'p1', amount: 1000 },
    ];
    const invalidScoreRefRaw = JSON.stringify(brokenScoreRefExported);
    storage.setItem('janbo_auto_state_v1', invalidScoreRefRaw);
    assert.throws(() => new JanboStore({ storage }).load(), /ポイント移動完了レコードが参照するプレイヤーが存在しない/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), invalidScoreRefRaw);

    const brokenFeeAmountExported = JSON.parse(store2.exportJson());
    brokenFeeAmountExported.settledTransfers = [
      { sessionId: 'sess-sample-1', category: 'fee', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 0 },
    ];
    const invalidFeeAmountRaw = JSON.stringify(brokenFeeAmountExported);
    storage.setItem('janbo_auto_state_v1', invalidFeeAmountRaw);
    assert.throws(() => new JanboStore({ storage }).load(), /1P以上の正の整数/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), invalidFeeAmountRaw);

    // 第2段階: 廃止区分 score / fee を除外し、total または category 不在レコードを単一送金精算の完了状態として互換読込・正規化保存する
    const legacy3CatExported = JSON.parse(store2.exportJson());
    const sampleTr = store2.settleSession('sess-sample-1').transferAt(0);
    legacy3CatExported.settledTransfers = [
      {
        sessionId: 'sess-sample-1',
        category: 'total',
        fromPlayerId: sampleTr.fromPlayerId(),
        toPlayerId: sampleTr.toPlayerId(),
        amount: sampleTr.amount(),
      },
      {
        sessionId: 'sess-sample-1',
        category: 'score',
        fromPlayerId: sampleTr.fromPlayerId(),
        toPlayerId: sampleTr.toPlayerId(),
        amount: sampleTr.amount(),
      },
      {
        sessionId: 'sess-sample-1',
        category: 'fee',
        fromPlayerId: sampleTr.fromPlayerId(),
        toPlayerId: sampleTr.toPlayerId(),
        amount: 2400,
      },
    ];
    storage.setItem('janbo_auto_state_v1', JSON.stringify(legacy3CatExported));
    const legacy3CatStore = new JanboStore({ storage });
    assert.equal(legacy3CatStore.load().initialized, false);
    assert.equal(legacy3CatStore.settleSession('sess-sample-1').transferAt(0).isSettled(), true);
    assert.deepEqual(JSON.parse(storage.getItem('janbo_auto_state_v1')).settledTransfers, [
      {
        sessionId: 'sess-sample-1',
        fromPlayerId: sampleTr.fromPlayerId(),
        toPlayerId: sampleTr.toPlayerId(),
        amount: sampleTr.amount(),
      },
    ]);

    // 第2段階: 廃止区分除外後に同一セッション内で送金ペアが重複する場合は初期データ上書きせず即エラー停止する
    const dupAfterFilterExported = JSON.parse(store2.exportJson());
    dupAfterFilterExported.settledTransfers = [
      {
        sessionId: 'sess-sample-1',
        category: 'total',
        fromPlayerId: sampleTr.fromPlayerId(),
        toPlayerId: sampleTr.toPlayerId(),
        amount: sampleTr.amount(),
      },
      {
        sessionId: 'sess-sample-1',
        fromPlayerId: sampleTr.fromPlayerId(),
        toPlayerId: sampleTr.toPlayerId(),
        amount: sampleTr.amount(),
      },
    ];
    const dupAfterFilterRaw = JSON.stringify(dupAfterFilterExported);
    storage.setItem('janbo_auto_state_v1', dupAfterFilterRaw);
    assert.throws(() => new JanboStore({ storage }).load(), /移動ペアが重複している/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), dupAfterFilterRaw);
  });

  it('RULE-CMN-002: 素点100点単位・ポイント0.1pt単位・-0正規化・整数ポイント小数省略・不正値拒否を検証する', () => {
    assert.equal(new RawScore(25000).value(), 25000);
    assert.equal(new RawScore(-0).value(), 0);
    assert.equal(Object.is(new RawScore(-0).value(), -0), false);
    assert.throws(() => new RawScore(25050), /100点単位/);
    assert.throws(() => new RawScore(25000.5), /100点単位/);
    assert.throws(() => new RawScore(NaN), /100点単位/);

    const zeroFromNeg = new PointValue(-0);
    assert.equal(Object.is(zeroFromNeg.value(), -0), false);
    assert.equal(zeroFromNeg.format(), '0');
    assert.equal(new PointValue(12.0).format(), '+12');
    assert.equal(new PointValue(-12.0).format(), '-12');
    assert.equal(new PointValue(12.5).format(), '+12.5');
    assert.equal(new PointValue(-3.4).format(), '-3.4');
    assert.throws(() => new PointValue(1.25), /0.1pt単位/);
    assert.throws(() => new PointValue(Infinity), /ポイント値が不正/);
  });

  it('RULE-CMN-003: 数値符号・文字色トーン・未知区分値エラー・ルール連動入力欄表示判定・GameDateとPointAmountを検証する', () => {
    assert.equal(new PointValue(10).displayTone('signed'), 'positive');
    assert.equal(new PointValue(0).displayTone('signed'), 'zero');
    assert.equal(new PointValue(-0.1).displayTone('signed'), 'negative');
    assert.equal(new PointValue(10).format({ signed: true }), '+10');
    assert.equal(new PointValue(10).format({ signed: false }), '10');
    assert.throws(() => new PointValue(10).displayTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => new RawScore(1000).displayTone('unknown'), /未定義の表示区分値/);

    // PointAmount: 1P単位検証・加減乗算・書式・RULE-CMN-003 表示トーンと未知区分値エラー
    const plusPoint = new PointAmount(1200);
    const zeroPoint = new PointAmount(-0);
    const minusPoint = new PointAmount(-500);
    assert.equal(plusPoint.displayTone('signed'), 'positive');
    assert.equal(zeroPoint.displayTone('signed'), 'zero');
    assert.equal(minusPoint.displayTone('signed'), 'negative');
    assert.equal(minusPoint.displayTone('unsigned'), 'negative');
    assert.equal(Object.is(zeroPoint.value(), -0), false);
    assert.equal(plusPoint.format({ signed: true, withUnit: true }), '+1,200P');
    assert.equal(plusPoint.format({ signed: false, withUnit: true }), '1,200P');
    assert.equal(zeroPoint.format({ signed: true, withUnit: true }), '0P');
    assert.equal(minusPoint.format({ signed: true, withUnit: true }), '-500P');
    assert.equal(plusPoint.add(minusPoint).value(), 700);
    assert.equal(plusPoint.subtract(minusPoint).value(), 1700);
    assert.equal(minusPoint.negate().value(), 500);
    assert.equal(new PointAmount(200, { nonNegative: true }).multiply(-3).value(), -600);
    assert.throws(() => new PointAmount(100).displayTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => new PointAmount(10.5), /1P単位の整数/);
    assert.throws(() => new PointAmount(-1, { nonNegative: true }), /0P以上の整数/);
    assert.throws(() => new PointAmount(0, { positive: true }), /1P以上の正の整数/);

    // GameDate: 日付検証・書式・比較・バックアップファイル名・未参照旧メソッド撤去
    const d1 = new GameDate('2026-04-05');
    const d2 = new GameDate(new Date(2026, 3, 20));
    assert.equal(d1.toIsoString(), '2026-04-05');
    assert.equal(d1.toYearMonthString(), '2026-04');
    assert.equal(d1.toBackupFileName(), 'janbo-auto-backup-2026-04-05.json');
    assert.ok(d1.compareTo(d2) < 0);
    assert.equal(d1.equals(new GameDate('2026-04-05')), true);
    assert.equal('toDefaultSessionTitle' in GameDate.prototype, false);
    assert.equal('toMonthDayString' in GameDate.prototype, false);
    assert.equal('isSameYear' in GameDate.prototype, false);
    assert.equal('isSameYearMonth' in GameDate.prototype, false);
    assert.equal('participantOrderIndex' in GameSession.prototype, false);
    assert.throws(() => new GameDate(), /日付の入力形式が不正/);
    assert.throws(() => new GameDate(undefined), /日付の入力形式が不正/);
    assert.throws(() => new GameDate(null), /日付の入力形式が不正/);
    assert.throws(() => new GameDate(''), /YYYY-MM-DD/);
    assert.throws(() => new GameDate('2026-02-30'), /実在する日付ではない/);
    assert.throws(() => new GameDate('2026/04/05'), /YYYY-MM-DD/);

    const rules = new ScoringRuleList();
    rules.loadPresets();
    const mleague = rules.getById('rule-mleague');
    const yakitoriSet = rules.getById('rule-yakitori-set');
    assert.equal(mleague.showsTobiInput(), false);
    assert.equal(mleague.showsYakitoriInput(), false);
    assert.equal(yakitoriSet.showsTobiInput(), true);
    assert.equal(yakitoriSet.showsYakitoriInput(), true);
  });
});

describe('対局スコア帳・ポイント計算ルール (RULE-00100-001〜015)', () => {
  it('RULE-00100-001 & 002: 4人未満を含む新規対局初期値ドラフト・対局セッション作成・参加人数制約・実績メンバー除外拒否・持ち点変更拒否を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });

    // 登録0人・対局0件でもドラフト生成可能（参加メンバー空配列・先頭ルール・初回初期値 50P/pt・100P/枚）
    assert.equal(store.sessions().latestRuleIdOrNull(), null);
    assert.equal(store.sessions().latestRateOrNull(), null);
    assert.equal(store.sessions().latestChipPriceOrNull(), null);
    const draftZero = store.createDefaultSessionDraft(new Date(2026, 8, 5));
    assert.equal('title' in draftZero, false);
    assert.deepEqual(draftZero, {
      date: '2026-09-05',
      gameFormat: 'FOUR_PLAYER',
      memo: '',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      ruleAdjustment: null,
      playerIds: [],
      rate: 50,
      chipPrice: 100,
      feeSplitMode: 'equal',
    });

    // 初回自分登録1人のみ（p1）のドラフト
    store.registerInitialSelfPlayer({ id: 'p1', name: '祥吾' });
    assert.deepEqual(store.createDefaultSessionDraft(new Date(2026, 8, 5)).playerIds, ['p1']);

    // 3人登録（自分=p3 のときは自分が先頭で残り登録順、自分=null のときは登録順）
    store.addPlayer({ id: 'p2', name: 'ふじ' });
    store.addPlayer({ id: 'p3', name: '亀井' });
    store.setSelfPlayer('p3');
    assert.deepEqual(store.createDefaultSessionDraft(new Date(2026, 8, 5)).playerIds, ['p3', 'p1', 'p2']);
    store.setSelfPlayer(null);
    assert.deepEqual(store.createDefaultSessionDraft(new Date(2026, 8, 5)).playerIds, ['p1', 'p2', 'p3']);

    // 5人以上登録（自分=p4 のときは自分を先頭に含め登録順で最大4人、自分=null のときは登録順で最大4人）
    store.addPlayer({ id: 'p4', name: '恵一' });
    store.addPlayer({ id: 'p5', name: '黒瀬' });
    store.setSelfPlayer('p4');
    assert.deepEqual(store.createDefaultSessionDraft(new Date(2026, 8, 5)).playerIds, ['p4', 'p1', 'p2', 'p3']);
    store.setSelfPlayer(null);
    assert.deepEqual(store.createDefaultSessionDraft(new Date(2026, 8, 5)).playerIds, ['p1', 'p2', 'p3', 'p4']);
    store.setSelfPlayer('p1');
    const draft = store.createDefaultSessionDraft(new Date(2026, 8, 5));
    assert.deepEqual(draft, {
      date: '2026-09-05',
      gameFormat: 'FOUR_PLAYER',
      memo: '',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      ruleAdjustment: null,
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
      feeSplitMode: 'equal',
    });
    assert.throws(() => store.players().defaultSessionParticipants(-1), /初期選択の最大人数が不正/);
    assert.throws(() => store.players().defaultSessionParticipants(1.5), /初期選択の最大人数が不正/);

    store.addPlayer({ id: 'p6', name: 'プレイヤー6' });
    store.addPlayer({ id: 'p7', name: 'プレイヤー7' });

    // 6人対局の場代割り勘初期値は参加半荘数按分（games）
    const session6Preview = new GameSession({
      id: 's6-preview',
      date: '2026-09-05',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
      rate: 50,
      chipPrice: 200,
    });
    assert.equal(session6Preview.feeSplitMode(), 'games');

    // 5人対局の場代割り勘初期値も参加半荘数按分（games）であり、永続化レコードに title を持たない
    const session = store.createSession({
      id: 's1',
      date: '2026-09-05',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
    });
    assert.equal('title' in session.toStoreRecords().sessionRecord, false);
    assert.deepEqual(session.toStoreRecords().sessionRecord, {
      id: 's1',
      date: '2026-09-05',
      gameFormat: 'FOUR_PLAYER',
      memo: '',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      ruleAdjustment: null,
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'games',
    });
    assert.equal(session.feeSplitMode(), 'games');

    // 対局作成後の新規対局ドラフトは RULE-00500-001 基準の直近対局の適用計算ルール・換算・チップを引き継ぐ
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-one-three');
    assert.equal(store.sessions().latestRateOrNull(), 50);
    assert.equal(store.sessions().latestChipPriceOrNull(), 200);
    const afterFirstDraft = store.createDefaultSessionDraft(new Date(2026, 8, 6));
    assert.equal(afterFirstDraft.ruleId, 'rule-one-three');
    assert.equal(afterFirstDraft.rate, 50);
    assert.equal(afterFirstDraft.chipPrice, 200);

    store.duplicateRule('rule-mleague', 'rule-custom-recent', '直近カスタムM');
    store.createSession({
      id: 's-recent-day1',
      date: '2026-09-10',
      ruleId: 'rule-gotto',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 100,
      chipPrice: 500,
    });
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-gotto');
    assert.equal(store.sessions().latestRateOrNull(), 100);
    assert.equal(store.sessions().latestChipPriceOrNull(), 500);
    const afterRecentDraft = store.createDefaultSessionDraft(new Date(2026, 8, 11));
    assert.equal(afterRecentDraft.ruleId, 'rule-gotto');
    assert.equal(afterRecentDraft.rate, 100);
    assert.equal(afterRecentDraft.chipPrice, 500);

    // 後から古い日付の対局を追加しても、直近対局（2026-09-10）のルール・換算・チップが維持される
    store.createSession({
      id: 's-older-added-later',
      date: '2026-09-01',
      ruleId: 'rule-mleague',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 30,
      chipPrice: 50,
    });
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-gotto');
    const afterOlderDraft = store.createDefaultSessionDraft(new Date(2026, 8, 11));
    assert.equal(afterOlderDraft.ruleId, 'rule-gotto');
    assert.equal(afterOlderDraft.rate, 100);
    assert.equal(afterOlderDraft.chipPrice, 500);

    // 同日に2件目の対局を追加すると、同日の新しい登録順である2件目のルール・換算・チップ（0P境界値含む）が引き継がれる
    store.createSession({
      id: 's-recent-day1-second',
      date: '2026-09-10',
      ruleId: 'rule-custom-recent',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 0,
      chipPrice: 0,
    });
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-custom-recent');
    assert.equal(store.sessions().latestRateOrNull(), 0);
    assert.equal(store.sessions().latestChipPriceOrNull(), 0);
    const afterSecondSameDayDraft = store.createDefaultSessionDraft(new Date(2026, 8, 11));
    assert.equal(afterSecondSameDayDraft.ruleId, 'rule-custom-recent');
    assert.equal(afterSecondSameDayDraft.rate, 0);
    assert.equal(afterSecondSameDayDraft.chipPrice, 0);

    // 直近対局を削除すると次に新しい対局のルール・換算・チップへ切り替わる
    store.removeSession('s-recent-day1-second');
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-gotto');
    const afterRemovedLatestDraft = store.createDefaultSessionDraft(new Date(2026, 8, 11));
    assert.equal(afterRemovedLatestDraft.ruleId, 'rule-gotto');
    assert.equal(afterRemovedLatestDraft.rate, 100);
    assert.equal(afterRemovedLatestDraft.chipPrice, 500);
    store.removeSession('s-recent-day1');
    store.removeSession('s-older-added-later');
    store.removeRule('rule-custom-recent');
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-one-three');
    assert.equal(store.sessions().latestRateOrNull(), 50);
    assert.equal(store.sessions().latestChipPriceOrNull(), 200);

    // 人数範囲外・重複・存在しないルールID・負単価・不正日付の拒否
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-3',
          date: '2026-09-05',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3'],
          rate: 50,
          chipPrice: 200,
        }),
      /4人以上6人以下/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-7',
          date: '2026-09-05',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'],
          rate: 50,
          chipPrice: 200,
        }),
      /4人以上6人以下/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-dup',
          date: '2026-09-05',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p1'],
          rate: 50,
          chipPrice: 200,
        }),
      /重複/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-rule',
          date: '2026-09-05',
          ruleId: 'missing-rule',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /計算ルールが存在しない/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-rate',
          date: '2026-09-05',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: -10,
          chipPrice: 200,
        }),
      /0P以上の整数/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-date',
          date: '2026-02-30',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /実在する日付ではない/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-date-undef',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /日付の入力形式が不正/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-date-empty',
          date: '',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /YYYY-MM-DD/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 'bad-date-null',
          date: null,
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /日付の入力形式が不正/
    );
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        }),
      /日付の入力形式が不正/
    );
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          date: '',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        }),
      /YYYY-MM-DD/
    );
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          date: null,
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        }),
      /日付の入力形式が不正/
    );
    assert.equal(store.sessions().getById('s1').date(), '2026-09-05');

    // 持ち点30000のカスタムルールを作成し、半荘0件の間は切替可能、半荘登録後は切替拒否
    store.addRule({
      id: 'rule-30k',
      name: '3万点持ち',
      startPoints: 30000,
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
    assert.equal('changeSessionRule' in JanboStore.prototype, false);
    assert.equal('changeRule' in GameSession.prototype, false);

    store.updateSessionSettings('s1', {
      date: '2026-09-05',
      ruleId: 'rule-30k',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    });
    assert.equal(store.sessions().getById('s1').ruleId(), 'rule-30k');
    store.updateSessionSettings('s1', {
      date: '2026-09-05',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    });

    // レート・チップ単価は精算側で変更した後も updateSessionSettings で維持される
    store.updateSessionRate('s1', 100);
    store.updateSessionChipPrice('s1', 500);

    // 半荘1件登録（p1〜p4参加、p5抜け番）
    store.addHalfGame('s1', {
      id: 'g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });

    // 半荘登録後は持ち点が異なるルールへの更新を拒否
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          date: '2026-09-05',
          ruleId: 'rule-30k',
          playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        }),
      /持ち点が異なる/
    );

    // 持ち点が同じ別ルールへの更新は許可され、既存のレート・チップ単価を維持する
    store.updateSessionSettings('s1', {
      date: '2026-09-05',
      ruleId: 'rule-one-two',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    });
    assert.equal(store.sessions().getById('s1').ruleId(), 'rule-one-two');
    assert.equal(store.sessions().getById('s1').rate(), 100);
    assert.equal(store.sessions().getById('s1').chipPrice(), 500);

    // 実績保持メンバー（p1: 半荘参加済み）の除外は拒否
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          date: '2026-09-05',
          ruleId: 'rule-one-two',
          playerIds: ['p2', 'p3', 'p4', 'p5'],
        }),
      /除外できない/
    );

    // チップ・立替場代・手動負担額が非ゼロのメンバー（p5）も除外拒否
    store.updateSessionChips('s1', { p1: 0, p2: 0, p3: 0, p4: -2, p5: 2 });
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          date: '2026-09-05',
          ruleId: 'rule-one-two',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
        }),
      /除外できない/
    );
    store.updateSessionChips('s1', { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0 });
    store.updateSessionFeePayment('s1', 'p5', 1000);
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          date: '2026-09-05',
          ruleId: 'rule-one-two',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
        }),
      /除外できない/
    );
    store.updateSessionFeePayment('s1', 'p5', 0);
    store.updateSessionManualFeeShare('s1', 'p5', 500);
    assert.throws(
      () =>
        store.updateSessionSettings('s1', {
          date: '2026-09-05',
          ruleId: 'rule-one-two',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
        }),
      /除外できない/
    );

    // 全実績が0であれば p5 の除外は許可される
    store.updateSessionManualFeeShare('s1', 'p5', 0);
    store.updateSessionSettings('s1', {
      date: '2026-09-05',
      ruleId: 'rule-one-two',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
    });
    assert.equal(store.sessions().getById('s1').participantCount(), 4);
  });

  it('RULE-00100-001: 100人登録時の直近参加優先8件・部分一致上限12件・大文字小文字無視・履歴0件登録順を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);

    // 合計100人になるよう追加（既存5人 + 95人、うち Alice 系16人を含む）
    for (let i = 1; i <= 15; i += 1) {
      store.addPlayer({ id: `pa-${i}`, name: `Alice${String(i).padStart(2, '0')}` });
    }
    store.addPlayer({ id: 'pa-16', name: 'alice16' });
    for (let i = 2; i <= 80; i += 1) {
      store.addPlayer({ id: `pm-${i}`, name: `メンバー${String(i).padStart(3, '0')}` });
    }
    assert.equal(store.players().count(), 100);
    assert.equal(store.players().filterByName('').takeFirst(20).count(), 20);
    assert.equal(store.players().filterByName('メンバー').takeFirst(20).count(), 20);
    assert.equal(store.players().filterByName('メンバー').takeFirst(40).count(), 40);

    // 対局履歴0件のときは登録先頭8件、残り92件
    const emptyHistory = store.searchPlayerCandidates({ query: '' });
    assert.equal(emptyHistory.isQueryEmpty, true);
    assert.equal(emptyHistory.limit, 8);
    assert.equal(emptyHistory.totalMatched, 100);
    assert.equal(emptyHistory.remainingCount, 92);
    assert.deepEqual(
      [...emptyHistory.players].map((p) => p.id()),
      ['p1', 'p2', 'p3', 'p4', 'p5', 'pa-1', 'pa-2', 'pa-3']
    );

    // 複数セッションを登録（古い日付・新しい日付・同日の後発セッション）
    store.createSession({
      id: 's-old',
      date: '2026-04-01',
      ruleId: 'rule-one-three',
      playerIds: ['pm-70', 'pm-71', 'pm-72', 'pm-73'],
      rate: 50,
      chipPrice: 200,
    });
    store.createSession({
      id: 's-mid',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['pa-15', 'pm-50', 'pm-51', 'pm-52'],
      rate: 50,
      chipPrice: 200,
    });
    store.createSession({
      id: 's-latest',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['pa-16', 'pm-80', 'pm-50', 'pm-79'],
      rate: 50,
      chipPrice: 200,
    });

    // recentParticipantIds: 対局日降順・同日新セッション順で重複除去
    assert.deepEqual(store.sessions().recentParticipantIds(), [
      'pa-16',
      'pm-80',
      'pm-50',
      'pm-79',
      'pa-15',
      'pm-51',
      'pm-52',
      'pm-70',
      'pm-71',
      'pm-72',
      'pm-73',
    ]);

    // 検索語空欄時: 直近順優先で上限8人・残り92人
    const recentTop8 = store.searchPlayerCandidates();
    assert.equal(recentTop8.players.count(), 8);
    assert.equal(recentTop8.totalMatched, 100);
    assert.equal(recentTop8.remainingCount, 92);
    assert.deepEqual(
      [...recentTop8.players].map((p) => p.id()),
      ['pa-16', 'pm-80', 'pm-50', 'pm-79', 'pa-15', 'pm-51', 'pm-52', 'pm-70']
    );

    // 検索語あり時: 大文字小文字無視の部分一致（直近順優先→登録順）で上限12件、総一致16件、残り4件
    const aliceSearch = store.searchPlayerCandidates({ query: '  ALICE ' });
    assert.equal(aliceSearch.isQueryEmpty, false);
    assert.equal(aliceSearch.query, 'ALICE');
    assert.equal(aliceSearch.limit, 12);
    assert.equal(aliceSearch.totalMatched, 16);
    assert.equal(aliceSearch.players.count(), 12);
    assert.equal(aliceSearch.remainingCount, 4);
    assert.deepEqual(
      [...aliceSearch.players].map((p) => p.id()),
      ['pa-16', 'pa-15', 'pa-1', 'pa-2', 'pa-3', 'pa-4', 'pa-5', 'pa-6', 'pa-7', 'pa-8', 'pa-9', 'pa-10']
    );

    // 大文字小文字混在のピンポイント一致・0件一致・カスタムlimit・異常系
    const exactCaseInsensitive = store.searchPlayerCandidates({ query: 'ALICE16' });
    assert.deepEqual(
      [...exactCaseInsensitive.players].map((p) => p.id()),
      ['pa-16']
    );
    assert.equal(exactCaseInsensitive.totalMatched, 1);
    assert.equal(exactCaseInsensitive.remainingCount, 0);

    const noHit = store.searchPlayerCandidates({ query: '該当なしXYZ' });
    assert.equal(noHit.players.count(), 0);
    assert.equal(noHit.totalMatched, 0);
    assert.equal(noHit.remainingCount, 0);

    const customLimit = store.searchPlayerCandidates({ query: 'alice', limit: 3 });
    assert.equal(customLimit.players.count(), 3);
    assert.equal(customLimit.remainingCount, 13);

    assert.throws(() => store.players().searchCandidates({ query: 123 }), /文字列である必要がある/);
    assert.throws(() => store.players().searchCandidates({ limit: -1 }), /0以上の整数/);
    assert.throws(() => store.players().searchCandidates({ recentPlayerIds: 'p1' }), /配列である必要がある/);
  });

  it('RULE-00100-003: 半荘参加4人の初期選択・抜け番管理・人数制約エラーを検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    const s = store.createSession({
      id: 's-5p',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
    });

    // 初回はセッション先頭4人
    const initIds = [...s.defaultNextParticipants(store.players())].map((p) => p.id());
    assert.deepEqual(initIds, ['p1', 'p2', 'p3', 'p4']);

    // 1戦目に p2, p3, p4, p5 を登録
    store.addHalfGame('s-5p', {
      id: 'g1',
      entries: [
        { playerId: 'p2', seatOrder: 0, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 25000 },
        { playerId: 'p4', seatOrder: 2, rawScore: 25000 },
        { playerId: 'p5', seatOrder: 3, rawScore: 15000 },
      ],
    });

    // 2戦目初期選択は直前半荘の参加4人
    const nextIds = [...s.defaultNextParticipants(store.players())].map((p) => p.id());
    assert.deepEqual(nextIds, ['p2', 'p3', 'p4', 'p5']);

    // 抜け番 p1 は参加半荘数0・ポイント0pt・entryFor null
    assert.equal(s.gameById('g1').entryFor('p1'), null);
    const settled = store.settleSession('s-5p');
    assert.equal(settled.memberStat('p1').gamesPlayed, 0);
    assert.equal(settled.memberStat('p1').totalPoints.value(), 0);

    // 3人・5人・重複の拒否
    assert.throws(
      () =>
        store.addHalfGame('s-5p', {
          id: 'g-bad3',
          entries: [
            { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
            { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
            { playerId: 'p3', seatOrder: 2, rawScore: 30000 },
          ],
        }),
      /厳密に4人分/
    );
    assert.throws(
      () =>
        store.addHalfGame('s-5p', {
          id: 'g-bad5',
          entries: [
            { playerId: 'p1', seatOrder: 0, rawScore: 20000 },
            { playerId: 'p2', seatOrder: 1, rawScore: 20000 },
            { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
            { playerId: 'p4', seatOrder: 3, rawScore: 20000 },
            { playerId: 'p5', seatOrder: 3, rawScore: 20000 },
          ],
        }),
      /厳密に4人分/
    );
  });

  it('RULE-00100-004 & 005: 百点単位入力・符号切替・3人入力時の4人目自動計算・連動再計算・手動上書き不一致拒否を検証する', () => {
    const rules = new ScoringRuleList();
    rules.loadPresets();
    const rule = rules.getById('rule-one-three');
    const session = new GameSession({
      id: 's1',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });

    // 百点単位パース・符号切替・不正文字拒否
    const parsed = new RawScore('-32', { unit: 'hundreds' });
    assert.equal(parsed.value(), -3200);
    assert.equal(parsed.negate().value(), 3200);
    assert.equal(new RawScore(0).negate().value(), 0);
    assert.throws(() => new RawScore('12.5', { unit: 'hundreds' }), /百点単位入力が不正/);
    assert.throws(() => new RawScore('abc', { unit: 'hundreds' }), /百点単位入力が不正/);
    assert.throws(() => new RawScore('-', { unit: 'hundreds' }), /百点単位入力が不正/);
    assert.throws(() => new RawScore('12a', { unit: 'hundreds' }), /百点単位入力が不正/);

    // 3人入力完了時点で4人目を自動計算（42300 + 28400 + 19800 = 90500 → 残り 9500 = "95"）
    const draft1 = session.recalculateInlineDraft(
      [
        { playerId: 'p1', hundredsInput: '423' },
        { playerId: 'p2', hundredsInput: '284' },
        { playerId: 'p3', hundredsInput: '198' },
        { playerId: 'p4', hundredsInput: null },
      ],
      rule
    );
    assert.equal(draft1.entries[3].hundredsInput, '95');
    assert.equal(draft1.entries[3].rawScore.value(), 9500);
    assert.equal(draft1.entries[3].autoFilled, true);
    assert.equal(draft1.entries[3].manuallyEdited, false);
    assert.equal(draft1.diff, 0);
    assert.equal(draft1.isReady, true);

    // 手動上書き前に他3人の値を変更すると4人目が連動再計算される（p1: 423 -> 523 で p4: 95 -> -5）
    const draft2 = session.recalculateInlineDraft(
      [
        { playerId: 'p1', hundredsInput: '523' },
        { playerId: 'p2', hundredsInput: '284' },
        { playerId: 'p3', hundredsInput: '198' },
        {
          playerId: 'p4',
          hundredsInput: draft1.entries[3].hundredsInput,
          autoFilled: draft1.entries[3].autoFilled,
          manuallyEdited: draft1.entries[3].manuallyEdited,
        },
      ],
      rule
    );
    assert.equal(draft2.entries[3].hundredsInput, '-5');
    assert.equal(draft2.entries[3].rawScore.value(), -500);
    assert.equal(draft2.diff, 0);

    // 3人入力後に1人を空欄へ戻すと、手動未編集の自動入力4人目も空欄へクリアされる
    const draftCleared = session.recalculateInlineDraft(
      [
        { playerId: 'p1', hundredsInput: null },
        { playerId: 'p2', hundredsInput: '284' },
        { playerId: 'p3', hundredsInput: '198' },
        {
          playerId: 'p4',
          hundredsInput: draft2.entries[3].hundredsInput,
          autoFilled: draft2.entries[3].autoFilled,
          manuallyEdited: draft2.entries[3].manuallyEdited,
        },
      ],
      rule
    );
    assert.equal(draftCleared.entries[3].hundredsInput, null);
    assert.equal(draftCleared.entries[3].rawScore, null);
    assert.equal(draftCleared.entries[3].autoFilled, false);
    assert.equal(draftCleared.rawSum, null);

    // 4人入力済みで合計差分が生じている状態から直前編集欄以外の欄へフォーカスが入った時点で残り素点を自動計算・自動入力する
    const draftFocusFill = session.fillFocusedDraftSlot(
      [
        { playerId: 'p1', hundredsInput: '433', manuallyEdited: true },
        { playerId: 'p2', hundredsInput: '284', manuallyEdited: true },
        { playerId: 'p3', hundredsInput: '198', manuallyEdited: true },
        { playerId: 'p4', hundredsInput: '95', manuallyEdited: true },
      ],
      'p2',
      rule,
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(draftFocusFill.filled, true);
    assert.equal(draftFocusFill.entries[1].hundredsInput, '274');
    assert.equal(draftFocusFill.entries[1].rawScore.value(), 27400);
    assert.equal(draftFocusFill.entries[1].autoFilled, true);
    assert.equal(draftFocusFill.entries[1].manuallyEdited, false);
    assert.equal(draftFocusFill.diff, 0);
    assert.equal(draftFocusFill.isReady, true);

    // 直前編集欄自身へフォーカスが戻った場合は上書きしない
    const draftFocusSameAsEdited = session.fillFocusedDraftSlot(
      [
        { playerId: 'p1', hundredsInput: '433', manuallyEdited: true },
        { playerId: 'p2', hundredsInput: '284', manuallyEdited: true },
        { playerId: 'p3', hundredsInput: '198', manuallyEdited: true },
        { playerId: 'p4', hundredsInput: '95', manuallyEdited: true },
      ],
      'p1',
      rule,
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(draftFocusSameAsEdited.filled, false);
    assert.equal(draftFocusSameAsEdited.entries[0].hundredsInput, '433');
    assert.equal(draftFocusSameAsEdited.diff, 1000);

    // `-` 入力途中の欄へフォーカスが入った場合は上書きしない
    const draftFocusMinusInProgress = session.fillFocusedDraftSlot(
      [
        { playerId: 'p1', hundredsInput: '433', manuallyEdited: true },
        { playerId: 'p2', hundredsInput: '-', manuallyEdited: true },
        { playerId: 'p3', hundredsInput: '198', manuallyEdited: true },
        { playerId: 'p4', hundredsInput: '95', manuallyEdited: true },
      ],
      'p2',
      rule,
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(draftFocusMinusInProgress.filled, false);
    assert.equal(draftFocusMinusInProgress.entries[1].hundredsInput, '-');
    assert.equal(draftFocusMinusInProgress.entries[1].rawScore, null);

    // 他3人に `-` 入力途中が含まれる場合は上書きしない
    const draftFocusOtherMinus = session.fillFocusedDraftSlot(
      [
        { playerId: 'p1', hundredsInput: '-', manuallyEdited: true },
        { playerId: 'p2', hundredsInput: '284', manuallyEdited: true },
        { playerId: 'p3', hundredsInput: '198', manuallyEdited: true },
        { playerId: 'p4', hundredsInput: '95', manuallyEdited: true },
      ],
      'p2',
      rule,
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(draftFocusOtherMinus.filled, false);
    assert.equal(draftFocusOtherMinus.entries[1].hundredsInput, '284');

    // 既に合計一致している状態でフォーカスが入っても値は書き換えない
    const draftFocusNoop = session.fillFocusedDraftSlot(
      draftFocusFill.entries,
      'p3',
      rule,
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(draftFocusNoop.filled, false);
    assert.equal(draftFocusNoop.entries[2].hundredsInput, '198');
    assert.equal(draftFocusNoop.diff, 0);
    assert.equal(draftCleared.diff, null);
    assert.equal(draftCleared.isReady, false);

    // 手動上書きされた後は自動上書きされず合計不一致差分が算出される
    const draft3 = session.recalculateInlineDraft(
      [
        { playerId: 'p1', hundredsInput: '523' },
        { playerId: 'p2', hundredsInput: '284' },
        { playerId: 'p3', hundredsInput: '198' },
        { playerId: 'p4', hundredsInput: '10', autoFilled: true, manuallyEdited: true },
      ],
      rule
    );
    assert.equal(draft3.entries[3].rawScore.value(), 1000);
    assert.equal(draft3.diff, 1500);
    assert.equal(draft3.isReady, false);

    // 手動上書き済み4人目は他1人を空欄へ戻してもクリアされず保持され、逆に空欄となった1人が自動再計算される
    const draftManualKept = session.recalculateInlineDraft(
      [
        { playerId: 'p1', hundredsInput: null },
        { playerId: 'p2', hundredsInput: '284' },
        { playerId: 'p3', hundredsInput: '198' },
        { playerId: 'p4', hundredsInput: '10', autoFilled: true, manuallyEdited: true },
      ],
      rule
    );
    assert.equal(draftManualKept.entries[3].rawScore.value(), 1000);
    assert.equal(draftManualKept.entries[0].rawScore.value(), 50800);
    assert.equal(draftManualKept.entries[0].autoFilled, true);

    // 合計不一致時の半荘確定拒否（差分点数を含むエラー）
    assert.throws(
      () =>
        session.addHalfGame(
          {
            id: 'g-mismatch',
            entries: [
              { playerId: 'p1', seatOrder: 0, rawScore: 52300 },
              { playerId: 'p2', seatOrder: 1, rawScore: 28400 },
              { playerId: 'p3', seatOrder: 2, rawScore: 19800 },
              { playerId: 'p4', seatOrder: 3, rawScore: 1000 },
            ],
          },
          rule
        ),
      /差分=\+1500/
    );
  });

  it('RULE-00100-006 & 007 & 011: トビ判定・飛ばし相手単一選択・箱下0点止め複数トビ正常系および異常系・トビ賞を検証する', () => {
    const hakoshitaOffRule = new ScoringRule({
      id: 'rule-no-hako',
      name: '箱下なし',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [30, 10, -10, -30],
      roundingUnit: 100,
      roundingMethod: 'none',
      tieRule: 'seat',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: false,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });

    // 異常系1: 複数トビで他トビ該当者（rawScore < 0）を飛ばし相手に指定 → 確定拒否
    const multiTobiInvalid = new HalfGame({
      id: 'g-multi-bad',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 65000, bustedBy: null },
        { playerId: 'p2', seatOrder: 1, rawScore: 40000, bustedBy: null },
        { playerId: 'p3', seatOrder: 2, rawScore: -2000, bustedBy: 'p4' },
        { playerId: 'p4', seatOrder: 3, rawScore: -3000, bustedBy: 'p1' },
      ],
    });
    assert.throws(() => multiTobiInvalid.calculate(hakoshitaOffRule), /他トビ該当者を飛ばし相手に指定できない/);

    // 異常系2: トビ本人指定、非参加者指定、非トビ者への相手指定
    const selfBust = new HalfGame({
      id: 'g-self',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 60000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: -5000, bustedBy: 'p4' },
      ],
    });
    assert.throws(() => selfBust.calculate(hakoshitaOffRule), /トビ該当者本人を飛ばし相手に指定できない/);

    const outsiderBust = new HalfGame({
      id: 'g-out',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 60000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: -5000, bustedBy: 'p9' },
      ],
    });
    assert.throws(() => outsiderBust.calculate(hakoshitaOffRule), /非参加者を飛ばし相手に指定できない/);

    const nonBustedWithTarget = new HalfGame({
      id: 'g-non',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000, bustedBy: 'p2' },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    assert.throws(() => nonBustedWithTarget.calculate(hakoshitaOffRule), /非トビ参加者に飛ばし相手は指定できない/);

    // 正常系: 箱下0点止め複数トビ（p3=-2000はp2が飛ばし、p4=-3000は指定なし→入力素点最上位同点席順先頭p1へ加算）
    const multiTobiValid = new HalfGame({
      id: 'g-multi-ok',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 52500, bustedBy: null },
        { playerId: 'p2', seatOrder: 1, rawScore: 52500, bustedBy: null },
        { playerId: 'p3', seatOrder: 2, rawScore: -2000, bustedBy: 'p2' },
        { playerId: 'p4', seatOrder: 3, rawScore: -3000, bustedBy: null },
      ],
    });
    const res = multiTobiValid.calculate(hakoshitaOffRule);
    assert.equal(res.entryResultFor('p1').effectiveRawScore.value(), 49500);
    assert.equal(res.entryResultFor('p2').effectiveRawScore.value(), 50500);
    assert.equal(res.entryResultFor('p3').effectiveRawScore.value(), 0);
    assert.equal(res.entryResultFor('p4').effectiveRawScore.value(), 0);
    assert.equal(res.entryResultFor('p2').tobiPoint.value(), 10);
    assert.equal('bustedOthersCount' in res.entryResultFor('p2'), false);
    assert.equal(res.entryResultFor('p3').tobiPoint.value(), -10);
    assert.equal(res.entryResultFor('p4').tobiPoint.value(), 0);
    assert.equal(res.entryResultFor('p4').isBusted, true);
    assert.equal(res.pointSum.value(), 0);

    // トビOFF時はトビ判定・箱下・トビ賞を行わない
    const rules = new ScoringRuleList();
    rules.loadPresets();
    const mleague = rules.getById('rule-mleague');
    const resOff = multiTobiValid.calculate(mleague);
    assert.equal(resOff.entryResultFor('p3').isBusted, false);
    assert.equal(resOff.entryResultFor('p3').effectiveRawScore.value(), -2000);
    assert.equal(resOff.entryResultFor('p2').tobiPoint.value(), 0);

    // 箱下あり（hakoshita: true）時は負の入力素点をそのまま計算用素点とする
    const oneThree = rules.getById('rule-one-three');
    const resHakoshitaOn = multiTobiValid.calculate(oneThree);
    assert.equal(resHakoshitaOn.entryResultFor('p3').effectiveRawScore.value(), -2000);
    assert.equal(resHakoshitaOn.entryResultFor('p4').effectiveRawScore.value(), -3000);
    assert.equal(resHakoshitaOn.entryResultFor('p2').tobiPoint.value(), 10);
    assert.equal(resHakoshitaOn.entryResultFor('p3').tobiPoint.value(), -10);
    assert.equal(resHakoshitaOn.pointSum.value(), 0);
  });

  it('RULE-00100-009: 端数対象位5種×丸め方式4種の数直線端数丸めと境界値・異常系を検証する', () => {
    // 100点単位は丸めなし
    assert.equal(new RawScore(25500).round(100, 'none').value(), 25500);
    assert.equal(new RawScore(-3200).round(100, 'none').value(), -3200);

    // 500点単位
    assert.equal(new RawScore(25200).round(500, 'goshya').value(), 25000);
    assert.equal(new RawScore(25300).round(500, 'goshya').value(), 25500);
    assert.equal(new RawScore(25200).round(500, 'round').value(), 25000);
    assert.equal(new RawScore(25300).round(500, 'round').value(), 25500);
    assert.equal(new RawScore(25400).round(500, 'floor').value(), 25000);
    assert.equal(new RawScore(25100).round(500, 'ceil').value(), 25500);

    // 1000点単位（正数・負数の五捨六入・四捨五入・切り捨て・切り上げ）
    assert.equal(new RawScore(25500).round(1000, 'goshya').value(), 25000);
    assert.equal(new RawScore(25600).round(1000, 'goshya').value(), 26000);
    assert.equal(new RawScore(25500).round(1000, 'round').value(), 26000);
    assert.equal(new RawScore(25400).round(1000, 'round').value(), 25000);
    assert.equal(new RawScore(25900).round(1000, 'floor').value(), 25000);
    assert.equal(new RawScore(25100).round(1000, 'ceil').value(), 26000);

    assert.equal(new RawScore(-2500).round(1000, 'goshya').value(), -3000);
    assert.equal(new RawScore(-2400).round(1000, 'goshya').value(), -2000);
    assert.equal(new RawScore(-2500).round(1000, 'round').value(), -2000);
    assert.equal(new RawScore(-2600).round(1000, 'round').value(), -3000);
    assert.equal(new RawScore(-2100).round(1000, 'floor').value(), -3000);
    assert.equal(new RawScore(-2900).round(1000, 'ceil').value(), -2000);

    // 5000点単位
    assert.equal(new RawScore(27500).round(5000, 'goshya').value(), 25000);
    assert.equal(new RawScore(27600).round(5000, 'goshya').value(), 30000);
    assert.equal(new RawScore(27500).round(5000, 'round').value(), 30000);
    assert.equal(new RawScore(29900).round(5000, 'floor').value(), 25000);
    assert.equal(new RawScore(25100).round(5000, 'ceil').value(), 30000);

    // 10000点単位
    assert.equal(new RawScore(25000).round(10000, 'goshya').value(), 20000);
    assert.equal(new RawScore(25100).round(10000, 'goshya').value(), 30000);
    assert.equal(new RawScore(25000).round(10000, 'round').value(), 30000);
    assert.equal(new RawScore(29900).round(10000, 'floor').value(), 20000);
    assert.equal(new RawScore(20100).round(10000, 'ceil').value(), 30000);

    // 未定義単位・未定義方式エラー
    assert.throws(() => new RawScore(25000).round(200, 'goshya'), /未定義の端数対象位/);
    assert.throws(() => new RawScore(25000).round(1000, 'none'), /未定義の丸め方式/);
    assert.throws(() => new RawScore(25000).round(1000, 'invalid'), /未定義の丸め方式/);
  });

  it('RULE-00100-008 & 010 & 012 & 013: 同点折半/席順優先・1位逆算・焼き鳥2方式・内訳別0.1pt端数調整を検証する', () => {
    const customRule = new ScoringRule({
      id: 'rule-tie-yaki',
      name: '端数調整検証ルール',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [20, 10, -10, -20],
      roundingUnit: 100,
      roundingMethod: 'none',
      tieRule: 'split',
      tobiEnabled: false,
      tobiBonus: 0,
      hakoshita: true,
      yakitoriEnabled: true,
      yakitoriPenalty: 10,
      yakitoriMode: 'split',
    });

    // 3人同点トップ（p1, p2, p3 = 30000, p4 = 10000）+ 焼き鳥 p4 のみ（非焼き鳥3人で10pt山分け）
    // 非1位(p4): base = (10000 - 30000)/1000 = -20.0 -> 1位プール = +20.0
    // base 3人均等割: 20.0 / 3 = 6.666... -> 6.7 x 3 = 20.1 -> 席順先頭(p1)へ -0.1 調整 -> p1=6.6, p2=6.7, p3=6.7
    // uma 3人同点(1-3位枠: 20+10-10 = +20.0) -> 同じく p1=6.6, p2=6.7, p3=6.7, p4=-20
    // yakitori 1人(-10) を非焼き鳥3人(p1,p2,p3)へ山分け: 10.0 / 3 = 3.333... -> 3.3 x 3 = 9.9 -> 席順先頭(p1)へ +0.1 -> p1=3.4, p2=3.3, p3=3.3, p4=-10
    assert.equal('tieRuleLabel' in ScoringRule.prototype, false);
    assert.equal(customRule.showsSeatOrderInput(true), false);
    assert.equal(customRule.showsSeatOrderInput(false), false);
    assert.equal('resolveTieRule' in ScoringRule.prototype, false);
    assert.equal('tieRuleOverride' in HalfGame.prototype, false);

    const game = new HalfGame({
      id: 'g-3tie',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 30000, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 30000, yakitori: false },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000, yakitori: true },
      ],
    });
    assert.equal('tieRuleOverride' in game.toGameRecord('s1'), false);
    const calc = game.calculate(customRule);
    assert.equal(calc.entryResultFor('p1').rank, 1);
    assert.equal(calc.entryResultFor('p2').rank, 1);
    assert.equal(calc.entryResultFor('p3').rank, 1);
    assert.equal(calc.entryResultFor('p4').rank, 4);

    assert.equal(calc.entryResultFor('p1').basePoint.value(), 6.6);
    assert.equal(calc.entryResultFor('p2').basePoint.value(), 6.7);
    assert.equal(calc.entryResultFor('p3').basePoint.value(), 6.7);
    assert.equal(calc.entryResultFor('p4').basePoint.value(), -20);

    assert.equal(calc.entryResultFor('p1').umaPoint.value(), 6.6);
    assert.equal(calc.entryResultFor('p2').umaPoint.value(), 6.7);
    assert.equal(calc.entryResultFor('p3').umaPoint.value(), 6.7);
    assert.equal(calc.entryResultFor('p4').umaPoint.value(), -20);

    assert.equal(calc.entryResultFor('p1').yakitoriPoint.value(), 3.4);
    assert.equal(calc.entryResultFor('p2').yakitoriPoint.value(), 3.3);
    assert.equal(calc.entryResultFor('p3').yakitoriPoint.value(), 3.3);
    assert.equal(calc.entryResultFor('p4').yakitoriPoint.value(), -10);

    assert.equal(calc.entryResultFor('p1').totalPoint.value(), 16.6);
    assert.equal(calc.entryResultFor('p2').totalPoint.value(), 16.7);
    assert.equal(calc.entryResultFor('p3').totalPoint.value(), 16.7);
    assert.equal(calc.entryResultFor('p4').totalPoint.value(), -50);
    assert.equal(calc.pointSum.value(), 0);

    // 席順優先ルール適用時は席順どおりに個別順位・個別ウマになる（席順指定欄は同点発生時のみ表示）
    const seatRule = new ScoringRule({
      ...customRule.toRecord(),
      id: 'rule-tie-seat',
      tieRule: 'seat',
    });
    assert.equal(seatRule.showsSeatOrderInput(true), true);
    assert.equal(seatRule.showsSeatOrderInput(false), false);

    const seatGame = new HalfGame({
      id: 'g-seat',
      gameNumber: 2,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 30000, yakitori: true },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000, yakitori: true },
        { playerId: 'p3', seatOrder: 2, rawScore: 30000, yakitori: true },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000, yakitori: true },
      ],
    });
    const seatCalc = seatGame.calculate(seatRule);
    assert.equal(seatCalc.entryResultFor('p1').rank, 1);
    assert.equal(seatCalc.entryResultFor('p2').rank, 2);
    assert.equal(seatCalc.entryResultFor('p3').rank, 3);
    assert.equal(seatCalc.entryResultFor('p1').umaPoint.value(), 20);
    assert.equal(seatCalc.entryResultFor('p2').umaPoint.value(), 10);
    assert.equal(seatCalc.entryResultFor('p3').umaPoint.value(), -10);
    // 4人全員焼き鳥はpt移動0
    assert.equal(seatCalc.entryResultFor('p1').yakitoriPoint.value(), 0);
    assert.equal(seatCalc.entryResultFor('p4').yakitoriPoint.value(), 0);
    assert.equal(seatCalc.pointSum.value(), 0);

    // 単独トップ1人・非焼き鳥3人・焼き鳥1人での yakitoriMode: 'top' vs 'split' の分配差異を検証する
    const topYakiRule = new ScoringRule({
      ...customRule.toRecord(),
      id: 'rule-yaki-top',
      yakitoriMode: 'top',
    });
    const soloTopGame = new HalfGame({
      id: 'g-solo-top-yaki',
      gameNumber: 3,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, yakitori: false },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000, yakitori: true },
      ],
    });
    const soloTopModeRes = soloTopGame.calculate(topYakiRule);
    assert.equal(soloTopModeRes.entryResultFor('p1').yakitoriPoint.value(), 10);
    assert.equal(soloTopModeRes.entryResultFor('p2').yakitoriPoint.value(), 0);
    assert.equal(soloTopModeRes.entryResultFor('p3').yakitoriPoint.value(), 0);
    assert.equal(soloTopModeRes.entryResultFor('p4').yakitoriPoint.value(), -10);

    const soloSplitModeRes = soloTopGame.calculate(customRule);
    assert.equal(soloSplitModeRes.entryResultFor('p1').yakitoriPoint.value(), 3.4);
    assert.equal(soloSplitModeRes.entryResultFor('p2').yakitoriPoint.value(), 3.3);
    assert.equal(soloSplitModeRes.entryResultFor('p3').yakitoriPoint.value(), 3.3);
    assert.equal(soloSplitModeRes.entryResultFor('p4').yakitoriPoint.value(), -10);

    // 焼き鳥該当者0人のときはポイント移動0pt
    const zeroYakiGame = new HalfGame({
      id: 'g-zero-yaki',
      gameNumber: 4,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, yakitori: false },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000, yakitori: false },
      ],
    });
    const zeroYakiCalc = zeroYakiGame.calculate(topYakiRule);
    for (const r of zeroYakiCalc) {
      assert.equal(r.yakitoriPoint.value(), 0);
    }
    assert.equal(zeroYakiCalc.pointSum.value(), 0);
  });

  it('RULE-00100-014 & 015: 半荘削除の昇順再採番・セッション削除連動・送金変化時完了クリアと維持を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    store.createSession({
      id: 's1',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 100,
      chipPrice: 100,
    });

    store.addHalfGame('s1', {
      id: 'g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    store.addHalfGame('s1', {
      id: 'g2',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 30000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 20000 },
      ],
    });
    store.addHalfGame('s1', {
      id: 'g3',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 25000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 25000 },
      ],
    });

    // 単一送金精算の完了チェックをONにする（トグルON -> OFF -> ON も確認）
    const beforeSettle = store.settleSession('s1');
    assert.ok(beforeSettle.transferCount() >= 2);
    const firstTransfer = beforeSettle.transferAt(0);
    const secondTransfer = beforeSettle.transferAt(1);
    assert.equal(store.toggleTransferSettled('s1', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId()), true);
    assert.equal(store.toggleTransferSettled('s1', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId()), false);
    assert.equal(store.toggleTransferSettled('s1', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId()), true);
    assert.equal(store.toggleTransferSettled('s1', secondTransfer.fromPlayerId(), secondTransfer.toPlayerId()), true);

    // 半荘g3（全員25000、全員同点折半0pt）を削除 → 送金ペア・送金額が変わらないため完了状態が保持され、連番が1,2になる
    store.removeHalfGame('s1', 'g3');
    const gamesAfterRemove3 = [...store.sessions().getById('s1').gamesIterable()];
    assert.deepEqual(
      gamesAfterRemove3.map((g) => [g.id(), g.gameNumber()]),
      [
        ['g1', 1],
        ['g2', 2],
      ]
    );
    const afterSameSettle = store.settleSession('s1');
    assert.equal(afterSameSettle.transferAt(0).isSettled(), true);
    assert.equal(afterSameSettle.transferAt(1).isSettled(), true);

    // g1を削除 → g2が1番へ再採番され、送金金額が変化した完了状態は消去される
    store.removeHalfGame('s1', 'g1');
    const gamesAfterRemove1 = [...store.sessions().getById('s1').gamesIterable()];
    assert.deepEqual(
      gamesAfterRemove1.map((g) => [g.id(), g.gameNumber()]),
      [['g2', 1]]
    );
    const afterChangedSettle = store.settleSession('s1');
    for (const tr of afterChangedSettle) {
      assert.equal(tr.isSettled(), false);
    }

    // 不在半荘・不在セッション・存在しない移動ペアの指定はエラー
    assert.throws(() => store.removeHalfGame('s1', 'missing-g'), /存在しない/);
    assert.throws(() => store.toggleTransferSettled('missing-s', 'p4', 'p1'), /存在しない/);
    assert.throws(() => store.toggleTransferSettled('s1', 'p1', 'p4'), /対象の移動明細が存在しない/);
    assert.throws(() => store.toggleTransferSettled('s1', 'p9', 'p1'), /対象の移動明細が存在しない/);

    // セッション削除連動（関連データ一式削除＋選択中セッション更新）
    store.removeSession('s1');
    assert.equal(store.sessions().count(), 0);
    assert.equal(store.currentSessionId(), null);
    assert.throws(() => store.removeSession('s1'), /存在しない/);
  });
});

describe('対局精算・場代配分・最小送金ルール (RULE-00200-002〜007)', () => {
  it('RULE-00200-002 & 005 & 006: ポイント収支端数調整・場代除外収支・チップ不一致時の単一送金抑止と単価0円境界を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);

    // レート1円で0.1pt端数丸め差額が発生するケース（+0.5, +0.5, -0.5, -0.5 → Math.round: 1, 1, 0, 0 合計+2 → 最下位同点登録順末尾p4へ -2調整 → 1, 1, 0, -2）
    store.addRule({
      id: 'rule-flat',
      name: 'ウマなし0.1pt',
      startPoints: 25000,
      returnPoints: 25000,
      uma: [0, 0, 0, 0],
      roundingUnit: 100,
      roundingMethod: 'none',
      tieRule: 'split',
      tobiEnabled: false,
      tobiBonus: 0,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    store.createSession({
      id: 's-round',
      date: '2026-04-10',
      ruleId: 'rule-flat',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 1,
      chipPrice: 100,
    });
    store.addHalfGame('s-round', {
      id: 'g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 25500 },
        { playerId: 'p2', seatOrder: 1, rawScore: 25500 },
        { playerId: 'p3', seatOrder: 2, rawScore: 24500 },
        { playerId: 'p4', seatOrder: 3, rawScore: 24500 },
      ],
    });

    const res = store.settleSession('s-round');
    assert.equal('pointMoney' in res.memberStat('p1'), false);
    assert.equal('chipMoney' in res.memberStat('p1'), false);
    assert.equal(res.memberStat('p1').pointAmount, 1);
    assert.equal(res.memberStat('p2').pointAmount, 1);
    assert.equal(res.memberStat('p3').pointAmount, 0);
    assert.equal(res.memberStat('p4').pointAmount, -2);
    assert.equal(res.gameBalanceSum(), 0);
    assert.equal(res.settlementSum(), 0);

    // 場代立替後に1件完了記録してからチップ合計不一致（単価>0）を発生させる → 単一精算全体が抑止され既存の完了状態もクリアされる
    store.updateSessionFeePayment('s-round', 'p1', 4000);
    const beforeMismatchTr = store.settleSession('s-round').transferAt(0);
    assert.equal(
      store.toggleTransferSettled('s-round', beforeMismatchTr.fromPlayerId(), beforeMismatchTr.toPlayerId()),
      true
    );

    store.updateSessionChips('s-round', { p1: 3, p2: 0, p3: 0, p4: 0 });
    const mismatchRes = store.settleSession('s-round');
    assert.equal(mismatchRes.hasChipMismatch(), true);
    assert.equal(mismatchRes.hasManualFeeMismatch(), false);
    assert.equal(mismatchRes.isTransferSuppressed(), true);
    assert.equal(mismatchRes.transferCount(), 0);
    assert.deepEqual([...mismatchRes], []);
    assert.ok(mismatchRes.chipWarningMessage().includes('チップ合計が0枚と一致しない（現在: +3枚）'));
    assert.equal(mismatchRes.manualFeeWarningMessage(), null);
    assert.equal(mismatchRes.warningMessage(), mismatchRes.chipWarningMessage());
    assert.throws(() => mismatchRes.formatShareText(store.players()), /不一致が未解消/);
    assert.throws(
      () => store.toggleTransferSettled('s-round', beforeMismatchTr.fromPlayerId(), beforeMismatchTr.toPlayerId()),
      /不一致が未解消/
    );
    assert.deepEqual(JSON.parse(store.exportJson()).settledTransfers, []);

    // チップ合計が負数のズレ（-2枚）でも符号付きメッセージで抑止されること
    store.updateSessionChips('s-round', { p1: -2, p2: 0, p3: 0, p4: 0 });
    assert.ok(store.settleSession('s-round').chipWarningMessage().includes('現在: -2枚'));

    // 境界検証: チップ合計が非0枚でもチップ単価が 0円 のときは不一致抑止とならず送金リストが算出される（RULE-00200-002, 006）
    store.updateSessionChipPrice('s-round', 0);
    const zeroPriceRes = store.settleSession('s-round');
    assert.equal(zeroPriceRes.chipSum(), -2);
    assert.equal(zeroPriceRes.hasChipMismatch(), false);
    assert.equal(zeroPriceRes.isTransferSuppressed(), false);
    assert.equal(zeroPriceRes.warningMessage(), null);
    assert.equal(zeroPriceRes.gameBalanceSum(), 0);
    assert.equal(zeroPriceRes.settlementSum(), 0);
    assert.ok(zeroPriceRes.transferCount() > 0);

    // チップ単価を100円へ戻し、一括更新で合計0枚へ整合復帰する
    store.updateSessionChipPrice('s-round', 100);
    assert.equal(store.settleSession('s-round').isTransferSuppressed(), true);
    store.updateSessionChips('s-round', { p1: 3, p2: -3, p3: 0, p4: 0 });
    const fixedRes = store.settleSession('s-round');
    assert.equal(fixedRes.hasChipMismatch(), false);
    assert.equal(fixedRes.isTransferSuppressed(), false);
    assert.equal(fixedRes.warningMessage(), null);
    assert.equal(fixedRes.chipSum(), 0);
    assert.equal(fixedRes.gameBalanceSum(), 0);
    assert.equal(fixedRes.settlementSum(), 0);
    assert.equal(fixedRes.formatShareText(store.players()).split('\n')[0], '【雀卓 集計】2026-04-10');

    // 廃止済みの3区分メソッド・旧メソッドが撤去され、単一精算メソッドが存在すること
    assert.equal('categorySettlement' in SettlementResult.prototype, false);
    assert.equal('feeSettlementSum' in SettlementResult.prototype, false);
    assert.equal('isShareTextSuppressed' in SettlementResult.prototype, false);
    assert.equal('isTransferSuppressed' in SettlementResult.prototype, true);
    assert.equal('transferCount' in SettlementResult.prototype, true);
    assert.equal('transferAt' in SettlementResult.prototype, true);
    assert.equal('findTransfer' in SettlementResult.prototype, true);
    assert.equal('hasMatchingTransfer' in SettlementResult.prototype, true);
    assert.equal('updateChip' in GameSession.prototype, false);
    assert.equal('adjustChipToZero' in GameSession.prototype, false);
    assert.equal('updateSessionChip' in JanboStore.prototype, false);
    assert.equal('adjustSessionChipToZero' in JanboStore.prototype, false);
    assert.equal('aggregateStats' in JanboStore.prototype, false);
    assert.equal('aggregateStats' in GameSessionList.prototype, false);

    // 負の換算値・非整数は拒否
    assert.throws(() => store.updateSessionRate('s-round', -1), /0P以上の整数/);
    assert.throws(() => store.updateSessionChipPrice('s-round', -100), /0P以上の整数/);
    assert.throws(() => store.updateSessionChipPrice('s-round', 1.5), /1P単位の整数/);
    assert.throws(() => store.updateSessionChips('s-round', { p1: 1.5, p2: 0, p3: 0, p4: 0 }), /1枚単位の整数/);
  });

  it('RULE-00200-001: チップ自動計算（fillFocusedChipDraftSlot）と全メンバー一括更新（updateSessionChips）を検証する', () => {
    let saveCount = 0;
    const countingStorage = {
      data: new Map(),
      getItem(k) {
        return this.data.has(k) ? this.data.get(k) : null;
      },
      setItem(k, v) {
        saveCount += 1;
        this.data.set(k, String(v));
      },
      removeItem(k) {
        this.data.delete(k);
      },
    };
    const store = new JanboStore({ storage: countingStorage });
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    const session = store.createSession({
      id: 's-chip-bulk',
      date: '2026-04-15',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 0,
      chipPrice: 200,
    });

    // 合計ズレ発生時に別メンバー欄へフォーカスすると -sum(others) を自動入力する
    const filled1 = session.fillFocusedChipDraftSlot(
      { p1: '5', p2: '-2', p3: '0', p4: '0' },
      'p4',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(filled1.filled, true);
    assert.equal(filled1.chips.p4, '-3');
    assert.equal(filled1.value, -3);
    assert.equal(filled1.chipSum, 0);
    assert.equal(filled1.isBalanced, true);

    // 対象が空欄で他メンバーが有効整数時も自動入力する
    const filledEmpty = session.fillFocusedChipDraftSlot(
      { p1: '5', p2: '-2', p3: '0', p4: '' },
      'p4',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(filledEmpty.filled, true);
    assert.equal(filledEmpty.chips.p4, '-3');
    assert.equal(filledEmpty.chipSum, 0);

    // 他メンバー合計が0で対象が非ゼロのとき -0 ではなく 0 を自動入力する
    const filledZero = session.fillFocusedChipDraftSlot(
      { p1: '2', p2: '-2', p3: '0', p4: '4' },
      'p4',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(filledZero.filled, true);
    assert.equal(filledZero.chips.p4, '0');
    assert.equal(Object.is(filledZero.value, -0), false);

    // 既に合計0のときは書き換えない
    const noopBalanced = session.fillFocusedChipDraftSlot(
      { p1: '5', p2: '-2', p3: '0', p4: '-3' },
      'p3',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(noopBalanced.filled, false);
    assert.equal(noopBalanced.chips.p3, '0');
    assert.equal(noopBalanced.chipSum, 0);

    // 直前編集欄自身は上書きしない
    const noopLastEdited = session.fillFocusedChipDraftSlot(
      { p1: '5', p2: '-2', p3: '0', p4: '0' },
      'p1',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(noopLastEdited.filled, false);
    assert.equal(noopLastEdited.chips.p1, '5');
    assert.equal(noopLastEdited.chipSum, 3);

    // `-` 入力途中の欄は上書きしない
    const noopSignOnly = session.fillFocusedChipDraftSlot(
      { p1: '5', p2: '-2', p3: '0', p4: '-' },
      'p4',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(noopSignOnly.filled, false);
    assert.equal(noopSignOnly.chips.p4, '-');
    assert.equal(noopSignOnly.chipSum, null);

    // 他メンバーに `-` または空欄が含まれる場合は上書きしない
    const noopOtherIncomplete = session.fillFocusedChipDraftSlot(
      { p1: '-', p2: '-2', p3: '0', p4: '0' },
      'p4',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(noopOtherIncomplete.filled, false);
    assert.equal(noopOtherIncomplete.chips.p4, '0');

    // 不正プレイヤー・不正文字は拒否
    assert.throws(
      () => session.fillFocusedChipDraftSlot({ p1: '0', p2: '0', p3: '0', p4: '0' }, 'p9'),
      /セッション外のプレイヤー/
    );
    assert.throws(
      () => session.fillFocusedChipDraftSlot({ p1: 'abc', p2: '0', p3: '0', p4: '0' }, 'p4'),
      /入力が不正/
    );

    // updateSessionChips: 1回の保存と精算完了状態同期で一括確定
    const beforeSaves = saveCount;
    store.updateSessionChips('s-chip-bulk', { p1: 5, p2: -2, p3: 0, p4: -3 });
    assert.equal(saveCount, beforeSaves + 1);
    assert.equal(session.chipOf('p1'), 5);
    assert.equal(session.chipOf('p2'), -2);
    assert.equal(session.chipOf('p3'), 0);
    assert.equal(session.chipOf('p4'), -3);

    const beforeTransfers = store.settleSession('s-chip-bulk');
    const tr0 = beforeTransfers.transferAt(0); // p4 -> p1: 600円
    const tr1 = beforeTransfers.transferAt(1); // p2 -> p1: 400円
    store.toggleTransferSettled('s-chip-bulk', tr0.fromPlayerId(), tr0.toPlayerId());
    store.toggleTransferSettled('s-chip-bulk', tr1.fromPlayerId(), tr1.toPlayerId());
    assert.equal(store.settleSession('s-chip-bulk').transferAt(0).isSettled(), true);
    assert.equal(store.settleSession('s-chip-bulk').transferAt(1).isSettled(), true);

    // 一括更新で送金額が変わったペア（p2->p1: 400->200）のみ完了状態がクリアされ、同一金額ペア（p4->p1: 600）は維持される
    store.updateSessionChips('s-chip-bulk', { p1: 4, p2: -1, p3: 0, p4: -3 });
    const afterBulk = store.settleSession('s-chip-bulk');
    assert.equal(afterBulk.findTransfer('p4', 'p1').isSettled(), true);
    assert.equal(afterBulk.findTransfer('p2', 'p1').isSettled(), false);

    // 欠落メンバー・セッション外メンバー・非整数は既存値を変更せず拒否する
    assert.throws(
      () => store.updateSessionChips('s-chip-bulk', { p1: 1, p2: -1, p3: 0 }),
      /不足している/
    );
    assert.throws(
      () => store.updateSessionChips('s-chip-bulk', { p1: 1, p2: -1, p3: 0, p4: 0, p9: 0 }),
      /セッション外のプレイヤー/
    );
    assert.throws(
      () => store.updateSessionChips('s-chip-bulk', { p1: 1, p2: 1.5, p3: 0, p4: 0 }),
      /1枚単位の整数/
    );
    assert.equal(session.chipOf('p1'), 4);
    assert.equal(session.chipOf('p2'), -1);
  });

  it('RULE-00200-003 & 004: 立替場代5方式（均等割・参加半荘数按分・ラス払い・トップ払い・手動指定）を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);

    // 均等割（5人で10003円 → 2000円×5 + 端数3円 → 登録順先頭3人 p1,p2,p3 が2001円、p4,p5 が2000円）
    const s = store.createSession({
      id: 's-fee',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 0,
      chipPrice: 0,
    });
    store.updateSessionFeePayment('s-fee', 'p1', 10003);
    store.updateSessionFeeSplitMode('s-fee', 'equal');
    const equalRes = store.settleSession('s-fee');
    assert.equal(equalRes.memberStat('p1').feeShare, 2001);
    assert.equal(equalRes.memberStat('p2').feeShare, 2001);
    assert.equal(equalRes.memberStat('p3').feeShare, 2001);
    assert.equal(equalRes.memberStat('p4').feeShare, 2000);
    assert.equal(equalRes.memberStat('p5').feeShare, 2000);

    // 参加半荘数按分（延べ参加数0戦時は全員重み1の均等割と同じ）
    store.updateSessionFeeSplitMode('s-fee', 'games');
    const zeroGamesRes = store.settleSession('s-fee');
    assert.equal(zeroGamesRes.memberStat('p1').feeShare, 2001);
    assert.equal(zeroGamesRes.memberStat('p5').feeShare, 2000);

    // 半荘2戦登録（p1:2戦, p2:2戦, p3:2戦, p4:1戦, p5:1戦、延べ8戦、場代10000円）
    store.updateSessionFeePayment('s-fee', 'p1', 10000);
    store.addHalfGame('s-fee', {
      id: 'g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 30000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 20000 },
      ],
    });
    store.addHalfGame('s-fee', {
      id: 'g2',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 25000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
        { playerId: 'p5', seatOrder: 3, rawScore: 25000 },
      ],
    });
    const gamesRes = store.settleSession('s-fee');
    assert.equal(gamesRes.memberStat('p1').feeShare, 2500);
    assert.equal(gamesRes.memberStat('p2').feeShare, 2500);
    assert.equal(gamesRes.memberStat('p3').feeShare, 2500);
    assert.equal(gamesRes.memberStat('p4').feeShare, 1250);
    assert.equal(gamesRes.memberStat('p5').feeShare, 1250);

    // 参加半荘数按分の端数残額（小数部大優先 → 同値時登録順先頭）:
    // 場代1005円 / 重み [2,2,2,1,1] (計8) → 251.25×3 (余2), 125.625×2 (余5) → 切捨計 251*3 + 125*2 = 1003、残額2円 → 小数部大きい p4, p5 へ +1円！
    store.updateSessionFeePayment('s-fee', 'p1', 1005);
    const gamesFracRes = store.settleSession('s-fee');
    assert.equal(gamesFracRes.memberStat('p1').feeShare, 251);
    assert.equal(gamesFracRes.memberStat('p2').feeShare, 251);
    assert.equal(gamesFracRes.memberStat('p3').feeShare, 251);
    assert.equal(gamesFracRes.memberStat('p4').feeShare, 126);
    assert.equal(gamesFracRes.memberStat('p5').feeShare, 126);
    store.updateSessionFeePayment('s-fee', 'p1', 10000);

    // ラス払い（p3, p4が最下位同点 → 参加登録順末尾のp4が全額10000円負担）
    store.updateSessionFeeSplitMode('s-fee', 'last');
    const lastRes = store.settleSession('s-fee');
    assert.equal(lastRes.memberStat('p4').feeShare, 10000);
    assert.equal(lastRes.memberStat('p3').feeShare, 0);

    // トップ払い（p1, p2が最上位同点 → 参加登録順先頭のp1が全額10000円負担）
    store.updateSessionFeeSplitMode('s-fee', 'top');
    const topRes = store.settleSession('s-fee');
    assert.equal(topRes.memberStat('p1').feeShare, 10000);
    assert.equal(topRes.memberStat('p2').feeShare, 0);

    // 手動指定: 不一致時は単一送金精算全体（送金算出・完了チェック・精算テキスト出力）を抑止し、一致時は解除される
    store.updateSessionRate('s-fee', 50);
    store.updateSessionFeeSplitMode('s-fee', 'manual');
    store.updateSessionManualFeeShare('s-fee', 'p1', 4000);
    const manualMismatch = store.settleSession('s-fee');
    assert.equal(manualMismatch.hasManualFeeMismatch(), true);
    assert.equal(manualMismatch.hasChipMismatch(), false);
    assert.equal(manualMismatch.isTransferSuppressed(), true);
    assert.equal(manualMismatch.transferCount(), 0);
    assert.deepEqual([...manualMismatch], []);
    assert.ok(manualMismatch.manualFeeWarningMessage().includes('各自の場代負担（手動指定）の合計が場代総額と一致しない'));
    assert.equal(manualMismatch.warningMessage(), manualMismatch.manualFeeWarningMessage());
    assert.throws(() => store.toggleTransferSettled('s-fee', 'p2', 'p1'), /不一致が未解消/);
    assert.throws(() => manualMismatch.formatShareText(store.players()), /不一致が未解消/);

    // チップ不一致と手動場代不一致が同時発生した場合は両方の解消案内が出力されること
    store.updateSessionChipPrice('s-fee', 200);
    store.updateSessionChips('s-fee', { p1: 1, p2: 0, p3: 0, p4: 0, p5: 0 });
    const bothMismatch = store.settleSession('s-fee');
    assert.equal(bothMismatch.hasChipMismatch(), true);
    assert.equal(bothMismatch.hasManualFeeMismatch(), true);
    assert.equal(bothMismatch.isTransferSuppressed(), true);
    assert.ok(bothMismatch.warningMessage().includes('チップ合計'));
    assert.ok(bothMismatch.warningMessage().includes('各自の場代負担'));
    store.updateSessionChips('s-fee', { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0 });

    store.updateSessionManualFeeShare('s-fee', 'p2', 6000);
    const manualOk = store.settleSession('s-fee');
    assert.equal(manualOk.hasManualFeeMismatch(), false);
    assert.equal(manualOk.isTransferSuppressed(), false);
    assert.equal(manualOk.warningMessage(), null);
    assert.equal(manualOk.settlementSum(), 0);
    assert.ok(manualOk.transferCount() > 0);
    const okTr = manualOk.transferAt(0);
    assert.equal(store.toggleTransferSettled('s-fee', okTr.fromPlayerId(), okTr.toPlayerId()), true);
    assert.equal(store.settleSession('s-fee').transferAt(0).isSettled(), true);

    // 場代総額0円でも手動負担額が非ゼロなら不一致を検知して単一精算を抑止し、完了チェック状態も消去する
    store.updateSessionFeePayment('s-fee', 'p1', 0);
    const zeroFeeManualMismatch = store.settleSession('s-fee');
    assert.equal(zeroFeeManualMismatch.hasManualFeeMismatch(), true);
    assert.equal(zeroFeeManualMismatch.isTransferSuppressed(), true);
    assert.equal(zeroFeeManualMismatch.transferCount(), 0);
    assert.deepEqual(JSON.parse(store.exportJson()).settledTransfers, []);

    // 手動以外の方式へ切り替えると手動負担額が残っていても不一致抑止が解除されること
    store.updateSessionFeeSplitMode('s-fee', 'equal');
    assert.equal(store.settleSession('s-fee').hasManualFeeMismatch(), false);
    assert.equal(store.settleSession('s-fee').isTransferSuppressed(), false);

    // 負の各自の場代負担（手動指定）・非整数の場代立替・未定義方式の拒否（未定義方式エラー時は変更前の方式が保持される）
    assert.throws(() => store.updateSessionFeePayment('s-fee', 'p1', 100.5), /1P単位の整数/);
    assert.throws(() => store.updateSessionManualFeeShare('s-fee', 'p1', -100), /0P以上の整数/);
    assert.throws(() => store.updateSessionFeeSplitMode('s-fee', 'unknown'), /未定義の場代割り勘方法/);
    assert.equal(s.feeSplitMode(), 'equal');
    assert.equal(s.id(), 's-fee');
  });

  it('RULE-00200-006: 部分集合相殺を含む厳密な最小送金回数と同件数時タイブレーク全段一意決定を検証する', () => {
    const rules = new ScoringRuleList();
    rules.loadPresets();
    const rule = rules.getById('rule-one-three');

    // 5人ケース: 債権者 p1(+700), p2(+600) / 債務者 p3(-600), p4(-400), p5(-300)
    // 貪欲法は p3(600)->p1(700) を選んで4回になるが、部分集合相殺 {p2(+600), p3(-600)} + {p1(+700), p4(-400), p5(-300)} は厳密3回
    const session = new GameSession({
      id: 's-opt',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 0,
      chipPrice: 100,
      chips: { p1: 7, p2: 6, p3: -6, p4: -4, p5: -3 },
    });
    const settled = session.settle(rule);
    assert.equal(settled.transferCount(), 3);
    const items = [...settled].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]);
    assert.deepEqual(items, [
      ['p3', 'p2', 600],
      ['p4', 'p1', 400],
      ['p5', 'p1', 300],
    ]);

    // 6人ケース: {p2(+500), p5(-500)} が1回 + {p1(+900), p3(+400), p4(-600), p6(-700)} が3回 → 合計4回
    const session6 = new GameSession({
      id: 's-opt6',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
      rate: 0,
      chipPrice: 100,
      chips: { p1: 9, p2: 5, p3: 4, p4: -6, p5: -5, p6: -7 },
    });
    const settled6 = session6.settle(rule);
    assert.equal(settled6.transferCount(), 4);
    assert.deepEqual(
      [...settled6].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]),
      [
        ['p6', 'p1', 700],
        ['p5', 'p2', 500],
        ['p4', 'p3', 400],
        ['p4', 'p1', 200],
      ]
    );

    // 同件数解タイブレーク（最大送金額降順 → 支払者登録順昇順）:
    // p1(+800), p2(+400), p3(-500), p4(-500), p5(-200) は最小4回で、[500,300,200,200] より [500,400,200,100] が優先され、先頭500円は p3 < p4 が選ばれる
    const maxAmountTieSession = new GameSession({
      id: 's-tie-amount',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 0,
      chipPrice: 100,
      chips: { p1: 8, p2: 4, p3: -5, p4: -5, p5: -2 },
    });
    assert.deepEqual(
      [...maxAmountTieSession.settle(rule)].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]),
      [
        ['p3', 'p1', 500],
        ['p4', 'p2', 400],
        ['p5', 'p1', 200],
        ['p4', 'p1', 100],
      ]
    );

    // 同件数・同金額・同支払者での受取者登録順昇順タイブレーク: p1(+1000), p2(+1000), p3(-1000), p4(-1000)
    const tieSession = new GameSession({
      id: 's-tie-tr',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 0,
      chipPrice: 1000,
      chips: { p1: 1, p2: 1, p3: -1, p4: -1 },
    });
    const tieSettled = tieSession.settle(rule);
    assert.deepEqual(
      [...tieSettled].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]),
      [
        ['p3', 'p1', 1000],
        ['p4', 'p2', 1000],
      ]
    );
  });

  it('RULE-00200-005 & 006 & RULE-00100-015: 単一送金精算の一括相殺・7項目対応内訳・完了保持とクリア・共有テキスト出力・モデル不変性を検証する', () => {
    // TransferItem の単一精算構造・不変性・異常系を全件突合検証
    assert.equal('category' in TransferItem.prototype, false);
    assert.equal('settlementCategory' in TransferItem.prototype, false);
    const sampleTransfer = new TransferItem({ fromPlayerId: ' p3 ', toPlayerId: ' p2 ', amount: 2000 });
    assert.equal(Object.isFrozen(sampleTransfer), true);
    assert.equal(sampleTransfer.fromPlayerId(), 'p3');
    assert.equal(sampleTransfer.toPlayerId(), 'p2');
    assert.equal(sampleTransfer.amount(), 2000);
    assert.equal(sampleTransfer.pointAmount().value(), 2000);
    assert.equal(sampleTransfer.isSettled(), false);
    assert.equal(sampleTransfer.pairKey(), 'p3->p2');
    assert.equal(
      sampleTransfer.matches(new TransferItem({ fromPlayerId: 'p3', toPlayerId: 'p2', amount: new PointAmount(2000), settled: true })),
      true
    );
    assert.equal(
      sampleTransfer.matches(new TransferItem({ fromPlayerId: 'p3', toPlayerId: 'p2', amount: 1500 })),
      false
    );
    assert.equal(sampleTransfer.matches({}), false);
    const settledTransfer = sampleTransfer.withSettled(true);
    assert.equal(settledTransfer.isSettled(), true);
    assert.deepEqual(settledTransfer.toSettledRecord(' s-single '), {
      sessionId: 's-single',
      fromPlayerId: 'p3',
      toPlayerId: 'p2',
      amount: 2000,
    });
    assert.equal('category' in settledTransfer.toSettledRecord('s-single'), false);

    assert.throws(() => new TransferItem(null), /移動明細定義オブジェクトが必須/);
    assert.throws(() => new TransferItem([]), /移動明細定義オブジェクトが必須/);
    assert.throws(() => new TransferItem({ fromPlayerId: ' ', toPlayerId: 'p2', amount: 500 }), /移動元IDは非空文字列/);
    assert.throws(() => new TransferItem({ fromPlayerId: 'p1', toPlayerId: '', amount: 500 }), /移動先IDは非空文字列/);
    assert.throws(() => new TransferItem({ fromPlayerId: 'p1', toPlayerId: ' p1 ', amount: 500 }), /同一プレイヤー間/);
    assert.throws(() => new TransferItem({ fromPlayerId: 'p1', toPlayerId: 'p2', amount: 0 }), /1P以上の正の整数/);
    assert.throws(() => new TransferItem({ fromPlayerId: 'p1', toPlayerId: 'p2', amount: -100 }), /1P以上の正の整数/);
    assert.throws(() => new TransferItem({ fromPlayerId: 'p1', toPlayerId: 'p2', amount: new PointAmount(0) }), /1P以上の正の整数/);
    assert.throws(() => new TransferItem({ fromPlayerId: 'p1', toPlayerId: 'p2', amount: 500, settled: 'yes' }), /真偽値/);
    assert.throws(() => settledTransfer.toSettledRecord('  '), /対局セッションIDは非空文字列/);

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    store.createSession({
      id: 's-single',
      date: '2026-05-20',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });

    // 移動0件（半荘0戦・チップ0・場代0）時の集計テキスト出力検証
    const zeroSettle = store.settleSession('s-single');
    assert.equal(zeroSettle.transferCount(), 0);
    assert.equal(
      zeroSettle.formatShareText(store.players()),
      [
        '【雀卓 集計】2026-05-20',
        '■ ポイント移動リスト',
        '・移動なし',
        '■ メンバー集計',
        '・祥吾: 平均着順 — / 0pt / 合計P 0P',
        '・ふじ: 平均着順 — / 0pt / 合計P 0P',
        '・亀井: 平均着順 — / 0pt / 合計P 0P',
        '・恵一: 平均着順 — / 0pt / 合計P 0P',
      ].join('\n')
    );

    // 半荘1戦（ワンスリー・持ち25000・返し30000・オカ+20）: p1=40000(+60pt=+3000円), p2=30000(+10pt=+500円), p3=20000(-20pt=-1000円), p4=10000(-50pt=-2500円)
    store.addHalfGame('s-single', {
      id: 'g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    // チップ: p1=+2(+400円), p2=+2(+400円), p3=-2(-400円), p4=-2(-400円)
    // -> 場代を含まない収支(gameBalance): p1=+3400, p2=+900, p3=-1400, p4=-2900
    store.updateSessionChips('s-single', { p1: 2, p2: 2, p3: -2, p4: -2 });
    // 立替場代: p2が8000円立替、全員均等割り（各自2000円負担）
    // -> 単一精算差額(settlementNet = 収支 + 立替場代支払額 - 場代負担額):
    //    p1 = +3400 + 0 - 2000 = +1400
    //    p2 = +900 + 8000 - 2000 = +6900
    //    p3 = -1400 + 0 - 2000 = -3400
    //    p4 = -2900 + 0 - 2000 = -4900
    store.updateSessionFeePayment('s-single', 'p2', 8000);

    const res = store.settleSession('s-single');
    assert.equal(Object.isFrozen(res), true);
    assert.equal(res.sessionId(), 's-single');
    assert.equal(res.totalFee(), 8000);
    assert.equal(res.feeShareSum(), 8000);
    assert.equal(res.chipSum(), 0);
    assert.equal(res.gameBalanceSum(), 0);
    assert.equal(res.settlementSum(), 0);
    assert.equal(res.isTransferSuppressed(), false);
    assert.equal(res.warningMessage(), null);
    assert.equal('toArray' in SettlementResult.prototype, false);

    // メンバー別内訳の廃止項目不在および7項目全件突合（RULE-00200-005）
    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      const st = res.memberStat(pid);
      assert.equal(Object.isFrozen(st), true);
      assert.equal('netProfit' in st, false);
      assert.equal('netProfitAmount' in st, false);
      assert.equal('feeSettlement' in st, false);
      assert.equal('feeSettlementAmount' in st, false);
    }
    assert.deepEqual(
      ['p1', 'p2', 'p3', 'p4'].map((pid) => {
        const st = res.memberStat(pid);
        return {
          pid: st.playerId,
          games: st.gamesPlayed,
          avgRank: st.averageRankText,
          pt: st.totalPoints.value(),
          pointAmount: st.pointAmount,
          chipAmount: st.chipAmount,
          balance: st.gameBalance,
          balanceText: st.gameBalanceAmount.format({ signed: true, withUnit: true }),
          feeShare: st.feeShare,
          feePaid: st.feePaid,
          settlementNet: st.settlementNet,
          settlementNetText: st.settlementNetAmount.format({ signed: true, withUnit: true }),
        };
      }),
      [
        {
          pid: 'p1',
          games: 1,
          avgRank: '1.00',
          pt: 60,
          pointAmount: 3000,
          chipAmount: 400,
          balance: 3400,
          balanceText: '+3,400P',
          feeShare: 2000,
          feePaid: 0,
          settlementNet: 1400,
          settlementNetText: '+1,400P',
        },
        {
          pid: 'p2',
          games: 1,
          avgRank: '2.00',
          pt: 10,
          pointAmount: 500,
          chipAmount: 400,
          balance: 900,
          balanceText: '+900P',
          feeShare: 2000,
          feePaid: 8000,
          settlementNet: 6900,
          settlementNetText: '+6,900P',
        },
        {
          pid: 'p3',
          games: 1,
          avgRank: '3.00',
          pt: -20,
          pointAmount: -1000,
          chipAmount: -400,
          balance: -1400,
          balanceText: '-1,400P',
          feeShare: 2000,
          feePaid: 0,
          settlementNet: -3400,
          settlementNetText: '-3,400P',
        },
        {
          pid: 'p4',
          games: 1,
          avgRank: '4.00',
          pt: -50,
          pointAmount: -2500,
          chipAmount: -400,
          balance: -2900,
          balanceText: '-2,900P',
          feeShare: 2000,
          feePaid: 0,
          settlementNet: -4900,
          settlementNetText: '-4,900P',
        },
      ]
    );

    // 単一の最終精算送金リスト突合
    assert.equal(res.transferCount(), 3);
    assert.deepEqual(
      [...res].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount(), t.isSettled()]),
      [
        ['p4', 'p2', 4900, false],
        ['p3', 'p2', 2000, false],
        ['p3', 'p1', 1400, false],
      ]
    );

    // p3->p2 (2000円) と p3->p1 (1400円) を精算完了にし、永続化レコードと共有テキストを全行完全突合する
    assert.equal(store.toggleTransferSettled('s-single', 'p3', 'p2'), true);
    assert.equal(store.toggleTransferSettled('s-single', 'p3', 'p1'), true);
    assert.deepEqual(JSON.parse(store.exportJson()).settledTransfers, [
      { sessionId: 's-single', fromPlayerId: 'p3', toPlayerId: 'p2', amount: 2000 },
      { sessionId: 's-single', fromPlayerId: 'p3', toPlayerId: 'p1', amount: 1400 },
    ]);

    const settledRes = store.settleSession('s-single');
    assert.equal(settledRes.findTransfer('p3', 'p2').isSettled(), true);
    assert.equal(settledRes.findTransfer('p3', 'p1').isSettled(), true);
    assert.equal(settledRes.findTransfer('p4', 'p2').isSettled(), false);
    assert.equal(settledRes.findTransfer('p1', 'p2'), null);

    assert.equal(
      settledRes.formatShareText(store.players()),
      [
        '【雀卓 集計】2026-05-20',
        '■ ポイント移動リスト',
        '・恵一 → ふじ: 4,900P',
        '・亀井 → ふじ: 2,000P [済]',
        '・亀井 → 祥吾: 1,400P [済]',
        '■ メンバー集計',
        '・祥吾: 平均着順 1.00 / +60pt / 合計P +3,400P',
        '・ふじ: 平均着順 2.00 / +10pt / 合計P +900P',
        '・亀井: 平均着順 3.00 / -20pt / 合計P -1,400P',
        '・恵一: 平均着順 4.00 / -50pt / 合計P -2,900P',
      ].join('\n')
    );

    // p2 と p4 の間でのみチップを1枚移動（p2: +2->+3, p4: -2->-3）:
    // p1=+1400, p2=+7100, p3=-3400, p4=-5100 -> 送金リスト [p4->p2:5100, p3->p2:2000, p3->p1:1400]
    // p3->p2(2000) と p3->p1(1400) は同一ペア・同一金額のため完了状態が保持される！
    store.updateSessionChips('s-single', { p1: 2, p2: 3, p3: -2, p4: -3 });
    const afterPartialKeep = store.settleSession('s-single');
    assert.equal(afterPartialKeep.findTransfer('p4', 'p2').amount(), 5100);
    assert.equal(afterPartialKeep.findTransfer('p3', 'p2').isSettled(), true);
    assert.equal(afterPartialKeep.findTransfer('p3', 'p1').isSettled(), true);

    // 場代立替額を変更（8000 -> 12000）: 全員の場代負担が3000円に変わり p3->p2, p3->p1 の金額が変化するため完了状態が消去される
    store.updateSessionFeePayment('s-single', 'p2', 12000);
    const afterFeeChange = store.settleSession('s-single');
    for (const tr of afterFeeChange) {
      assert.equal(tr.isSettled(), false);
    }

    // SettlementResult および GameSession 移動完了検証の境界・異常系検証
    assert.throws(() => afterFeeChange.transferAt(-1), /移動明細インデックスが範囲外/);
    assert.throws(() => afterFeeChange.transferAt(99), /移動明細インデックスが範囲外/);
    assert.throws(() => afterFeeChange.transferAt(0.5), /移動明細インデックスが範囲外/);
    assert.throws(() => afterFeeChange.hasMatchingTransfer({}), /TransferItem インスタンス/);
    assert.throws(() => afterFeeChange.memberStat('p999'), /集計内訳が存在しない/);
    assert.throws(() => afterFeeChange.gameCalculation('g999'), /計算結果が存在しない/);
    assert.throws(() => afterFeeChange.formatShareText({}), /PlayerList インスタンス/);

    const validRule = store.rules().getById('rule-one-three');
    const baseSettleParams = {
      sessionId: 's-valid',
      sessionDate: '2026-05-20',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
      chipsByPlayerId: new Map(),
      feePaymentsByPlayerId: new Map(),
      feeSplitMode: 'equal',
      manualFeeSharesByPlayerId: new Map(),
      games: [],
      settledTransfers: [],
      rule: validRule,
    };
    assert.throws(() => new SettlementResult(null), /集計計算パラメータが必須/);
    assert.throws(() => new SettlementResult([]), /集計計算パラメータが必須/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, sessionId: '  ' }), /非空文字列/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, rule: {} }), /ScoringRule インスタンス/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, playerIds: [] }), /非空配列/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, playerIds: ['p1', ''] }), /参加メンバーIDが不正/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, playerIds: ['p1', 'p1'] }), /参加メンバーが重複/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, chipsByPlayerId: {} }), /Map インスタンス/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, feePaymentsByPlayerId: {} }), /Map インスタンス/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, manualFeeSharesByPlayerId: {} }), /Map インスタンス/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, games: 'bad' }), /配列である必要がある/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, settledTransfers: 123 }), /反復可能/);
    assert.throws(() => new SettlementResult({ ...baseSettleParams, settledTransfers: [{}] }), /TransferItem インスタンス/);

    const directSession = new GameSession({
      id: 's-direct',
      date: '2026-05-20',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 0,
      chipPrice: 200,
      chips: { p1: 2, p2: -2, p3: 0, p4: 0 },
      settledTransfers: [
        new TransferItem({ fromPlayerId: 'p2', toPlayerId: 'p1', amount: 400 }),
        { sessionId: 's-direct', category: 'score', fromPlayerId: 'p2', toPlayerId: 'p1', amount: 400 },
        { sessionId: 's-direct', category: 'fee', fromPlayerId: 'p3', toPlayerId: 'p1', amount: 200 },
      ],
    });
    assert.equal(directSession.settle(validRule).findTransfer('p2', 'p1').isSettled(), true);
    assert.deepEqual(directSession.toStoreRecords().settledTransferRecords, [
      { sessionId: 's-direct', fromPlayerId: 'p2', toPlayerId: 'p1', amount: 400 },
    ]);
    assert.throws(
      () => directSession.validateSettledTransferRecord({ sessionId: 'other-session', fromPlayerId: 'p2', toPlayerId: 'p1', amount: 400 }),
      /セッションIDが一致しない/
    );
    assert.throws(
      () => directSession.validateSettledTransferRecord(new TransferItem({ fromPlayerId: 'p5', toPlayerId: 'p1', amount: 100 }), store.players()),
      /セッション外のプレイヤー/
    );
    assert.throws(
      () => directSession.validateSettledTransferRecord(new TransferItem({ fromPlayerId: 'p999', toPlayerId: 'p1', amount: 100 }), store.players()),
      /プレイヤーが存在しない/
    );
    assert.throws(() => directSession.restoreSettledTransfers('bad'), /配列である必要がある/);
    assert.throws(() => directSession.restoreSettledTransfers([{}]), /TransferItem インスタンス/);
    assert.throws(
      () => directSession.restoreSettledTransfers([new TransferItem({ fromPlayerId: 'p5', toPlayerId: 'p1', amount: 100 })]),
      /セッション外のプレイヤー/
    );
    assert.throws(
      () =>
        directSession.restoreSettledTransfers([
          new TransferItem({ fromPlayerId: 'p2', toPlayerId: 'p1', amount: 400 }),
          new TransferItem({ fromPlayerId: 'p2', toPlayerId: 'p1', amount: 200 }),
        ]),
      /移動ペアが重複している/
    );
  });
});

describe('台帳管理・バックアップ保全ルール (RULE-00400-001〜007)', () => {
  it('RULE-00400-001: プレイヤー台帳の文字数・重複・識別色廃止・自分設定と連動解除・参照中削除拒否・名前検索絞り込みを検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayerSession(store);

    // 廃止された識別色メソッドが存在せず、レコードに colorIdx を含まないこと
    assert.equal('colorIdx' in Player.prototype, false);
    assert.equal('changeColor' in Player.prototype, false);
    assert.equal('changePlayerColor' in JanboStore.prototype, false);
    assert.equal('colorIdx' in store.players().getById('p1').toRecord(), false);

    // サンプル初期状態では「祥吾」(p1) が自分に指定されていること
    assert.equal(store.selfPlayerId(), 'p1');
    assert.equal(store.selfPlayer().name(), '祥吾');
    assert.equal(store.players().isSelf('p1'), true);
    assert.equal(store.players().isSelf('p2'), false);

    // 他プレイヤー指定時はその1人へ切り替わり、再トグルで未設定 null に解除される
    assert.equal(store.toggleSelfPlayer('p2'), 'p2');
    assert.equal(store.selfPlayerId(), 'p2');
    assert.equal(store.players().isSelf('p1'), false);
    assert.equal(store.players().isSelf('p2'), true);
    assert.equal(store.toggleSelfPlayer('p2'), null);
    assert.equal(store.selfPlayerId(), null);
    assert.equal(store.selfPlayer(), null);

    // 存在しないプレイヤーIDや不正型への自分指定は参照整合性エラーで拒否する
    assert.throws(() => store.setSelfPlayer('p999'), /自分プレイヤーに指定されたプレイヤーが存在しない/);
    assert.throws(() => store.toggleSelfPlayer('p999'), /自分プレイヤーに指定されたプレイヤーが存在しない/);
    assert.throws(() => store.setSelfPlayer('   '), /非空文字列または null/);
    assert.throws(() => store.setSelfPlayer(123), /非空文字列または null/);

    // 空文字・17文字・同名重複の拒否
    assert.throws(() => store.addPlayer({ id: 'px1', name: '   ' }), /1文字以上16文字以下/);
    assert.throws(() => store.addPlayer({ id: 'px2', name: 'あいうえおかきくけこさしすせそたち' }), /1文字以上16文字以下/);
    assert.throws(() => store.addPlayer({ id: 'px3', name: ' 祥吾 ' }), /同名/);

    // 16文字ちょうどは登録可能・改名可能・未参照の自分プレイヤー削除時は null へ連動解除される
    const added = store.addPlayer({ id: 'p6', name: ' 1234567890123456 ' });
    assert.equal(added.name(), '1234567890123456');
    store.renamePlayer('p6', '小林');
    assert.equal(store.players().getById('p6').name(), '小林');
    store.setSelfPlayer('p6');
    assert.equal(store.selfPlayerId(), 'p6');

    // 名前検索絞り込み（空欄全件・部分一致・大文字小文字無視・0件・不正型エラー）
    store.addPlayer({ id: 'p7', name: 'Kenji_A' });
    store.addPlayer({ id: 'p8', name: 'kenji_B' });
    assert.equal(store.players().filterByName('').count(), 8);
    assert.equal(store.players().filterByName('   ').count(), 8);
    assert.deepEqual(
      [...store.players().filterByName('KENJI')].map((p) => p.id()),
      ['p7', 'p8']
    );
    assert.deepEqual(
      [...store.players().filterByName('亀')].map((p) => p.name()),
      ['亀井']
    );
    assert.equal(store.players().filterByName('存在しない名前').count(), 0);
    assert.throws(() => store.players().filterByName(123), /文字列である必要がある/);

    store.removePlayer('p8');
    store.removePlayer('p7');
    // 未対局の自分プレイヤー p6 を削除すると selfPlayerId が null へ連動解除される
    store.removePlayer('p6');
    assert.equal(store.players().has('p6'), false);
    assert.equal(store.selfPlayerId(), null);

    // 対局参加履歴がある自分プレイヤーは削除拒否され、自分指定も維持される
    store.setSelfPlayer('p1');
    assert.throws(() => store.removePlayer('p1'), /対局参加履歴のあるプレイヤーは削除できない/);
    assert.equal(store.selfPlayerId(), 'p1');
  });

  it('RULE-00400-002〜004 & 013: プリセット8種（4人用5種・3人用3種）初期値・全ルール編集削除・先頭追加・復元順序維持・カスタム制約・参照中と各形式最後1件の削除拒否・持ち点変更拒否を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);

    // プリセット8種検証（初期定義順: 4人用5種 → 3人用3種）
    assert.equal(store.rules().count(), 8);
    assert.deepEqual(
      [...store.rules()].map((r) => r.id()),
      [
        'rule-one-three',
        'rule-one-two',
        'rule-gotto',
        'rule-mleague',
        'rule-yakitori-set',
        'rule-sanma-0-20',
        'rule-sanma-0-30',
        'rule-sanma-simple',
      ]
    );
    const r13 = store.rules().getById('rule-one-three');
    const r12 = store.rules().getById('rule-one-two');
    const r510 = store.rules().getById('rule-gotto');
    const rM = store.rules().getById('rule-mleague');
    const rY = store.rules().getById('rule-yakitori-set');

    assert.equal(r13.name(), '4麻10-30(トビあり・焼鳥なし)');
    assert.equal(r12.name(), '4麻10-20(トビあり・焼鳥なし)');
    assert.equal(r510.name(), '4麻5-10(トビあり・焼鳥なし)');
    assert.equal(rM.name(), 'Mリーグルール (0.1pt・トビなし)');
    assert.equal(rY.name(), '4麻10-30(トビあり・焼鳥あり)');
    assert.equal(r13.tieRule(), 'split');
    assert.equal(r12.umaAt(0).value(), 20);
    assert.equal(r510.umaAt(0).value(), 10);
    assert.equal(r510.tieRule(), 'seat');
    assert.equal(rM.roundingUnit(), 100);
    assert.equal(rM.tobiEnabled(), false);
    assert.equal(rM.tobiBonus().value(), 0);
    assert.equal(rY.yakitoriEnabled(), true);
    assert.equal(rY.yakitoriPenalty().value(), 10);
    assert.equal(rY.yakitoriMode(), 'top');

    // プリセットルールも直接編集できること
    const updatedPreset = store.updateRule('rule-one-three', {
      ...r13.toRecord(),
      name: 'ワンスリー改',
      uma: [30, 15, -15, -30],
    });
    assert.equal(updatedPreset.name(), 'ワンスリー改');
    assert.equal(updatedPreset.umaAt(1).value(), 15);
    assert.equal(store.rules().getById('rule-one-three').name(), 'ワンスリー改');

    // プリセット複製および新規ルール追加は台帳の先頭（1件目）へ配置されること
    const dup = store.duplicateRule('rule-one-three', 'rule-custom-1', 'カスタム1');
    assert.equal(dup.isPreset(), false);
    assert.equal(dup.name(), 'カスタム1');
    assert.equal(store.rules().first().id(), 'rule-custom-1');

    const addedTop = store.addRule({
      ...dup.toRecord(),
      id: 'rule-custom-top',
      name: '最上位カスタム',
    });
    assert.equal(addedTop.id(), 'rule-custom-top');
    assert.equal(store.rules().first().id(), 'rule-custom-top');
    assert.deepEqual(
      [...store.rules()].slice(0, 3).map((r) => r.id()),
      ['rule-custom-top', 'rule-custom-1', 'rule-one-three']
    );

    // バックアップJSONのエクスポート＆復元時は保存済みの並び順が維持されること（逆転しない）
    const exportedJson = store.exportJson();
    const restoredStore = new JanboStore();
    restoredStore.importJson(exportedJson, { confirmed: true });
    assert.deepEqual(
      [...restoredStore.rules()].map((r) => r.id()),
      [...store.rules()].map((r) => r.id())
    );
    assert.equal(restoredStore.rules().getById('rule-one-three').name(), 'ワンスリー改');

    // 不正パラメータの計算ルール拒否（持ち点1000単位外、返し点<持ち点、ウマ順序違反、ウマ合計非0、負トビ賞）
    assert.throws(
      () => store.addRule({ ...dup.toRecord(), id: 'bad1', startPoints: 25500 }),
      /1000点単位/
    );
    assert.throws(
      () => store.addRule({ ...dup.toRecord(), id: 'bad2', startPoints: 30000, returnPoints: 25000 }),
      /返し点は持ち点以上/
    );
    assert.throws(
      () => store.addRule({ ...dup.toRecord(), id: 'bad3', uma: [10, 30, -10, -30] }),
      /1位 >= 2位 >= 3位 >= 4位/
    );
    assert.throws(
      () => store.addRule({ ...dup.toRecord(), id: 'bad4', uma: [30, 10, -10, -20] }),
      /合計は0/
    );
    assert.throws(
      () => store.addRule({ ...dup.toRecord(), id: 'bad5', tobiBonus: -5 }),
      /0以上/
    );

    // 参照中セッションがある場合は削除拒否、半荘登録後は持ち点変更拒否（ウマ変更は許可＋完了状態同期）
    store.createSession({
      id: 's-custom',
      date: '2026-04-10',
      ruleId: 'rule-custom-1',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 0,
    });
    assert.equal(store.canRemoveRule('rule-custom-1'), false);
    assert.throws(() => store.removeRule('rule-custom-1'), /参照中の計算ルールは削除できない/);

    store.addHalfGame('s-custom', {
      id: 'gc-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    const tr0 = store.settleSession('s-custom').transferAt(0);
    store.toggleTransferSettled('s-custom', tr0.fromPlayerId(), tr0.toPlayerId());

    assert.throws(
      () => store.updateRule('rule-custom-1', { ...dup.toRecord(), startPoints: 30000, returnPoints: 30000 }),
      /持ち点は変更できない/
    );

    // 持ち点を維持したウマ変更は成功し、送金金額変化により完了状態がクリアされる
    store.updateRule('rule-custom-1', { ...dup.toRecord(), uma: [40, 10, -10, -40] });
    for (const tr of store.settleSession('s-custom')) {
      assert.equal(tr.isSettled(), false);
    }

    // 未参照のプリセットルールも削除でき、各対局形式の最後の1件は未参照でも削除拒否されること
    const minStore = new JanboStore();
    minStore.initializeEmpty({ confirmed: true });
    assert.equal(minStore.canRemoveRule('rule-one-two'), true);
    minStore.removeRule('rule-one-two');
    minStore.removeRule('rule-gotto');
    minStore.removeRule('rule-mleague');
    minStore.removeRule('rule-yakitori-set');
    assert.equal(minStore.rules().countByFormat(GameFormat.FOUR_PLAYER), 1);
    assert.equal(minStore.rules().countByFormat(GameFormat.THREE_PLAYER), 3);
    assert.equal(minStore.canRemoveRule('rule-one-three'), false);
    assert.throws(() => minStore.removeRule('rule-one-three'), /最後の1件は削除できない/);
    minStore.removeRule('rule-sanma-0-30');
    minStore.removeRule('rule-sanma-simple');
    assert.equal(minStore.rules().countByFormat(GameFormat.THREE_PLAYER), 1);
    assert.equal(minStore.canRemoveRule('rule-sanma-0-20'), false);
    assert.throws(() => minStore.removeRule('rule-sanma-0-20'), /最後の1件は削除できない/);
  });

  it('RULE-00400-005〜007: JSON出力・旧区分2段階一括検証復元・不正JSON遮断・0人への全データ初期化を検証する', () => {
    const storage = new MemoryStorage();
    const store = new JanboStore({ storage });
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayerSession(store, '2026-04-15');
    store.addPlayer({ id: 'p6', name: '不参加メンバー' });
    const sampleFirstTr = store.settleSession('sess-sample-1').transferAt(0);
    store.toggleTransferSettled('sess-sample-1', sampleFirstTr.fromPlayerId(), sampleFirstTr.toPlayerId());

    // ファイル名形式と7論理データストアおよび自分プレイヤー指定・精算区分なしレコードの出力
    const exportedBackup = store.exportBackup(new Date(2026, 3, 15));
    assert.equal(exportedBackup.fileName, 'janbo-auto-backup-2026-04-15.json');
    const jsonText = exportedBackup.content;
    const parsed = JSON.parse(jsonText);
    assert.equal(parsed.selfPlayerId, 'p1');
    assert.ok(Array.isArray(parsed.players));
    assert.ok(Array.isArray(parsed.rules));
    assert.ok(Array.isArray(parsed.sessions));
    assert.equal('title' in parsed.sessions[0], false);
    assert.ok(Array.isArray(parsed.sessionParticipants));
    assert.ok(Array.isArray(parsed.halfGames));
    assert.ok(Array.isArray(parsed.halfGameEntries));
    assert.deepEqual(parsed.settledTransfers, [
      {
        sessionId: 'sess-sample-1',
        fromPlayerId: sampleFirstTr.fromPlayerId(),
        toPlayerId: sampleFirstTr.toPlayerId(),
        amount: sampleFirstTr.amount(),
      },
    ]);

    // 確認未承認時は検証のみ行い既存データを上書きしない
    const targetStore = new JanboStore({ storage: new MemoryStorage() });
    targetStore.initializeEmpty({ confirmed: true });
    assert.equal(targetStore.players().count(), 0);
    assert.equal(targetStore.selfPlayerId(), null);
    assert.equal(targetStore.sessions().count(), 0);
    const dryRes = targetStore.importJson(jsonText, { confirmed: false });
    assert.deepEqual(dryRes, { validated: true, restored: false });
    assert.equal(targetStore.players().count(), 0);
    assert.equal(targetStore.sessions().count(), 0);

    // 第1段階検証: 不正JSON（素点合計不一致・ストア欠落・isPreset欠落・memo欠落）は既存データを変更せずエラー中止
    const badScorePayload = JSON.parse(jsonText);
    badScorePayload.halfGameEntries[0].rawScore += 1000;
    assert.throws(
      () => targetStore.importJson(JSON.stringify(badScorePayload), { confirmed: true }),
      /素点合計が持ち点×4と一致しない/
    );
    assert.equal(targetStore.sessions().count(), 0);

    const missingStorePayload = JSON.parse(jsonText);
    delete missingStorePayload.settledTransfers;
    assert.throws(
      () => targetStore.importJson(JSON.stringify(missingStorePayload), { confirmed: true }),
      /必須論理データストアが欠落/
    );

    const missingIsPresetPayload = JSON.parse(jsonText);
    delete missingIsPresetPayload.rules[0].isPreset;
    assert.throws(
      () => targetStore.importJson(JSON.stringify(missingIsPresetPayload), { confirmed: true }),
      /プリセット区分が欠落/
    );

    const missingMemoPayload = JSON.parse(jsonText);
    delete missingMemoPayload.sessions[0].memo;
    assert.throws(
      () => targetStore.importJson(JSON.stringify(missingMemoPayload), { confirmed: true }),
      /必須項目が欠落/
    );

    // 第1段階検証: 未定義の旧区分値、ならびに廃止区分 score/fee を含む各レコードの構造・参照先ID・正整数移動ポイント違反を遮断
    for (const badCategory of ['invalid', '', null, 123]) {
      const badCatPayload = JSON.parse(jsonText);
      badCatPayload.settledTransfers = [
        { sessionId: 'sess-sample-1', category: badCategory, fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
      ];
      assert.throws(
        () => targetStore.importJson(JSON.stringify(badCatPayload), { confirmed: true }),
        /未定義の旧区分値/
      );
    }

    for (const badRecord of [null, 'str', []]) {
      const badRecPayload = JSON.parse(jsonText);
      badRecPayload.settledTransfers = [badRecord];
      assert.throws(
        () => targetStore.importJson(JSON.stringify(badRecPayload), { confirmed: true }),
        /ポイント移動完了レコードが不正/
      );
    }

    for (const cat of ['total', 'score', 'fee']) {
      const badSessionPayload = JSON.parse(jsonText);
      badSessionPayload.settledTransfers = [
        { sessionId: 'non-existent-session', category: cat, fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
      ];
      assert.throws(
        () => targetStore.importJson(JSON.stringify(badSessionPayload), { confirmed: true }),
        /ポイント移動完了レコードが参照するセッションが存在しない/
      );

      const badCatalogPlayerPayload = JSON.parse(jsonText);
      badCatalogPlayerPayload.settledTransfers = [
        { sessionId: 'sess-sample-1', category: cat, fromPlayerId: 'p999', toPlayerId: 'p1', amount: 1000 },
      ];
      assert.throws(
        () => targetStore.importJson(JSON.stringify(badCatalogPlayerPayload), { confirmed: true }),
        /ポイント移動完了レコードが参照するプレイヤーが存在しない/
      );

      // 台帳には存在する（p6）が当該セッション参加者に含まれないプレイヤーも score / fee を含め第1段階で遮断する
      const outsiderPlayerPayload = JSON.parse(jsonText);
      outsiderPlayerPayload.settledTransfers = [
        { sessionId: 'sess-sample-1', category: cat, fromPlayerId: 'p6', toPlayerId: 'p1', amount: 1000 },
      ];
      assert.throws(
        () => targetStore.importJson(JSON.stringify(outsiderPlayerPayload), { confirmed: true }),
        /セッション外のプレイヤーが含まれている/
      );

      const samePlayerPayload = JSON.parse(jsonText);
      samePlayerPayload.settledTransfers = [
        { sessionId: 'sess-sample-1', category: cat, fromPlayerId: 'p1', toPlayerId: 'p1', amount: 1000 },
      ];
      assert.throws(
        () => targetStore.importJson(JSON.stringify(samePlayerPayload), { confirmed: true }),
        /同一プレイヤー間/
      );

      for (const badAmount of [0, -500, 12.5, '1000']) {
        const badAmtPayload = JSON.parse(jsonText);
        badAmtPayload.settledTransfers = [
          { sessionId: 'sess-sample-1', category: cat, fromPlayerId: 'p4', toPlayerId: 'p1', amount: badAmount },
        ];
        assert.throws(
          () => targetStore.importJson(JSON.stringify(badAmtPayload), { confirmed: true }),
          /移動ポイントは/
        );
      }
    }

    // 第1段階は第2段階より先に全レコードへ適用される（先頭に重複ペアがあっても後続レコードの未定義 category で停止する）
    const stageOrderPayload = JSON.parse(jsonText);
    stageOrderPayload.settledTransfers = [
      { sessionId: 'sess-sample-1', category: 'total', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
      { sessionId: 'sess-sample-1', category: 'total', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2000 },
      { sessionId: 'sess-sample-1', category: 'unknown-cat', fromPlayerId: 'p3', toPlayerId: 'p2', amount: 500 },
    ];
    assert.throws(
      () => targetStore.importJson(JSON.stringify(stageOrderPayload), { confirmed: true }),
      /未定義の旧区分値/
    );

    // 第2段階検証: 廃止区分除外後に同一セッション内の移動ペアが重複する全パターン（区分不在同士・total同士・totalと区分不在混在）を遮断
    for (const dupRecords of [
      [
        { sessionId: 'sess-sample-1', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
        { sessionId: 'sess-sample-1', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2000 },
      ],
      [
        { sessionId: 'sess-sample-1', category: 'total', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
        { sessionId: 'sess-sample-1', category: 'total', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
      ],
      [
        { sessionId: 'sess-sample-1', category: 'total', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
        { sessionId: 'sess-sample-1', category: 'fee', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2400 },
        { sessionId: 'sess-sample-1', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
      ],
    ]) {
      const dupSettledPayload = JSON.parse(jsonText);
      dupSettledPayload.settledTransfers = dupRecords;
      assert.throws(
        () => targetStore.importJson(JSON.stringify(dupSettledPayload), { confirmed: true }),
        /移動ペアが重複している/
      );
    }
    assert.equal(targetStore.sessions().count(), 0);

    // 存在しない自分プレイヤーIDおよび型不正の自分プレイヤーIDは既存データを変更せずエラー中止
    const missingSelfPayload = JSON.parse(jsonText);
    missingSelfPayload.selfPlayerId = 'p999';
    assert.throws(
      () => targetStore.importJson(JSON.stringify(missingSelfPayload), { confirmed: true }),
      /自分プレイヤーに指定されたプレイヤーが存在しない/
    );
    const badTypeSelfPayload = JSON.parse(jsonText);
    badTypeSelfPayload.selfPlayerId = 123;
    assert.throws(
      () => targetStore.importJson(JSON.stringify(badTypeSelfPayload), { confirmed: true }),
      /非空文字列または null/
    );
    assert.equal(targetStore.sessions().count(), 0);
    assert.equal(targetStore.selfPlayerId(), null);

    // 確認承認時のみ一括上書き復元（selfPlayerId も復元される）
    const restoredRes = targetStore.importJson(jsonText, { confirmed: true });
    assert.deepEqual(restoredRes, { validated: true, restored: true });
    assert.equal(targetStore.sessions().count(), 1);
    assert.equal(targetStore.players().count(), 6);
    assert.equal(targetStore.selfPlayerId(), 'p1');
    assert.equal(targetStore.currentSession().gameCount(), 3);
    assert.equal(targetStore.settleSession('sess-sample-1').transferAt(0).isSettled(), true);

    // 旧3区分JSON（sessions[].title・tieRuleOverride・colorIdx 残存、selfPlayerId 不在、同一ペアの total + score + fee 混在）の互換読込と正規化保存
    const legacyPayload = JSON.parse(jsonText);
    legacyPayload.sessions[0].title = '旧週末5人回しセット';
    legacyPayload.halfGames[0].tieRuleOverride = 'split';
    legacyPayload.players[0].colorIdx = 3;
    delete legacyPayload.selfPlayerId;
    const sampleTr0 = store.settleSession('sess-sample-1').transferAt(0);
    const sampleTr1 = store.settleSession('sess-sample-1').transferAt(1);
    legacyPayload.settledTransfers = [
      {
        sessionId: 'sess-sample-1',
        category: 'total',
        fromPlayerId: sampleTr0.fromPlayerId(),
        toPlayerId: sampleTr0.toPlayerId(),
        amount: sampleTr0.amount(),
      },
      {
        sessionId: 'sess-sample-1',
        category: 'fee',
        fromPlayerId: sampleTr0.fromPlayerId(),
        toPlayerId: sampleTr0.toPlayerId(),
        amount: 2400,
      },
      {
        sessionId: 'sess-sample-1',
        category: 'score',
        fromPlayerId: sampleTr1.fromPlayerId(),
        toPlayerId: sampleTr1.toPlayerId(),
        amount: sampleTr1.amount(),
      },
    ];
    const legacyStorage = new MemoryStorage();
    legacyStorage.setItem('janbo_auto_state_v1', JSON.stringify(legacyPayload));
    const legacyStore = new JanboStore({ storage: legacyStorage });
    const legacyLoadRes = legacyStore.load();
    assert.equal(legacyLoadRes.initialized, false);
    assert.equal(legacyStore.selfPlayerId(), null);
    assert.equal(legacyStore.currentSession().date(), '2026-04-15');
    assert.equal(legacyStore.settleSession('sess-sample-1').transferAt(0).isSettled(), true);
    assert.equal(legacyStore.settleSession('sess-sample-1').transferAt(1).isSettled(), false);
    const normalizedAfterSave = JSON.parse(legacyStorage.getItem('janbo_auto_state_v1'));
    assert.equal('title' in normalizedAfterSave.sessions[0], false);
    assert.equal('tieRuleOverride' in normalizedAfterSave.halfGames[0], false);
    assert.equal('colorIdx' in normalizedAfterSave.players[0], false);
    assert.equal(normalizedAfterSave.selfPlayerId, null);
    assert.deepEqual(normalizedAfterSave.settledTransfers, [
      {
        sessionId: 'sess-sample-1',
        fromPlayerId: sampleTr0.fromPlayerId(),
        toPlayerId: sampleTr0.toPlayerId(),
        amount: sampleTr0.amount(),
      },
    ]);

    // 旧保存データで廃止区分 score / fee のみ完了記録されていた場合は除外後に完了0件で互換読込されること
    const onlyDeprecatedCatPayload = JSON.parse(jsonText);
    onlyDeprecatedCatPayload.settledTransfers = [
      { sessionId: 'sess-sample-1', category: 'score', fromPlayerId: 'p4', toPlayerId: 'p2', amount: 1500 },
      { sessionId: 'sess-sample-1', category: 'fee', fromPlayerId: 'p3', toPlayerId: 'p1', amount: 2400 },
    ];
    targetStore.importJson(JSON.stringify(onlyDeprecatedCatPayload), { confirmed: true });
    assert.deepEqual(JSON.parse(targetStore.exportJson()).settledTransfers, []);

    // 旧単一形式（settledTransfers のレコードに category キー自体が存在しない形式）も正常に復元されること
    const noCatPayload = JSON.parse(jsonText);
    noCatPayload.settledTransfers = [
      {
        sessionId: 'sess-sample-1',
        fromPlayerId: sampleTr1.fromPlayerId(),
        toPlayerId: sampleTr1.toPlayerId(),
        amount: sampleTr1.amount(),
      },
    ];
    targetStore.importJson(JSON.stringify(noCatPayload), { confirmed: true });
    assert.equal(targetStore.settleSession('sess-sample-1').transferAt(0).isSettled(), false);
    assert.equal(targetStore.settleSession('sess-sample-1').transferAt(1).isSettled(), true);

    // キャンセル時は全データ初期化が実行されず既存データを保持する
    assert.equal(targetStore.initializeEmpty({ confirmed: false }), false);
    assert.equal(targetStore.players().count(), 6);
    assert.equal(targetStore.sessions().count(), 1);
    assert.equal(targetStore.selfPlayerId(), 'p1');
    assert.throws(() => targetStore.initializeEmpty(null), /初期化オプションはオブジェクトである必要がある/);
    assert.throws(() => targetStore.initializeEmpty([]), /初期化オプションはオブジェクトである必要がある/);

    // 承認時の全データ初期化（プリセット8種のみ＋プレイヤー台帳0人＋自分: null＋対局0件）
    targetStore.duplicateRule('rule-one-three', 'rule-extra-custom', '追加カスタム');
    assert.equal(targetStore.rules().count(), 9);
    assert.equal(targetStore.initializeEmpty({ confirmed: true }), true);
    assert.equal(targetStore.rules().count(), 8);
    assert.equal(targetStore.players().count(), 0);
    assert.deepEqual([...targetStore.players()], []);
    assert.equal(targetStore.selfPlayerId(), null);
    assert.equal(targetStore.selfPlayer(), null);
    assert.equal(targetStore.sessions().count(), 0);
    assert.equal(targetStore.currentSessionId(), null);
  });
});

describe('対局一覧・入力順固定・同点優先選択ルール (RULE-00500-001, RULE-00100-003/007/008)', () => {
  it('RULE-00500-001: 旧同日グループ化メソッドを廃止し、対局一覧を日付降順・同日新しい登録順の一覧クラスとして整列できることを検証する', () => {
    assert.equal('groupByDateDesc' in GameSessionList.prototype, false);
    const emptyList = new GameSessionList();
    assert.equal(emptyList.latestRuleIdOrNull(), null);
    const sortedEmpty = emptyList.sortByDateDesc();
    assert.equal(sortedEmpty instanceof GameSessionList, true);
    assert.equal(Array.isArray(sortedEmpty), false);
    assert.equal(sortedEmpty.count(), 0);

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);

    store.createSession({
      id: 's-old',
      date: '2026-04-01',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.createSession({
      id: 's-day2-first',
      date: '2026-04-10',
      ruleId: 'rule-one-two',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.createSession({
      id: 's-day2-second',
      date: '2026-04-10',
      ruleId: 'rule-gotto',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-gotto');
    store.createSession({
      id: 's-latest',
      date: '2026-04-20',
      ruleId: 'rule-mleague',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    assert.equal(store.sessions().latestRuleIdOrNull(), 'rule-mleague');

    const sorted = store.sessions().sortByDateDesc();
    assert.equal(sorted instanceof GameSessionList, true);
    assert.equal(Array.isArray(sorted), false);
    assert.deepEqual(
      [...sorted].map((s) => ({ id: s.id(), date: s.date() })),
      [
        { id: 's-latest', date: '2026-04-20' },
        { id: 's-day2-second', date: '2026-04-10' },
        { id: 's-day2-first', date: '2026-04-10' },
        { id: 's-old', date: '2026-04-01' },
      ]
    );
  });

  it('RULE-00100-003 & 008: 直前半荘で同点優先順を変更しても次半荘の初期参加4人がスコア帳列順で維持されることを検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    const session = store.createSession({
      id: 's-order',
      date: '2026-04-15',
      ruleId: 'rule-gotto',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
    });

    // p5 を seatOrder: 0 にした半荘を記録しても、次半荘の初期参加4人はセッション登録順（p2, p3, p4, p5）となる
    store.addHalfGame('s-order', {
      id: 'g-custom-seat',
      entries: [
        { playerId: 'p5', seatOrder: 0, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 2, rawScore: 25000 },
        { playerId: 'p2', seatOrder: 3, rawScore: 15000 },
      ],
    });
    assert.deepEqual(
      [...session.defaultNextParticipants(store.players())].map((p) => p.id()),
      ['p2', 'p3', 'p4', 'p5']
    );
  });

  it('RULE-00100-007 & 008: 席順優先ルールの同点グループ抽出（2人・2組・3人以上・箱下なし）と同点優先順更新を検証する', () => {
    const rules = new ScoringRuleList();
    rules.loadPresets();
    const splitRule = rules.getById('rule-one-three');
    const seatRule = rules.getById('rule-gotto');
    const hakoshitaOffSeatRule = new ScoringRule({
      id: 'rule-seat-nohako',
      name: '席順優先・箱下なし',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [20, 10, -10, -20],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'seat',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: false,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });

    const session = new GameSession({
      id: 's-tie-groups',
      date: '2026-04-15',
      ruleId: 'rule-gotto',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });

    // 同点折半ルールでは同点があっても同点グループは空配列を返す
    const splitGroups = session.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(30000) },
        { playerId: 'p2', rawScore: new RawScore(30000) },
        { playerId: 'p3', rawScore: new RawScore(25000) },
        { playerId: 'p4', rawScore: new RawScore(15000) },
      ],
      splitRule
    );
    assert.deepEqual(splitGroups, []);

    // 席順優先ルールでも同点なし時は空配列を返す
    const noTieGroups = session.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(40000) },
        { playerId: 'p2', rawScore: new RawScore(30000) },
        { playerId: 'p3', rawScore: new RawScore(20000) },
        { playerId: 'p4', rawScore: new RawScore(10000) },
      ],
      seatRule
    );
    assert.deepEqual(noTieGroups, []);

    // 2人同点 × 2組（35000点と15000点）: 片方の上下入替でも他方の順序が崩れない
    const twoPairs = session.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(35000) },
        { playerId: 'p2', rawScore: new RawScore(15000) },
        { playerId: 'p3', rawScore: new RawScore(35000) },
        { playerId: 'p4', rawScore: new RawScore(15000) },
      ],
      seatRule
    );
    assert.equal(twoPairs.length, 2);
    assert.equal(twoPairs[0].score.value(), 35000);
    assert.deepEqual(twoPairs[0].playerIds, ['p1', 'p3']);
    assert.equal(twoPairs[1].score.value(), 15000);
    assert.deepEqual(twoPairs[1].playerIds, ['p2', 'p4']);

    const afterPairSwap = session.applyTieGroupOrder(['p1', 'p2', 'p3', 'p4'], ['p2', 'p4'], ['p4', 'p2']);
    assert.deepEqual(afterPairSwap, ['p1', 'p4', 'p3', 'p2']);

    // 3人同点の順位調整（↑ / ↓ 相当の隣接入替）と半荘計算への反映
    const threeWay = session.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(30000) },
        { playerId: 'p2', rawScore: new RawScore(30000) },
        { playerId: 'p3', rawScore: new RawScore(30000) },
        { playerId: 'p4', rawScore: new RawScore(10000) },
      ],
      seatRule
    );
    assert.equal(threeWay.length, 1);
    assert.deepEqual(threeWay[0].playerIds, ['p1', 'p2', 'p3']);
    const movedThree = session.applyTieGroupOrder(['p1', 'p2', 'p3', 'p4'], ['p1', 'p2', 'p3'], ['p3', 'p1', 'p2']);
    assert.deepEqual(movedThree, ['p3', 'p1', 'p2', 'p4']);

    const calc3 = new HalfGame({
      id: 'g-3tie',
      gameNumber: 1,
      entries: [
        { playerId: movedThree[0], seatOrder: 0, rawScore: 30000 },
        { playerId: movedThree[1], seatOrder: 1, rawScore: 30000 },
        { playerId: movedThree[2], seatOrder: 2, rawScore: 30000 },
        { playerId: movedThree[3], seatOrder: 3, rawScore: 10000 },
      ],
    }).calculate(seatRule);
    assert.equal(calc3.entryResultFor('p3').rank, 1);
    assert.equal(calc3.entryResultFor('p1').rank, 2);
    assert.equal(calc3.entryResultFor('p2').rank, 3);
    assert.equal(calc3.entryResultFor('p4').rank, 4);

    // 箱下なし（0点止め）で複数トビが0点同点になるケース
    const bustedZeroTie = session.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(65000) },
        { playerId: 'p2', rawScore: new RawScore(40000) },
        { playerId: 'p3', rawScore: new RawScore(-2000), bustedBy: 'p1' },
        { playerId: 'p4', rawScore: new RawScore(-3000), bustedBy: 'p1' },
      ],
      hakoshitaOffSeatRule
    );
    assert.equal(bustedZeroTie.length, 1);
    assert.equal(bustedZeroTie[0].score.value(), 0);
    assert.deepEqual(bustedZeroTie[0].playerIds, ['p3', 'p4']);

    // 箱下なし＋飛ばし相手未指定でトップ2人が素点同点のケース（超過分吸収者を同点優先で選択可能）
    const unassignedTopTie = session.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(35000) },
        { playerId: 'p2', rawScore: new RawScore(35000) },
        { playerId: 'p3', rawScore: new RawScore(32000) },
        { playerId: 'p4', rawScore: new RawScore(-2000), bustedBy: null },
      ],
      hakoshitaOffSeatRule
    );
    assert.equal(unassignedTopTie.length, 1);
    assert.equal(unassignedTopTie[0].score.value(), 35000);
    assert.deepEqual(unassignedTopTie[0].playerIds, ['p1', 'p2']);

    // 箱下なし＋飛ばし相手未指定でトップ3人が素点同点のケース（同一35000点の部分集合[p2, p3]が重複返却されない）
    const unassignedTop3Tie = session.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(35000) },
        { playerId: 'p2', rawScore: new RawScore(35000) },
        { playerId: 'p3', rawScore: new RawScore(35000) },
        { playerId: 'p4', rawScore: new RawScore(-5000), bustedBy: null },
      ],
      hakoshitaOffSeatRule
    );
    assert.equal(unassignedTop3Tie.length, 1);
    assert.equal(unassignedTop3Tie[0].score.value(), 35000);
    assert.deepEqual(unassignedTop3Tie[0].playerIds, ['p1', 'p2', 'p3']);

    // 異常系: 非参加者・重複・不一致グループ順の拒否
    assert.throws(() => session.detectTieGroups([], seatRule), /4人分/);
    assert.throws(
      () => session.applyTieGroupOrder(['p1', 'p2', 'p3', 'p4'], ['p1', 'p2'], ['p1', 'p3']),
      /メンバー構成と一致/
    );
    assert.throws(
      () => session.applyTieGroupOrder(['p1', 'p2', 'p3'], ['p1', 'p2'], ['p2', 'p1']),
      /4人分/
    );
  });
});

describe('実効着順・平均着順・着順獲得回数・参加対局別自分成績ルール (RULE-CMN-002/003, RULE-00100-008, RULE-00200-007, RULE-00500-002)', () => {
  it('RULE-CMN-002 & 003: AverageRank・EffectiveRank の0.01単位/0.5単位精度・小数第2位固定表記・中央値超過赤文字トーン・範囲整合検証を検証する', () => {
    const minRank = new AverageRank(1);
    const midRank = new AverageRank(2.5);
    const overMidRank = new AverageRank(2.51);
    const centRank = new AverageRank(203, { unit: 'hundredths' });
    const maxRank = new AverageRank(4);

    assert.equal(minRank.value(), 1);
    assert.equal(minRank.hundredths(), 100);
    assert.equal(minRank.format(), '1.00');
    assert.equal(midRank.format(), '2.50');
    assert.equal(overMidRank.format(), '2.51');
    assert.equal(centRank.format(), '2.03');
    assert.equal(maxRank.format(), '4.00');
    // 4人麻雀は 2.50 以下が標準文字色 (positive)、2.51 以上 (> 2.50) が赤文字 (negative)
    assert.equal(minRank.displayTone(), 'positive');
    assert.equal(midRank.displayTone(), 'positive');
    assert.equal(midRank.displayTone('unsigned'), 'positive');
    assert.equal(overMidRank.displayTone(), 'negative');
    assert.equal(overMidRank.displayTone('unsigned'), 'negative');
    assert.equal(maxRank.displayTone('unsigned'), 'negative');
    assert.ok(minRank.compareTo(midRank) < 0);
    assert.ok(maxRank.compareTo(midRank) > 0);
    assert.equal(midRank.equals(new AverageRank(250, { unit: 'hundredths' })), true);

    // 非損益項目のため符号付き区分および未知区分値を拒否し、1.00〜4.00外および0.01単位外を拒否する
    assert.throws(() => midRank.displayTone('signed'), /非損益項目/);
    assert.throws(() => midRank.displayTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => new AverageRank(0.99), /1\.00〜4\.00/);
    assert.throws(() => new AverageRank(4.01), /1\.00〜4\.00/);
    assert.throws(() => new AverageRank(99, { unit: 'hundredths' }), /1\.00〜4\.00/);
    assert.throws(() => new AverageRank(401, { unit: 'hundredths' }), /1\.00〜4\.00/);
    assert.throws(() => new AverageRank(2.345), /0\.01単位/);
    assert.throws(() => new AverageRank(NaN), /不正/);
    assert.throws(() => new AverageRank(2.0, { unit: 'invalid' }), /未定義の平均着順単位/);
    assert.throws(() => midRank.compareTo(2.5), /AverageRank インスタンス/);

    // EffectiveRank: 順位枠生成・0.5単位加算・半荘4人合計10検証・浮動小数点誤差のない小数第3位四捨五入
    const rSolo1 = new EffectiveRank({ startRank: 1, endRank: 1 });
    const rTie12 = new EffectiveRank({ startRank: 1, endRank: 2 });
    const rTie13 = new EffectiveRank({ startRank: 1, endRank: 3 });
    const rTie14 = new EffectiveRank({ startRank: 1, endRank: 4 });
    assert.equal(rSolo1.value(), 1);
    assert.equal(rTie12.value(), 1.5);
    assert.equal(rTie13.value(), 2);
    assert.equal(rTie14.value(), 2.5);

    const validGameTotal = rTie12
      .add(rTie12)
      .add(new EffectiveRank({ startRank: 3, endRank: 3 }))
      .add(new EffectiveRank({ startRank: 4, endRank: 4 }));
    assert.equal(validGameTotal.value(), 10);
    assert.doesNotThrow(() => validGameTotal.validateHalfGameTotal());
    assert.throws(() => new EffectiveRank(9.5).validateHalfGameTotal(), /実効着順合計が10と一致しない/);
    assert.throws(() => new EffectiveRank(10.5).validateHalfGameTotal(), /実効着順合計が10と一致しない/);

    // 小数第3位四捨五入の境界検算（IEEE754で 1.005 * 100 = 100.49999999999999 となる 100.5 / 100 も厳密に 1.01 になる）
    assert.equal(new EffectiveRank(100.5).toAverageRank(100).format(), '1.01');
    assert.equal(new EffectiveRank(7.5).toAverageRank(4).format(), '1.88');
    assert.equal(new EffectiveRank(5.5).toAverageRank(3).format(), '1.83');
    assert.equal(new EffectiveRank(8.0).toAverageRank(3).format(), '2.67');

    // EffectiveRank の異常系
    assert.throws(() => new EffectiveRank({ startRank: 0, endRank: 1 }), /順位枠が不正/);
    assert.throws(() => new EffectiveRank({ startRank: 1, endRank: 5 }), /順位枠が不正/);
    assert.throws(() => new EffectiveRank({ startRank: 3, endRank: 2 }), /順位枠が不正/);
    assert.throws(() => new EffectiveRank(-0.5), /0以上の0\.5単位/);
    assert.throws(() => new EffectiveRank(1.25), /0以上の0\.5単位/);
    assert.throws(() => new EffectiveRank(2).toAverageRank(0), /1以上の整数/);
    assert.throws(() => new EffectiveRank(0.5).toAverageRank(1), /1\.00〜4\.00/);
    assert.throws(() => new EffectiveRank(4.5).toAverageRank(1), /1\.00〜4\.00/);
  });

  it('RULE-00100-008: 席順優先および同点折半の全同点パターンで半荘の実効着順と4人合計10が正しく算出されることを検証する', () => {
    const rules = new ScoringRuleList();
    rules.loadPresets();
    const splitRule = rules.getById('rule-one-three');
    const seatRule = rules.getById('rule-gotto');

    // 1. 席順優先（2組同点があっても同点優先順どおり 1, 2, 3, 4）
    const seatTieGame = new HalfGame({
      id: 'g-eff-seat',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 15000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 15000 },
      ],
    });
    const seatCalc = seatTieGame.calculate(seatRule);
    assert.equal(seatCalc.entryResultFor('p1').effectiveRank.value(), 1);
    assert.equal(seatCalc.entryResultFor('p2').effectiveRank.value(), 2);
    assert.equal(seatCalc.entryResultFor('p3').effectiveRank.value(), 3);
    assert.equal(seatCalc.entryResultFor('p4').effectiveRank.value(), 4);
    assert.equal(seatCalc.effectiveRankSum.value(), 10);

    // 2. 同点折半: 1〜2位同点 & 3〜4位同点 -> 1.5, 1.5, 3.5, 3.5
    const splitTwoPairsCalc = seatTieGame.calculate(splitRule);
    assert.equal(splitTwoPairsCalc.entryResultFor('p1').rank, 1);
    assert.equal(splitTwoPairsCalc.entryResultFor('p2').rank, 1);
    assert.equal(splitTwoPairsCalc.entryResultFor('p1').effectiveRank.value(), 1.5);
    assert.equal(splitTwoPairsCalc.entryResultFor('p2').effectiveRank.value(), 1.5);
    assert.equal(splitTwoPairsCalc.entryResultFor('p3').rank, 3);
    assert.equal(splitTwoPairsCalc.entryResultFor('p4').rank, 3);
    assert.equal(splitTwoPairsCalc.entryResultFor('p3').effectiveRank.value(), 3.5);
    assert.equal(splitTwoPairsCalc.entryResultFor('p4').effectiveRank.value(), 3.5);
    assert.equal(splitTwoPairsCalc.effectiveRankSum.value(), 10);

    // 3. 同点折半: 2〜3位同点 -> 1, 2.5, 2.5, 4
    const splitMidTieCalc = new HalfGame({
      id: 'g-eff-mid',
      gameNumber: 2,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    }).calculate(splitRule);
    assert.equal(splitMidTieCalc.entryResultFor('p1').effectiveRank.value(), 1);
    assert.equal(splitMidTieCalc.entryResultFor('p2').effectiveRank.value(), 2.5);
    assert.equal(splitMidTieCalc.entryResultFor('p3').effectiveRank.value(), 2.5);
    assert.equal(splitMidTieCalc.entryResultFor('p4').effectiveRank.value(), 4);
    assert.equal(splitMidTieCalc.effectiveRankSum.value(), 10);

    // 4. 同点折半: 1〜3位の3人同点 -> 2, 2, 2, 4 および 2〜4位の3人同点 -> 1, 3, 3, 3
    const splitTop3Calc = new HalfGame({
      id: 'g-eff-top3',
      gameNumber: 3,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 30000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    }).calculate(splitRule);
    assert.equal(splitTop3Calc.entryResultFor('p1').effectiveRank.value(), 2);
    assert.equal(splitTop3Calc.entryResultFor('p2').effectiveRank.value(), 2);
    assert.equal(splitTop3Calc.entryResultFor('p3').effectiveRank.value(), 2);
    assert.equal(splitTop3Calc.entryResultFor('p4').effectiveRank.value(), 4);
    assert.equal(splitTop3Calc.effectiveRankSum.value(), 10);

    const splitBottom3Calc = new HalfGame({
      id: 'g-eff-bot3',
      gameNumber: 4,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 20000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 20000 },
      ],
    }).calculate(splitRule);
    assert.equal(splitBottom3Calc.entryResultFor('p1').effectiveRank.value(), 1);
    assert.equal(splitBottom3Calc.entryResultFor('p2').effectiveRank.value(), 3);
    assert.equal(splitBottom3Calc.entryResultFor('p3').effectiveRank.value(), 3);
    assert.equal(splitBottom3Calc.entryResultFor('p4').effectiveRank.value(), 3);
    assert.equal(splitBottom3Calc.effectiveRankSum.value(), 10);

    // 5. 同点折半: 4人全員同点 -> 全員 2.5
    const splitAll4Calc = new HalfGame({
      id: 'g-eff-all4',
      gameNumber: 5,
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 25000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 25000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 25000 },
      ],
    }).calculate(splitRule);
    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      assert.equal(splitAll4Calc.entryResultFor(pid).effectiveRank.value(), 2.5);
    }
    assert.equal(splitAll4Calc.effectiveRankSum.value(), 10);
  });

  it('RULE-00200-007: 対局精算結果のメンバー別平均着順（1戦以上0.01単位・0戦抜け番「—」・精算テキスト出力・範囲外停止）を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    store.addPlayer({ id: 'p6', name: '伊藤' });

    // 6人参加（p6は全半荘抜け番0戦）かつ同点折半ルールで3半荘記録する
    store.createSession({
      id: 's-avg-settle',
      date: '2026-04-15',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
      rate: 50,
      chipPrice: 200,
    });

    // 第1戦: p1, p2 が35000点同点トップ(1.5位), p3=20000(3位), p4=10000(4位)
    store.addHalfGame('s-avg-settle', {
      id: 'g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    // 第2戦: p1=40000(1位), p3=30000(2位), p5=20000(3位), p2=10000(4位)
    store.addHalfGame('s-avg-settle', {
      id: 'g2',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p5', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p2', seatOrder: 3, rawScore: 10000 },
      ],
    });
    // 第3戦: p1=25000(3位), p2=40000(1位), p3=26000(2位), p4=9000(4位)
    store.addHalfGame('s-avg-settle', {
      id: 'g3',
      entries: [
        { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 26000 },
        { playerId: 'p1', seatOrder: 2, rawScore: 25000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 9000 },
      ],
    });

    // 期待値検算:
    // p1: 3戦 (1.5 + 1 + 3 = 5.5) -> 5.5 / 3 = 1.833... -> "1.83"
    // p2: 3戦 (1.5 + 4 + 1 = 6.5) -> 6.5 / 3 = 2.166... -> "2.17"
    // p3: 3戦 (3 + 2 + 2 = 7.0) -> 7.0 / 3 = 2.333... -> "2.33"
    // p4: 2戦 (4 + 4 = 8.0) -> 8.0 / 2 = 4.0 -> "4.00"
    // p5: 1戦 (3 = 3.0) -> 3.0 / 1 = 3.0 -> "3.00"
    // p6: 0戦 -> averageRank: null, averageRankText: "—"
    const settled = store.settleSession('s-avg-settle');
    assert.equal(settled.memberStat('p1').gamesPlayed, 3);
    assert.equal(settled.memberStat('p1').averageRank.format(), '1.83');
    assert.equal(settled.memberStat('p1').averageRankText, '1.83');
    assert.equal(settled.memberStat('p1').averageRank.displayTone(), 'positive');

    assert.equal(settled.memberStat('p2').averageRankText, '2.17');
    assert.equal(settled.memberStat('p3').averageRankText, '2.33');
    assert.equal(settled.memberStat('p4').averageRankText, '4.00');
    assert.equal(settled.memberStat('p5').averageRankText, '3.00');

    assert.equal(settled.memberStat('p6').gamesPlayed, 0);
    assert.equal(settled.memberStat('p6').averageRank, null);
    assert.equal(settled.memberStat('p6').averageRankText, '—');

    // 集計コピー用テキストの先頭見出しが対局日に統一され、小数第2位固定・符号なし、および0戦の「—」が出力されること
    const shareText = settled.formatShareText(store.players());
    assert.equal(shareText.split('\n')[0], '【雀卓 集計】2026-04-15');
    assert.ok(shareText.includes('・祥吾: 平均着順 1.83 / '));
    assert.ok(shareText.includes('・ふじ: 平均着順 2.17 / '));
    assert.ok(shareText.includes('・亀井: 平均着順 2.33 / '));
    assert.ok(shareText.includes('・恵一: 平均着順 4.00 / '));
    assert.ok(shareText.includes('・黒瀬: 平均着順 3.00 / '));
    assert.ok(shareText.includes('・伊藤: 平均着順 — / 0pt / 合計P 0P'));

    // 各メンバーの着順獲得回数（4順位合計＝参加半荘数）も整合していること
    assert.equal(settled.memberStat('p1').rankCounts.equals(new RankCounts({ first: 2, second: 0, third: 1, fourth: 0, gamesPlayed: 3 })), true);
    assert.equal(settled.memberStat('p2').rankCounts.equals(new RankCounts({ first: 2, second: 0, third: 0, fourth: 1, gamesPlayed: 3 })), true);
    assert.equal(settled.memberStat('p3').rankCounts.equals(new RankCounts({ first: 0, second: 2, third: 1, fourth: 0, gamesPlayed: 3 })), true);
    assert.equal(settled.memberStat('p4').rankCounts.equals(new RankCounts({ first: 0, second: 0, third: 0, fourth: 2, gamesPlayed: 2 })), true);
    assert.equal(settled.memberStat('p5').rankCounts.equals(new RankCounts({ first: 0, second: 0, third: 1, fourth: 0, gamesPlayed: 1 })), true);
    assert.equal(settled.memberStat('p6').rankCounts.equals(new RankCounts({ gamesPlayed: 0 })), true);

    // 範囲外異常系: 1.00未満または4.00超過となる不正な実効着順が渡された場合は計算整合性エラーで停止する
    const rule = store.rules().getById('rule-one-three');
    const brokenLowGame = {
      id() {
        return 'g-broken-low';
      },
      gameFormat() {
        return GameFormat.FOUR_PLAYER;
      },
      calculate() {
        const entries = [
          { playerId: 'p1', rank: 1, effectiveRank: new EffectiveRank(0.5), totalPoint: new PointValue(0) },
        ];
        return {
          [Symbol.iterator]() {
            return entries[Symbol.iterator]();
          },
        };
      },
    };
    assert.throws(
      () =>
        new SettlementResult({
          sessionId: 's-bad',
          sessionDate: '2026-04-15',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: new PointAmount(50),
          chipPrice: new PointAmount(0),
          chipsByPlayerId: new Map(),
          feePaymentsByPlayerId: new Map(),
          feeSplitMode: 'equal',
          manualFeeSharesByPlayerId: new Map(),
          games: [brokenLowGame],
          settledTransfers: [],
          rule,
        }),
      /1\.00〜4\.00/
    );
  });

  it('RULE-CMN-003 & RULE-00500-002: RankCounts 小粒クラスの不変性・4順位合計一致検証・符号なし書式・非損益文字色トーン・異常系を検証する', () => {
    const emptyCounts = new RankCounts();
    assert.equal(Object.isFrozen(emptyCounts), true);
    assert.equal(emptyCounts.totalGames(), 0);
    assert.equal(emptyCounts.first(), 0);
    assert.equal(emptyCounts.second(), 0);
    assert.equal(emptyCounts.third(), 0);
    assert.equal(emptyCounts.fourth(), 0);
    for (const rank of [1, 2, 3, 4]) {
      assert.equal(emptyCounts.countOf(rank), 0);
      assert.equal(emptyCounts.formatOf(rank), '0');
      assert.equal(emptyCounts.formatOf(rank, { withUnit: true }), '0回');
      assert.equal(emptyCounts.displayToneOf(rank), 'zero');
      assert.equal(emptyCounts.displayToneOf(rank, 'unsigned'), 'zero');
    }

    const counts = emptyCounts.addRank(1).addRank(1).addRank(3).addRank(4);
    assert.equal(Object.isFrozen(counts), true);
    assert.equal(emptyCounts.totalGames(), 0);
    assert.equal(counts.totalGames(), 4);
    assert.doesNotThrow(() => counts.validateTotalGames(4));
    assert.equal(counts.countOf(1), 2);
    assert.equal(counts.countOf(2), 0);
    assert.equal(counts.countOf(3), 1);
    assert.equal(counts.countOf(4), 1);
    assert.equal(counts.formatOf(1), '2');
    assert.equal(counts.formatOf(1, { withUnit: true }), '2回');
    assert.equal(counts.formatOf(1, { withUnit: false }), '2');
    assert.equal(counts.formatOf(2), '0');
    assert.equal(RankCounts.prototype.formatOf.length, 1);
    assert.throws(() => counts.formatOf(1, null), /オブジェクトである必要がある/);
    assert.throws(() => counts.formatOf(1, []), /オブジェクトである必要がある/);
    assert.throws(() => counts.formatOf(1, { withUnit: 'yes' }), /真偽値である必要がある/);
    assert.equal(counts.displayToneOf(1, 'unsigned'), 'positive');
    assert.equal(counts.displayToneOf(2, 'unsigned'), 'zero');
    assert.equal(counts.displayToneOf(3, 'unsigned'), 'positive');
    assert.equal(counts.displayToneOf(4, 'unsigned'), 'positive');
    assert.equal(
      counts.equals(new RankCounts({ first: 2, second: 0, third: 1, fourth: 1, gamesPlayed: 4 })),
      true
    );
    assert.equal(counts.equals(emptyCounts), false);

    // 生配列・生辞書の露出メソッドが存在しないこと
    assert.equal('toArray' in RankCounts.prototype, false);
    assert.equal('toObject' in RankCounts.prototype, false);
    assert.equal('values' in RankCounts.prototype, false);

    // 異常系: 4順位合計と参加半荘数の不一致・範囲外順位・負数・小数・signed区分・未知区分
    assert.throws(
      () => new RankCounts({ first: 1, second: 1, third: 0, fourth: 0, gamesPlayed: 3 }),
      /獲得回数合計が参加半荘数と一致しない/
    );
    assert.throws(() => counts.validateTotalGames(3), /獲得回数合計が参加半荘数と一致しない/);
    assert.throws(() => counts.validateTotalGames(-1), /0以上の整数/);
    assert.throws(() => new RankCounts(null), /オブジェクトである必要がある/);
    assert.throws(() => new RankCounts([1, 0, 0, 0]), /オブジェクトである必要がある/);
    assert.throws(() => new RankCounts({ first: -1 }), /0以上の整数/);
    assert.throws(() => new RankCounts({ second: 1.5 }), /0以上の整数/);
    assert.throws(() => counts.countOf(0), /1〜4の整数/);
    assert.throws(() => counts.countOf(5), /1〜4の整数/);
    assert.throws(() => counts.addRank(5), /1〜4の整数/);
    assert.throws(() => counts.displayToneOf(1, 'signed'), /非損益項目/);
    assert.throws(() => counts.displayToneOf(1, 'unknown'), /未定義の表示区分値/);
  });

  it('RULE-00500-002 & 003: 初回自分登録モーダル処理と参加対局別「自分」成績算出（場代を含まない収支・1戦以上・0戦抜け番）を検証する', () => {
    const storage = new MemoryStorage();
    const store = new JanboStore({ storage });
    store.load();

    // 旧メソッドがすべて撤去されていること
    assert.equal('playerAverageRanks' in JanboStore.prototype, false);
    assert.equal('loadSampleDefaults' in PlayerList.prototype, false);
    assert.equal('loadEmptyDefaults' in PlayerList.prototype, false);
    assert.equal('loadDefaultMembers' in PlayerList.prototype, false);

    // RULE-00500-003: 0人時の初回自分登録での名称制約検証（失敗時は0人・selfPlayerId null を維持）
    assert.throws(() => store.registerInitialSelfPlayer({ id: 'p1', name: '   ' }), /1文字以上16文字以下/);
    assert.throws(
      () => store.registerInitialSelfPlayer({ id: 'p1', name: '12345678901234567' }),
      /1文字以上16文字以下/
    );
    assert.throws(() => store.registerInitialSelfPlayer({ id: '', name: '祥吾' }), /プレイヤーIDは非空文字列/);
    assert.equal(store.players().count(), 0);
    assert.equal(store.selfPlayerId(), null);

    // 0人時の正常な初回自分登録（登録と同時に「自分」へ設定・即時保存）
    const selfRegistered = store.registerInitialSelfPlayer({ id: 'p1', name: '  祥吾  ' });
    assert.equal(selfRegistered.id(), 'p1');
    assert.equal(selfRegistered.name(), '祥吾');
    assert.equal(store.players().count(), 1);
    assert.equal(store.selfPlayerId(), 'p1');
    assert.equal(JSON.parse(storage.getItem('janbo_auto_state_v1')).selfPlayerId, 'p1');

    // 既に1人以上登録済みの状態（自分設定中および自分解除後の双方）では初回自分登録をエラーで拒否する
    assert.throws(
      () => store.registerInitialSelfPlayer({ id: 'p2', name: 'ふじ' }),
      /初回自分登録はプレイヤー台帳が0人のときのみ実行できる/
    );
    store.setSelfPlayer(null);
    assert.throws(
      () => store.registerInitialSelfPlayer({ id: 'p2', name: 'ふじ' }),
      /初回自分登録はプレイヤー台帳が0人のときのみ実行できる/
    );
    assert.equal(store.players().count(), 1);

    store.addPlayer({ id: 'p2', name: 'ふじ' });
    store.addPlayer({ id: 'p3', name: '亀井' });
    store.addPlayer({ id: 'p4', name: '恵一' });
    store.addPlayer({ id: 'p5', name: '黒瀬' });

    // セッション1: p1 参加（同点折半・5人回し・場代按分・チップあり）
    store.createSession({
      id: 's-joined',
      date: '2026-04-11',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
    });
    store.addHalfGame('s-joined', {
      id: 'gj-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    store.addHalfGame('s-joined', {
      id: 'gj-2',
      entries: [
        { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p1', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    store.updateSessionChips('s-joined', { p1: 2, p2: -2, p3: 0, p4: 0, p5: 0 });
    store.updateSessionFeePayment('s-joined', 'p2', 4000);

    // セッション2: p1 不参加（p2, p3, p4, p5）
    store.createSession({
      id: 's-not-joined',
      date: '2026-04-12',
      ruleId: 'rule-gotto',
      playerIds: ['p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
    });
    store.addHalfGame('s-not-joined', {
      id: 'gn-1',
      entries: [
        { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p5', seatOrder: 3, rawScore: 10000 },
      ],
    });

    // セッション3: p1 参加メンバーだが半荘0戦（全員均等割りの場代2000円負担のみ発生）
    store.createSession({
      id: 's-zero-games',
      date: '2026-04-13',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.updateSessionFeePayment('s-zero-games', 'p2', 8000);

    // 「自分」未設定 (null) のときは全セッションで null を返す
    assert.equal(store.selfPlayerId(), null);
    assert.equal(store.selfSessionStat('s-joined'), null);
    assert.equal(store.selfSessionStat('s-not-joined'), null);
    assert.equal(store.selfSessionStat('s-zero-games'), null);

    // p1 を「自分」に設定
    store.setSelfPlayer('p1');

    // p1 参加セッション:
    // 通算: 2戦, 実効着順合計=4.5 -> 平均着順 2.25, 1着1回・2着0回・3着1回・4着0回
    // 収支（場代を含まない）: pt=+15pt*50=+750円, chip=+2*200=+400円 -> 収支=+1,150円（場代按分1,000円を差し引かない）
    const joinedStat = store.selfSessionStat('s-joined');
    assert.ok(joinedStat);
    assert.equal('netProfit' in joinedStat, false);
    assert.equal('netProfitAmount' in joinedStat, false);
    assert.equal(joinedStat.gamesPlayed, 2);
    assert.equal(joinedStat.averageRankText, '2.25');
    assert.equal(joinedStat.averageRank.displayTone('unsigned'), 'positive');
    assert.equal(joinedStat.gameBalanceAmount.value(), 1150);
    assert.equal(joinedStat.gameBalanceAmount.format({ signed: true, withUnit: true }), '+1,150P');
    assert.equal(
      joinedStat.rankCounts.equals(new RankCounts({ first: 1, second: 0, third: 1, fourth: 0, gamesPlayed: 2 })),
      true
    );

    // p1 不参加セッションは null を返す
    assert.equal(store.selfSessionStat('s-not-joined'), null);

    // p1 参加・0戦セッションは平均着順「—」(null)、場代を含まない収支 0円（補助文字色 zero）、1着〜4着すべて0回を返す
    const zeroStat = store.selfSessionStat('s-zero-games');
    assert.ok(zeroStat);
    assert.equal(zeroStat.gamesPlayed, 0);
    assert.equal(zeroStat.averageRank, null);
    assert.equal(zeroStat.averageRankText, '—');
    assert.equal(zeroStat.gameBalanceAmount.value(), 0);
    assert.equal(zeroStat.gameBalanceAmount.format({ signed: true, withUnit: true }), '0P');
    assert.equal(zeroStat.gameBalanceAmount.displayTone('signed'), 'zero');
    assert.equal(zeroStat.rankCounts.equals(new RankCounts({ gamesPlayed: 0 })), true);
  });
});

describe('百分率・共通絞り込み・個人通算成績・月別複合推移・相手別直接差ルール (RULE-CMN-002/003, RULE-00600-001〜004, RULE-00700-001〜002)', () => {
  it('RULE-CMN-002 & 003: PercentageRate 小粒クラスの0.1%単位四捨五入・小数第1位固定表記・0.0%を含む標準文字色・範囲整合検証を検証する', () => {
    const zeroRate = new PercentageRate({ numerator: 0, denominator: 4 });
    const fullRate = new PercentageRate({ numerator: 4, denominator: 4 });
    const oneThird = new PercentageRate({ numerator: 1, denominator: 3 });
    const twoThirds = new PercentageRate({ numerator: 2, denominator: 3 });
    const quarterHalf = new PercentageRate({ numerator: 1, denominator: 16 });
    const ieeeBoundaryUp = new PercentageRate({ numerator: 1005, denominator: 10000 });
    const ieeeBoundaryDown = new PercentageRate({ numerator: 1004, denominator: 10000 });

    assert.equal(Object.isFrozen(oneThird), true);
    assert.equal(zeroRate.value(), 0);
    assert.equal(zeroRate.tenths(), 0);
    assert.equal(zeroRate.format(), '0.0%');
    assert.equal(zeroRate.format({ withUnit: false }), '0.0');

    assert.equal(fullRate.value(), 100);
    assert.equal(fullRate.tenths(), 1000);
    assert.equal(fullRate.format(), '100.0%');
    assert.equal(fullRate.format({ withUnit: false }), '100.0');

    assert.equal(oneThird.value(), 33.3);
    assert.equal(oneThird.tenths(), 333);
    assert.equal(oneThird.format(), '33.3%');

    assert.equal(twoThirds.value(), 66.7);
    assert.equal(twoThirds.tenths(), 667);
    assert.equal(twoThirds.format(), '66.7%');

    // 1 / 16 = 6.25% -> 小数第2位四捨五入で 6.3%
    assert.equal(quarterHalf.format(), '6.3%');
    // IEEE754 で 10.049999999999999 になる 1005 / 10000 = 10.05% も整数演算で厳密に 10.1% へ四捨五入される
    assert.equal(ieeeBoundaryUp.tenths(), 101);
    assert.equal(ieeeBoundaryUp.format(), '10.1%');
    assert.equal(ieeeBoundaryDown.tenths(), 100);
    assert.equal(ieeeBoundaryDown.format(), '10.0%');

    // 直接数値・0.1%単位整数生成と -0 正規化
    const negZero = new PercentageRate(-0);
    assert.equal(Object.is(negZero.value(), -0), false);
    assert.equal(negZero.format(), '0.0%');
    const byPercent = new PercentageRate(42.5);
    const byTenths = new PercentageRate(425, { unit: 'tenths' });
    assert.equal(byPercent.equals(byTenths), true);
    assert.equal(byPercent.equals(oneThird), false);
    assert.equal(byPercent.equals(42.5), false);
    assert.ok(oneThird.compareTo(twoThirds) < 0);
    assert.ok(twoThirds.compareTo(oneThird) > 0);
    assert.equal(byPercent.compareTo(byTenths), 0);

    // RULE-CMN-003: 分母1戦以上の百分率は 0.0% を含め標準文字色（positive）かつ先頭符号なし
    assert.equal(zeroRate.displayTone(), 'positive');
    assert.equal(zeroRate.displayTone('unsigned'), 'positive');
    assert.equal(oneThird.displayTone('unsigned'), 'positive');
    assert.equal(fullRate.displayTone('unsigned'), 'positive');

    // 異常系: 分母0以下・負の分子・分子>分母・0.0%〜100.0%外・0.1%刻み外・signed区分・未知区分
    assert.throws(() => new PercentageRate({ numerator: 0, denominator: 0 }), /分母は1以上の整数/);
    assert.throws(() => new PercentageRate({ numerator: 0, denominator: -1 }), /分母は1以上の整数/);
    assert.throws(() => new PercentageRate({ numerator: -1, denominator: 5 }), /分子は0以上の整数/);
    assert.throws(() => new PercentageRate({ numerator: 1.5, denominator: 5 }), /分子は0以上の整数/);
    assert.throws(() => new PercentageRate({ numerator: 5, denominator: 4 }), /0\.0%〜100\.0%の許容範囲外/);
    assert.throws(() => new PercentageRate({ numerator: 10000, denominator: 9999 }), /0\.0%〜100\.0%の許容範囲外/);
    assert.throws(() => new PercentageRate(-0.1), /0\.0%〜100\.0%の許容範囲外/);
    assert.throws(() => new PercentageRate(100.1), /0\.0%〜100\.0%の許容範囲外/);
    assert.throws(() => new PercentageRate(-1, { unit: 'tenths' }), /0\.0%〜100\.0%の許容範囲外/);
    assert.throws(() => new PercentageRate(1001, { unit: 'tenths' }), /0\.0%〜100\.0%の許容範囲外/);
    assert.throws(() => new PercentageRate(12.34), /0\.1%単位/);
    assert.throws(() => new PercentageRate(NaN), /不正/);
    assert.throws(() => new PercentageRate(50, { unit: 'ratio' }), /未定義の百分率単位/);
    assert.throws(() => new PercentageRate(50, null), /オブジェクトである必要がある/);
    assert.throws(() => oneThird.format(null), /オブジェクトである必要がある/);
    assert.throws(() => oneThird.format({ withUnit: 'yes' }), /真偽値である必要がある/);
    assert.throws(() => zeroRate.displayTone('signed'), /非損益項目/);
    assert.throws(() => zeroRate.displayTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => oneThird.compareTo(33.3), /PercentageRate インスタンス/);
  });

  it('RULE-00600-003: RankCounts の複数対局合算と着順構成比・連対率導出・旧メソッド撤去・0回エラーを検証する', () => {
    assert.equal('topRate' in RankCounts.prototype, false);
    assert.equal('lastAvoidanceRate' in RankCounts.prototype, false);

    const partA = new RankCounts({ first: 1, second: 2, third: 0, fourth: 1, gamesPlayed: 4 });
    const partB = new RankCounts({ first: 2, second: 0, third: 1, fourth: 0, gamesPlayed: 3 });
    const merged = partA.add(partB);

    assert.equal(partA.totalGames(), 4);
    assert.equal(partB.totalGames(), 3);
    assert.equal(merged.totalGames(), 7);
    assert.equal(merged.equals(new RankCounts({ first: 3, second: 2, third: 1, fourth: 1, gamesPlayed: 7 })), true);

    // 7回: 1着構成比 3/7=42.9%, 2着構成比 2/7=28.6%, 3着/4着構成比 1/7=14.3%, 連対率 5/7=71.4%
    assert.equal(merged.shareRateOf(1, 7).format(), '42.9%');
    assert.equal(merged.shareRateOf(1, 7).tenths(), 429);
    assert.equal(merged.shareRateOf(2, 7).format(), '28.6%');
    assert.equal(merged.shareRateOf(3, 7).format(), '14.3%');
    assert.equal(merged.shareRateOf(4, 7).format(), '14.3%');
    assert.equal(merged.rentaiRate().format(), '71.4%');
    assert.equal(merged.rentaiRate(7).tenths(), 714);

    // 全4着: 0.0% かつ標準文字色 positive
    const allFourth = new RankCounts({ first: 0, second: 0, third: 0, fourth: 3, gamesPlayed: 3 });
    assert.equal(allFourth.shareRateOf(1, 3).format(), '0.0%');
    assert.equal(allFourth.rentaiRate(3).format(), '0.0%');
    assert.equal(allFourth.rentaiRate(3).displayTone('unsigned'), 'positive');

    // 異常系: 非RankCounts加算・対局数不一致・分母0回
    assert.throws(() => partA.add({}), /RankCounts インスタンス/);
    assert.throws(() => merged.shareRateOf(1, 6), /獲得回数合計が参加半荘数と一致しない/);
    assert.throws(() => merged.rentaiRate(8), /獲得回数合計が参加半荘数と一致しない/);

    const zeroGames = new RankCounts();
    assert.throws(() => zeroGames.shareRateOf(1), /1以上の整数/);
    assert.throws(() => zeroGames.rentaiRate(), /1以上の整数/);
  });

  it('RULE-00600-001: 対局セッション共通絞り込み（期間5種・年またぎ/うるう年先月・開始終了日逆転エラー・ルール・同卓メンバーAND条件）を検証する', () => {
    // 1. GameDate の先月境界（年またぎ1月・うるう年3月末日・平年3月末日）検算
    const janRange = new GameDate('2026-01-10').resolvePeriodRange({ period: 'lastMonth' });
    assert.equal(janRange.startDate.toIsoString(), '2025-12-01');
    assert.equal(janRange.endDate.toIsoString(), '2025-12-31');

    const leapMarEndRange = new GameDate('2024-03-31').resolvePeriodRange({ period: 'lastMonth' });
    assert.equal(leapMarEndRange.startDate.toIsoString(), '2024-02-01');
    assert.equal(leapMarEndRange.endDate.toIsoString(), '2024-02-29');

    const normalMarEndRange = new GameDate('2026-03-31').resolvePeriodRange({ period: 'lastMonth' });
    assert.equal(normalMarEndRange.startDate.toIsoString(), '2026-02-01');
    assert.equal(normalMarEndRange.endDate.toIsoString(), '2026-02-28');

    // 2. 対局セッション0件の空ストアでも不正条件・期間逆転・不在IDを即時エラーで遮断すること
    const emptyStore = new JanboStore();
    emptyStore.initializeEmpty({ confirmed: true });
    emptyStore.registerInitialSelfPlayer({ id: 'p1', name: '祥吾' });
    assert.equal(emptyStore.filterSessions().count(), 0);
    assert.throws(
      () =>
        emptyStore.filterSessions({
          period: 'custom',
          startDate: '2026-04-11',
          endDate: '2026-04-10',
        }),
      /開始日が終了日より後/
    );
    assert.throws(() => emptyStore.filterSessions({ period: 'lastYear' }), /未定義の期間区分/);
    assert.throws(() => emptyStore.filterSessions({ period: 'custom', startDate: '2026-02-30' }), /実在する日付ではない/);
    assert.throws(() => emptyStore.filterSessions({ period: 'custom', endDate: '2026/04/10' }), /YYYY-MM-DD/);
    assert.throws(() => emptyStore.filterSessions({ period: 'custom', startDate: '   ' }), /YYYY-MM-DD/);
    assert.throws(() => emptyStore.filterSessions({ ruleId: 'missing-rule' }), /計算ルールが存在しない/);
    assert.throws(() => emptyStore.filterSessions({ ruleId: '   ' }), /計算ルールIDが不正/);
    assert.throws(() => emptyStore.filterSessions({ participantIds: ['missing-player'] }), /プレイヤーが存在しない/);
    assert.throws(() => emptyStore.filterSessions({ participantIds: ['p1', 'p1'] }), /重複/);
    assert.throws(() => emptyStore.filterSessions({ participantIds: [''] }), /同卓参加メンバーIDが不正/);
    assert.throws(() => emptyStore.filterSessions({ participantIds: 'p1' }), /配列である必要がある/);
    assert.throws(() => emptyStore.sessions().filter({}, {}), /ScoringRuleList インスタンスが必須/);
    assert.throws(
      () => emptyStore.sessions().filter({}, { rules: emptyStore.rules() }),
      /PlayerList インスタンスが必須/
    );

    // 3. 複数セッションでの期間5区分 × ルール × 同卓参加メンバー（抜け番含む）AND抽出
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    store.addPlayer({ id: 'p6', name: 'プレイヤー6' });

    const sessionDefs = [
      { id: 's-prev-year', date: '2025-12-31', ruleId: 'rule-one-three', playerIds: ['p1', 'p2', 'p3', 'p4'] },
      { id: 's-jan-first', date: '2026-01-01', ruleId: 'rule-mleague', playerIds: ['p1', 'p2', 'p3', 'p4'] },
      { id: 's-mar-first', date: '2026-03-01', ruleId: 'rule-one-three', playerIds: ['p1', 'p2', 'p3', 'p5'] },
      { id: 's-mar-end', date: '2026-03-31', ruleId: 'rule-mleague', playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'] },
      { id: 's-apr-first', date: '2026-04-01', ruleId: 'rule-one-three', playerIds: ['p1', 'p2', 'p3', 'p4', 'p6'] },
      { id: 's-apr-mid', date: '2026-04-15', ruleId: 'rule-mleague', playerIds: ['p1', 'p3', 'p4', 'p5', 'p6'] },
      { id: 's-apr-end', date: '2026-04-30', ruleId: 'rule-one-three', playerIds: ['p2', 'p3', 'p4', 'p5'] },
      { id: 's-may-first', date: '2026-05-01', ruleId: 'rule-one-three', playerIds: ['p1', 'p2', 'p3', 'p4'] },
      { id: 's-year-end', date: '2026-12-31', ruleId: 'rule-one-two', playerIds: ['p1', 'p2', 'p3', 'p4'] },
      { id: 's-next-year', date: '2027-01-01', ruleId: 'rule-one-three', playerIds: ['p1', 'p2', 'p3', 'p4'] },
    ];
    for (const def of sessionDefs) {
      store.createSession({
        ...def,
        rate: 50,
        chipPrice: 200,
      });
    }
    // s-apr-first では p6 はセッション参加メンバーだが半荘抜け番（0戦）とする
    store.addHalfGame('s-apr-first', {
      id: 'g-apr-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });

    const refDate = '2026-04-15';
    const extractIds = (criteria) => [...store.filterSessions({ referenceDate: refDate, ...criteria })].map((s) => s.id());

    // 全期間（初期値）: 登録順10件すべて
    const allFiltered = store.filterSessions({ referenceDate: refDate });
    assert.equal(allFiltered instanceof GameSessionList, true);
    assert.deepEqual(
      [...allFiltered].map((s) => s.id()),
      sessionDefs.map((d) => d.id)
    );

    // 今月（2026-04-01〜2026-04-30 閉区間）
    assert.deepEqual(extractIds({ period: 'thisMonth' }), ['s-apr-first', 's-apr-mid', 's-apr-end']);
    // 先月（2026-03-01〜2026-03-31 閉区間）
    assert.deepEqual(extractIds({ period: 'lastMonth' }), ['s-mar-first', 's-mar-end']);
    // 今年（2026-01-01〜2026-12-31 閉区間）
    assert.deepEqual(extractIds({ period: 'thisYear' }), [
      's-jan-first',
      's-mar-first',
      's-mar-end',
      's-apr-first',
      's-apr-mid',
      's-apr-end',
      's-may-first',
      's-year-end',
    ]);

    // 期間指定: 両端閉区間・同日1日指定・開始日のみ・終了日のみ・両方未入力
    assert.deepEqual(
      extractIds({ period: 'custom', startDate: '2026-03-31', endDate: '2026-04-15' }),
      ['s-mar-end', 's-apr-first', 's-apr-mid']
    );
    assert.deepEqual(
      extractIds({ period: 'custom', startDate: '2026-04-01', endDate: '2026-04-01' }),
      ['s-apr-first']
    );
    assert.deepEqual(
      extractIds({ period: 'custom', startDate: '2026-05-01', endDate: '' }),
      ['s-may-first', 's-year-end', 's-next-year']
    );
    assert.deepEqual(
      extractIds({ period: 'custom', startDate: null, endDate: '2026-01-01' }),
      ['s-prev-year', 's-jan-first']
    );
    assert.equal(extractIds({ period: 'custom', startDate: '', endDate: '' }).length, 10);

    // 同卓参加メンバー: p6 は s-apr-first で半荘抜け番だが対局参加者ストアに含まれるため抽出対象になる
    assert.deepEqual(extractIds({ participantIds: ['p6'] }), ['s-apr-first', 's-apr-mid']);
    assert.deepEqual(extractIds({ participantIds: ['p1', 'p5'] }), ['s-mar-first', 's-mar-end', 's-apr-mid']);

    // 期間 × 計算ルール × 同卓参加メンバーの3条件AND
    assert.deepEqual(
      extractIds({
        period: 'thisMonth',
        ruleId: 'rule-one-three',
        participantIds: ['p1', 'p6'],
      }),
      ['s-apr-first']
    );
    assert.deepEqual(
      extractIds({
        period: 'thisYear',
        ruleId: 'rule-mleague',
        participantIds: ['p1', 'p5'],
      }),
      ['s-mar-end', 's-apr-mid']
    );
  });

  it('RULE-00600-002: 表示対象プレイヤー解決（指定ID実在検証・自分初期値・台帳先頭フォールバック・0人null）を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });

    // 登録0人時: 未指定は null、存在しないID指定および playerCareerDetail はエラー
    assert.equal(store.resolveCareerTargetPlayer(), null);
    assert.equal(store.resolveCareerTargetPlayer(null), null);
    assert.equal(store.players().resolveCareerTargetPlayer(), null);
    assert.throws(() => store.resolveCareerTargetPlayer('p1'), /指定されたプレイヤーが存在しない/);
    assert.throws(() => store.resolveCareerTargetPlayer(''), /非空文字列または null/);
    assert.throws(() => store.resolveCareerTargetPlayer('   '), /非空文字列または null/);
    assert.throws(() => store.resolveCareerTargetPlayer(123), /非空文字列または null/);
    assert.throws(() => store.playerCareerDetail(), /プレイヤー台帳にプレイヤーが登録されていない/);

    // 1人以上登録かつ「自分」未設定 (null) 時: 未指定は台帳登録順の先頭プレイヤーを返す
    store.addPlayer({ id: 'p1', name: '祥吾' });
    store.addPlayer({ id: 'p2', name: 'ふじ' });
    store.addPlayer({ id: 'p3', name: '亀井' });
    assert.equal(store.selfPlayerId(), null);
    assert.equal(store.resolveCareerTargetPlayer().id(), 'p1');
    assert.equal(store.resolveCareerTargetPlayer(null).id(), 'p1');
    assert.equal(store.playerCareerDetail().playerId(), 'p1');

    // 「自分」が設定済み（p3）のとき: 未指定は「自分」(p3)、明示ID指定時は指定プレイヤー (p2) を返す
    store.setSelfPlayer('p3');
    assert.equal(store.resolveCareerTargetPlayer().id(), 'p3');
    assert.equal(store.resolveCareerTargetPlayer(null).id(), 'p3');
    assert.equal(store.playerCareerDetail().playerId(), 'p3');
    assert.equal(store.resolveCareerTargetPlayer('p2').id(), 'p2');
    assert.equal(store.resolveCareerTargetPlayer('  p2  ').id(), 'p2');
    assert.equal(store.playerCareerDetail({ playerId: 'p2' }).playerId(), 'p2');

    // 存在しないID指定時は暗黙フォールバックせず参照整合性エラーを送出する
    assert.throws(() => store.resolveCareerTargetPlayer('p999'), /指定されたプレイヤーが存在しない/);
    assert.throws(() => store.playerCareerDetail({ playerId: 'p999' }), /指定されたプレイヤーが存在しない/);
  });

  it('RULE-00600-003/004 & RULE-00700-001/002: 4人戦成績・単月収支と累積収支の複合推移・月別集計・同一半荘同卓基準の相手別直接差を全件突合検証する', () => {
    // 旧・未参照メソッドがすべて撤去されていること
    for (const removed of [
      'feeShare',
      'netProfit',
      'pointMoney',
      'chipMoney',
      'cumulativeTrends',
      'topRate',
      'topRateText',
      'topRateTone',
      'lastAvoidanceRate',
      'lastAvoidanceRateText',
      'lastAvoidanceRateTone',
      'highestRawScore',
      'highestRawScoreText',
      'highestRawScoreTone',
      'sessionsPlayedTone',
      'formatTobiCount',
      'tobiCountTone',
    ]) {
      assert.equal(removed in PlayerCareerDetail.prototype, false, `PlayerCareerDetail.${removed} should be removed`);
    }
    assert.equal('netProfit' in MonthlyPlayerStat.prototype, false);
    for (const removedOpp of [
      'opponentIsSelf',
      'averageRank',
      'totalPoints',
      'opponentTotalPoints',
      'aheadCount',
      'formatAheadCount',
      'aheadCountTone',
      'aheadRate',
    ]) {
      assert.equal(removedOpp in OpponentStat.prototype, false, `OpponentStat.${removedOpp} should be removed`);
    }

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    store.addPlayer({ id: 'p6', name: '伊藤' });
    store.addPlayer({ id: 'p7', name: '山本' });

    // セッション1（あえて未来月 2026-05-10 を最初に登録し、年月昇順と年月降順の双方を検証する）
    // p1 と p6 はセッション参加メンバーだが半荘は全抜け番（0回）、均等場代1000円（収支には非計上）とチップ移動のみ発生
    // さらに p1(-1枚) と p2(+1枚) は本セッションで同一半荘に1回も同卓していないため相手別チップ差・収支差には非計上となる
    store.createSession({
      id: 's-may',
      date: '2026-05-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    store.addHalfGame('s-may', {
      id: 'sm-g1',
      entries: [
        { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p5', seatOrder: 3, rawScore: 10000 },
      ],
    });
    store.updateSessionChips('s-may', { p1: -1, p2: 1, p3: 0, p4: 0, p5: 0, p6: 0 });
    store.updateSessionFeePayment('s-may', 'p2', 6000);

    // セッション2（2026-03-15, Mリーグルール［トビ設定OFF］: p1が入力素点 -1000 だがトビOFFのため飛び率に非計上）
    store.createSession({
      id: 's-mar',
      date: '2026-03-15',
      ruleId: 'rule-mleague',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    store.addHalfGame('s-mar', {
      id: 'sb-g1',
      entries: [
        { playerId: 'p2', seatOrder: 0, rawScore: 55000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 2, rawScore: 16000 },
        { playerId: 'p1', seatOrder: 3, rawScore: -1000 },
      ],
    });
    store.updateSessionFeePayment('s-mar', 'p2', 4000);

    // セッション3（2026-04-10, ワンスリー［トビON・同点折半］, 5人回し・3半荘目のみp1抜け番）
    store.createSession({
      id: 's-apr-1',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'games',
    });
    store.addHalfGame('s-apr-1', {
      id: 'sc-g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 0 },
      ],
    });
    store.addHalfGame('s-apr-1', {
      id: 'sc-g2',
      entries: [
        { playerId: 'p3', seatOrder: 0, rawScore: 52000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p5', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p1', seatOrder: 3, rawScore: -2000, bustedBy: 'p3' },
      ],
    });
    store.addHalfGame('s-apr-1', {
      id: 'sc-g3',
      entries: [
        { playerId: 'p2', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p5', seatOrder: 3, rawScore: 10000 },
      ],
    });
    store.updateSessionChips('s-apr-1', { p1: 4, p2: -1, p3: -3, p4: 0, p5: 0 });
    store.updateSessionFeePayment('s-apr-1', 'p1', 4000);

    // セッション4（2026-04-20, ゴットー［トビON・席順優先・1000点五捨六入］, 別レート100円/pt・チップ500円/枚）
    store.createSession({
      id: 's-apr-2',
      date: '2026-04-20',
      ruleId: 'rule-gotto',
      playerIds: ['p1', 'p2', 'p3', 'p5'],
      rate: 100,
      chipPrice: 500,
    });
    store.addHalfGame('s-apr-2', {
      id: 'sd-g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 48300 },
        { playerId: 'p2', seatOrder: 1, rawScore: 48300 },
        { playerId: 'p3', seatOrder: 2, rawScore: 13400 },
        { playerId: 'p5', seatOrder: 3, rawScore: -10000, bustedBy: 'p1' },
      ],
    });
    store.updateSessionChips('s-apr-2', { p1: 1, p2: 1, p3: -1, p5: -1 });

    // 1. playerId 未指定時は初期値「自分」(p1: 祥吾) の通算成績が解決・算出されること
    const p1Detail = store.playerCareerDetail();
    assert.equal(p1Detail instanceof PlayerCareerDetail, true);
    assert.equal(Object.isFrozen(p1Detail), true);
    assert.equal(p1Detail.playerId(), 'p1');
    assert.equal(p1Detail.playerName(), '祥吾');
    assert.equal(p1Detail.isSelf(), true);
    assert.equal(p1Detail.filteredSessionCount(), 4);
    assert.equal(p1Detail.sessionsPlayed(), 4);

    // 4人戦成績全項目突合:
    // 対局数: 4回 (0 + 1 + 2 + 1)
    assert.equal(p1Detail.gamesPlayed(), 4);
    assert.equal(p1Detail.formatGamesPlayed(), '4');
    assert.equal(p1Detail.formatGamesPlayed({ withUnit: true }), '4回');
    assert.equal(p1Detail.gamesPlayedTone('unsigned'), 'positive');

    // 総スコア (-39pt)・総チップ (+4枚)・期間内収支合計 (+2,100円、場代非算入)
    assert.equal(p1Detail.totalPoints().value(), -39);
    assert.equal(p1Detail.totalPoints().format({ signed: true }), '-39');
    assert.equal(p1Detail.totalPoints().displayTone('signed'), 'negative');
    assert.equal(p1Detail.totalChips(), 4);
    assert.equal(p1Detail.formatTotalChips(), '+4枚');
    assert.equal(p1Detail.formatTotalChips({ withUnit: false }), '+4');
    assert.equal(p1Detail.totalChipsTone('signed'), 'positive');
    assert.equal(p1Detail.totalBalance().value(), 2100);
    assert.equal(p1Detail.totalBalance().format({ signed: true, withUnit: true }), '+2,100P');
    assert.equal(p1Detail.totalBalance().displayTone('signed'), 'positive');

    // 平均着順 (10.5 / 4 = 2.63 > 2.50 のため赤文字 negative)・1〜4着回数と構成比・連対率 (50.0%)・飛び率 (1/4 = 25.0%)
    assert.equal(p1Detail.averageRankText(), '2.63');
    assert.equal(p1Detail.averageRankTone('unsigned'), 'negative');
    assert.equal(
      p1Detail.rankCounts().equals(new RankCounts({ first: 2, second: 0, third: 0, fourth: 2, gamesPlayed: 4 })),
      true
    );
    assert.equal(p1Detail.rankCounts().formatOf(1, { withUnit: true }), '2回');
    assert.equal(p1Detail.rankCounts().formatOf(2, { withUnit: true }), '0回');
    assert.equal(p1Detail.rankShareTextOf(1), '50.0%');
    assert.equal(p1Detail.rankShareTextOf(2), '0.0%');
    assert.equal(p1Detail.rankShareTextOf(3), '0.0%');
    assert.equal(p1Detail.rankShareTextOf(4), '50.0%');
    assert.equal(p1Detail.rankShareTextOf(1, { withUnit: false }), '50.0');
    assert.equal(p1Detail.rankShareToneOf(1, 'unsigned'), 'positive');
    assert.equal(p1Detail.rankShareToneOf(2, 'unsigned'), 'positive');
    assert.equal(p1Detail.rentaiRateText(), '50.0%');
    assert.equal(p1Detail.rentaiRateTone('unsigned'), 'positive');
    assert.equal(p1Detail.tobiCount(), 1);
    assert.equal(p1Detail.tobiRateText(), '25.0%');
    assert.equal(p1Detail.tobiRateTone('unsigned'), 'positive');

    // p4 の 0点ちょうどはトビ該当しないこと（sb-g1:16000, sc-g1:0, sc-g3:20000, sm-g1:20000 の4回すべてトビ0回 = 0.0%）
    const p4Detail = store.playerCareerDetail({ playerId: 'p4' });
    assert.equal(p4Detail.gamesPlayed(), 4);
    assert.equal(p4Detail.tobiCount(), 0);
    assert.equal(p4Detail.tobiRateText(), '0.0%');
    assert.equal(p4Detail.tobiRateTone('unsigned'), 'positive');

    // 2. 月別集計一覧（降順）および単月収支・累積収支複合グラフ用（昇順）・縦軸範囲・収支合計一致検証
    const monthly = p1Detail.monthlyStats();
    assert.equal(monthly instanceof MonthlyPlayerStatList, true);
    assert.equal(Object.isFrozen(monthly), true);
    assert.equal(monthly.isEmpty(), false);
    assert.equal(monthly.count(), 3);
    assert.equal('toArray' in MonthlyPlayerStatList.prototype, false);
    assert.equal(monthly.totalBalance().value(), 2100);
    assert.doesNotThrow(() => monthly.validateTotalBalance(p1Detail.totalBalance()));

    // 昇順（複合グラフ用 ascendingIterable）
    assert.deepEqual(
      [...monthly.ascendingIterable()].map((m) => ({
        ym: m.yearMonth(),
        sessions: m.sessionsPlayed(),
        sessionsTone: m.sessionsPlayedTone(),
        games: m.gamesPlayed(),
        gamesText: m.formatGamesPlayed({ withUnit: true }),
        gamesTone: m.gamesPlayedTone(),
        avgText: m.averageRankText(),
        avgTone: m.averageRankTone(),
        pt: m.totalPoints().value(),
        bal: m.balance().value(),
        balText: m.balance().format({ signed: true, withUnit: true }),
        cumBal: m.cumulativeBalance().value(),
        cumBalText: m.cumulativeBalance().format({ signed: true, withUnit: true }),
      })),
      [
        {
          ym: '2026-03',
          sessions: 1,
          sessionsTone: 'positive',
          games: 1,
          gamesText: '1回',
          gamesTone: 'positive',
          avgText: '4.00',
          avgTone: 'negative',
          pt: -61,
          bal: -3050,
          balText: '-3,050P',
          cumBal: -3050,
          cumBalText: '-3,050P',
        },
        {
          ym: '2026-04',
          sessions: 2,
          sessionsTone: 'positive',
          games: 3,
          gamesText: '3回',
          gamesTone: 'positive',
          avgText: '2.17',
          avgTone: 'positive',
          pt: 22,
          bal: 5350,
          balText: '+5,350P',
          cumBal: 2300,
          cumBalText: '+2,300P',
        },
        {
          ym: '2026-05',
          sessions: 1,
          sessionsTone: 'positive',
          games: 0,
          gamesText: '0回',
          gamesTone: 'zero',
          avgText: '—',
          avgTone: 'zero',
          pt: 0,
          bal: -200,
          balText: '-200P',
          cumBal: 2100,
          cumBalText: '+2,100P',
        },
      ]
    );
    assert.equal(monthly.atAscending(0).yearMonth(), '2026-03');
    assert.equal(monthly.atAscending(2).yearMonth(), '2026-05');

    // 降順（月別集計一覧用 [Symbol.iterator]）
    assert.deepEqual(
      [...monthly].map((m) => [m.yearMonth(), m.balance().value(), m.cumulativeBalance().value()]),
      [
        ['2026-05', -200, 2100],
        ['2026-04', 5350, 2300],
        ['2026-03', -3050, -3050],
      ]
    );
    assert.equal(monthly.at(0).yearMonth(), '2026-05');
    assert.equal(monthly.at(2).yearMonth(), '2026-03');
    assert.equal(monthly.findByYearMonth('2026-05').averageRank(), null);
    assert.equal(monthly.findByYearMonth('2026-01'), null);

    // 複合縦軸最小最大値（単月収支 +5350 が累積最大 +2300 を上回るため max=5350, min=-3050）
    assert.deepEqual(monthly.balanceRange(), {
      min: -3050,
      max: 5350,
      axisMin: -3050,
      axisMax: 5350,
    });

    // 3. 対戦相手別直接差カード一覧（同一半荘同卓基準・非同卓セッションのチップ除外・抜け番半荘除外・4段階整列）
    const opponents = p1Detail.opponentStats();
    assert.equal(opponents instanceof OpponentStatList, true);
    assert.equal(Object.isFrozen(opponents), true);
    assert.equal(opponents.count(), 4);
    assert.equal(opponents.findByOpponentId('p6'), null);
    assert.equal(opponents.findByOpponentId('p7'), null);
    assert.equal(opponents.findByOpponentId('p1'), null);
    assert.equal('toArray' in OpponentStatList.prototype, false);

    assert.deepEqual(
      [...opponents].map((o) => ({
        id: o.opponentId(),
        name: o.opponentName(),
        regIdx: o.registrationIndex(),
        coGames: o.coGamesPlayed(),
        coGamesText: o.formatCoGamesPlayed({ withUnit: true }),
        coGamesTone: o.coGamesPlayedTone(),
        ptDiff: o.directPointDiff().value(),
        ptText: o.formatDirectPointDiff(),
        ptTone: o.directPointDiffTone(),
        chipDiff: o.directChipDiff(),
        chipText: o.formatDirectChipDiff(),
        chipTone: o.directChipDiffTone(),
        balDiff: o.directBalanceDiff().value(),
        balText: o.formatDirectBalanceDiff(),
        balTone: o.directBalanceDiffTone(),
      })),
      [
        // 4回同卓組: 収支 +1,500円 > -6,300円 により p3 が先、p2 が次（p2 は s-may 同卓0回のためチップ +5枚）
        {
          id: 'p3',
          name: '亀井',
          regIdx: 2,
          coGames: 4,
          coGamesText: '4回',
          coGamesTone: 'positive',
          ptDiff: -99,
          ptText: '-99pt',
          ptTone: 'negative',
          chipDiff: 9,
          chipText: '+9枚',
          chipTone: 'positive',
          balDiff: 1500,
          balText: '+1,500P',
          balTone: 'positive',
        },
        {
          id: 'p2',
          name: 'ふじ',
          regIdx: 1,
          coGames: 4,
          coGamesText: '4回',
          coGamesTone: 'positive',
          ptDiff: -182,
          ptText: '-182pt',
          ptTone: 'negative',
          chipDiff: 5,
          chipText: '+5枚',
          chipTone: 'positive',
          balDiff: -6300,
          balText: '-6,300P',
          balTone: 'negative',
        },
        // 2回同卓組: 合計P +11,100P > +3,700P により p5 が先、p4 が次
        {
          id: 'p5',
          name: '黒瀬',
          regIdx: 4,
          coGames: 2,
          coGamesText: '2回',
          coGamesTone: 'positive',
          ptDiff: 67,
          ptText: '+67pt',
          ptTone: 'positive',
          chipDiff: 6,
          chipText: '+6枚',
          chipTone: 'positive',
          balDiff: 11100,
          balText: '+11,100P',
          balTone: 'positive',
        },
        {
          id: 'p4',
          name: '恵一',
          regIdx: 3,
          coGames: 2,
          coGamesText: '2回',
          coGamesTone: 'positive',
          ptDiff: 58,
          ptText: '+58pt',
          ptTone: 'positive',
          chipDiff: 4,
          chipText: '+4枚',
          chipTone: 'positive',
          balDiff: 3700,
          balText: '+3,700P',
          balTone: 'positive',
        },
      ]
    );

    // 4. ユーザ変更と共通絞り込み条件（今月 2026-04）の引き継ぎ検算（p2 から見た p1 の直接差は符号が反転して一致する）
    const p2AprDetail = store.playerCareerDetail({
      playerId: 'p2',
      period: 'thisMonth',
      referenceDate: '2026-04-25',
    });
    assert.equal(p2AprDetail.playerId(), 'p2');
    assert.equal(p2AprDetail.playerName(), 'ふじ');
    assert.equal(p2AprDetail.isSelf(), false);
    assert.equal(p2AprDetail.filteredSessionCount(), 2);
    assert.equal(p2AprDetail.sessionsPlayed(), 2);
    assert.equal(p2AprDetail.gamesPlayed(), 4);
    const p1FromP2Apr = p2AprDetail.opponentStats().findByOpponentId('p1');
    const p2FromP1Apr = store
      .playerCareerDetail({ playerId: 'p1', period: 'thisMonth', referenceDate: '2026-04-25' })
      .opponentStats()
      .findByOpponentId('p2');
    assert.equal(p1FromP2Apr.coGamesPlayed(), 3);
    assert.equal(p1FromP2Apr.directPointDiff().value(), -p2FromP1Apr.directPointDiff().value());
    assert.equal(p1FromP2Apr.directChipDiff(), -p2FromP1Apr.directChipDiff());
    assert.equal(p1FromP2Apr.directBalanceDiff().value(), -p2FromP1Apr.directBalanceDiff().value());
  });

  it('非機能目標検算: 100人台帳・500対局セッション・2,500半荘データでの個人通算成績・月別複合推移・相手別直接差が整合動作することを検証する', () => {
    const players = new PlayerList();
    for (let i = 1; i <= 100; i += 1) {
      players.add({ id: `p-${i}`, name: `選手${String(i).padStart(3, '0')}` });
    }
    players.setSelfPlayerId('p-1');

    const rules = new ScoringRuleList();
    rules.loadPresets();
    const ruleIds = ['rule-one-three', 'rule-mleague', 'rule-gotto'];

    const sessions = [];
    for (let s = 0; s < 500; s += 1) {
      const basePlayer = (s * 3) % 95;
      const pIds = [
        `p-${basePlayer + 1}`,
        `p-${basePlayer + 2}`,
        `p-${basePlayer + 3}`,
        `p-${basePlayer + 4}`,
        `p-${basePlayer + 5}`,
      ];
      const month = (s % 12) + 1;
      const day = (s % 28) + 1;
      const dateText = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const games = [];
      for (let g = 1; g <= 5; g += 1) {
        const active = [pIds[g % 5], pIds[(g + 1) % 5], pIds[(g + 2) % 5], pIds[(g + 3) % 5]];
        games.push(
          new HalfGame({
            id: `s${s}-g${g}`,
            gameNumber: g,
            entries: [
              { playerId: active[0], seatOrder: 0, rawScore: 42000 },
              { playerId: active[1], seatOrder: 1, rawScore: 28000 },
              { playerId: active[2], seatOrder: 2, rawScore: 19000 },
              { playerId: active[3], seatOrder: 3, rawScore: 11000 },
            ],
          })
        );
      }
      sessions.push(
        new GameSession({
          id: `s-${s}`,
          date: dateText,
          ruleId: ruleIds[s % 3],
          playerIds: pIds,
          rate: 50,
          chipPrice: 200,
          games,
        })
      );
    }

    const sessionList = new GameSessionList(sessions);
    const filtered = sessionList.filter({ period: 'thisYear', referenceDate: '2026-06-15' }, { rules, players });
    assert.equal(filtered.count(), 500);

    const target = players.resolveCareerTargetPlayer();
    assert.equal(target.id(), 'p-1');
    const careerDetail = new PlayerCareerDetail({
      playerId: target.id(),
      sessions: filtered,
      players,
      rules,
    });
    assert.ok(careerDetail.gamesPlayed() >= 20);
    assert.ok(careerDetail.monthlyStats().count() > 0);
    assert.equal(careerDetail.monthlyStats().totalBalance().equals(careerDetail.totalBalance()), true);
    assert.ok(careerDetail.monthlyStats().balanceRange() !== null);
    assert.ok(careerDetail.opponentStats().count() > 0);
  });

  it('RULE-CMN-003, RULE-00600-003/004 & RULE-00700-001/002: 0回プレイヤーの「—」補助文字色・複合縦軸範囲全パターン・0.1ptレート端数換算・相手別4段階整列全段・不整合停止を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    store.addPlayer({ id: 'p6', name: '未参加6' });

    // p5 はセッション参加メンバー（均等場代1000円負担のみ）だが半荘0回抜け番、p6 は参加対局0件
    // Mリーグ（0.1pt単位）＋レート15円/pt で同卓ptの1円単位四捨五入が発生するケースも同時に検証する
    // ge-1 (Mリーグ): p1=42500, p2=30300, p3=19700, p4=7500
    //   p2(2位): (30300-30000)/1000 + 10 = +10.3pt -> 10.3 * 15 = 154.5 -> 四捨五入 +155円
    //   p3(3位): (19700-30000)/1000 - 10 = -20.3pt -> -20.3 * 15 = -304.5 -> Math.round(-304.5) = -304円
    //   p4(4位): (7500-30000)/1000 - 30 = -52.5pt -> -52.5 * 15 = -787.5 -> Math.round(-787.5) = -787円
    //   p1(1位): base = -(0.3 - 10.3 - 22.5) = +32.5, uma = +30 -> +62.5pt -> 62.5 * 15 = 937.5 -> 四捨五入 +938円
    store.createSession({
      id: 's-edge',
      date: '2026-04-18',
      ruleId: 'rule-mleague',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 15,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    store.addHalfGame('s-edge', {
      id: 'ge-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 42500 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30300 },
        { playerId: 'p3', seatOrder: 2, rawScore: 19700 },
        { playerId: 'p4', seatOrder: 3, rawScore: 7500 },
      ],
    });
    store.updateSessionFeePayment('s-edge', 'p1', 5000);

    // 0.1pt レート換算額の1円四捨五入による相手別直接収支差検算（p1 vs p2: 938 - 155 = +783円）
    const p1Edge = store.playerCareerDetail({ playerId: 'p1' });
    const p2FromP1Edge = p1Edge.opponentStats().findByOpponentId('p2');
    assert.equal(p2FromP1Edge.directPointDiff().value(), 52.2);
    assert.equal(p2FromP1Edge.formatDirectPointDiff(), '+52.2pt');
    assert.equal(p2FromP1Edge.formatDirectPointDiff({ withUnit: false }), '+52.2');
    assert.equal(p2FromP1Edge.directChipDiff(), 0);
    assert.equal(p2FromP1Edge.formatDirectChipDiff(), '0枚');
    assert.equal(p2FromP1Edge.directChipDiffTone(), 'zero');
    assert.equal(p2FromP1Edge.directBalanceDiff().value(), 783);
    assert.equal(p2FromP1Edge.formatDirectBalanceDiff(), '+783P');
    assert.equal(p2FromP1Edge.formatDirectBalanceDiff({ withUnit: false }), '+783');

    // 1. 参加1対局・実参加0回抜け番プレイヤー (p5: 場代負担があっても収支は0円) と 参加0対局0回プレイヤー (p6)
    const p5ZeroGames = store.playerCareerDetail({ playerId: 'p5' });
    assert.equal(p5ZeroGames.sessionsPlayed(), 1);
    assert.equal(p5ZeroGames.gamesPlayed(), 0);
    assert.equal(p5ZeroGames.formatGamesPlayed({ withUnit: true }), '0回');
    assert.equal(p5ZeroGames.gamesPlayedTone(), 'zero');
    assert.equal(p5ZeroGames.totalPoints().value(), 0);
    assert.equal(p5ZeroGames.totalPoints().displayTone('signed'), 'zero');
    assert.equal(p5ZeroGames.totalChips(), 0);
    assert.equal(p5ZeroGames.formatTotalChips(), '0枚');
    assert.equal(p5ZeroGames.totalChipsTone(), 'zero');
    assert.equal(p5ZeroGames.totalBalance().value(), 0);
    assert.equal(p5ZeroGames.totalBalance().displayTone('signed'), 'zero');
    assert.equal(p5ZeroGames.averageRank(), null);
    assert.equal(p5ZeroGames.averageRankText(), '—');
    assert.equal(p5ZeroGames.averageRankTone(), 'zero');
    for (const rank of [1, 2, 3, 4]) {
      assert.equal(p5ZeroGames.rankShareRateOf(rank), null);
      assert.equal(p5ZeroGames.rankShareTextOf(rank), '—');
      assert.equal(p5ZeroGames.rankShareToneOf(rank), 'zero');
    }
    assert.equal(p5ZeroGames.rentaiRate(), null);
    assert.equal(p5ZeroGames.rentaiRateText(), '—');
    assert.equal(p5ZeroGames.rentaiRateTone(), 'zero');
    assert.equal(p5ZeroGames.tobiRate(), null);
    assert.equal(p5ZeroGames.tobiRateText(), '—');
    assert.equal(p5ZeroGames.tobiRateTone(), 'zero');
    assert.equal(p5ZeroGames.opponentStats().isEmpty(), true);
    assert.equal(p5ZeroGames.monthlyStats().count(), 1);
    assert.equal(p5ZeroGames.monthlyStats().at(0).balance().value(), 0);
    assert.equal(p5ZeroGames.monthlyStats().at(0).cumulativeBalance().value(), 0);
    assert.equal(p5ZeroGames.monthlyStats().at(0).averageRankText(), '—');
    assert.equal(p5ZeroGames.monthlyStats().at(0).averageRankTone(), 'zero');
    assert.deepEqual(p5ZeroGames.monthlyStats().balanceRange(), {
      min: 0,
      max: 0,
      axisMin: 0,
      axisMax: 0,
    });

    const p6NoSession = store.playerCareerDetail({ playerId: 'p6' });
    assert.equal(p6NoSession.sessionsPlayed(), 0);
    assert.equal(p6NoSession.gamesPlayed(), 0);
    assert.equal(p6NoSession.totalBalance().value(), 0);
    assert.equal(p6NoSession.monthlyStats().isEmpty(), true);
    assert.equal(p6NoSession.monthlyStats().balanceRange(), null);
    assert.equal(p6NoSession.opponentStats().isEmpty(), true);

    // 2. MonthlyPlayerStatList.balanceRange の全パターン（正のみ・負のみ・単月最小<累積最小）検証
    const positiveOnlyMonths = new MonthlyPlayerStatList([
      new MonthlyPlayerStat({
        yearMonth: '2026-01',
        sessionsPlayed: 1,
        gamesPlayed: 1,
        averageRank: 1.0,
        totalPoints: 40,
        balance: 2000,
        cumulativeBalance: 2000,
      }),
      new MonthlyPlayerStat({
        yearMonth: '2026-02',
        sessionsPlayed: 1,
        gamesPlayed: 1,
        averageRank: 1.0,
        totalPoints: 60,
        balance: 3000,
        cumulativeBalance: 5000,
      }),
    ]);
    assert.deepEqual(positiveOnlyMonths.balanceRange(), {
      min: 2000,
      max: 5000,
      axisMin: 0,
      axisMax: 5000,
    });

    const negativeOnlyMonths = new MonthlyPlayerStatList([
      new MonthlyPlayerStat({
        yearMonth: '2026-01',
        sessionsPlayed: 1,
        gamesPlayed: 1,
        averageRank: 4.0,
        totalPoints: -30,
        balance: -1500,
        cumulativeBalance: -1500,
      }),
      new MonthlyPlayerStat({
        yearMonth: '2026-02',
        sessionsPlayed: 1,
        gamesPlayed: 1,
        averageRank: 4.0,
        totalPoints: -50,
        balance: -2500,
        cumulativeBalance: -4000,
      }),
    ]);
    assert.deepEqual(negativeOnlyMonths.balanceRange(), {
      min: -4000,
      max: -1500,
      axisMin: -4000,
      axisMax: 0,
    });

    const swingMonths = new MonthlyPlayerStatList([
      new MonthlyPlayerStat({
        yearMonth: '2026-01',
        sessionsPlayed: 1,
        gamesPlayed: 1,
        averageRank: 1.0,
        totalPoints: 60,
        balance: 3000,
        cumulativeBalance: 3000,
      }),
      new MonthlyPlayerStat({
        yearMonth: '2026-02',
        sessionsPlayed: 1,
        gamesPlayed: 1,
        averageRank: 4.0,
        totalPoints: -80,
        balance: -4000,
        cumulativeBalance: -1000,
      }),
    ]);
    assert.deepEqual(swingMonths.balanceRange(), {
      min: -4000,
      max: 3000,
      axisMin: -4000,
      axisMax: 3000,
    });

    // 3. OpponentStatList の4段階整列（対局数降順 → 収支降順 → スコア降順 → 台帳登録順昇順）の全4段隣接ペア検証
    const o1 = new OpponentStat({
      opponentId: 'opp-1',
      opponentName: '相手1',
      registrationIndex: 4,
      coGamesPlayed: 8,
      directPointDiff: -50,
      directChipDiff: -5,
      directBalanceDiff: -5000,
    });
    const o2 = new OpponentStat({
      opponentId: 'opp-2',
      opponentName: '相手2',
      registrationIndex: 3,
      coGamesPlayed: 5,
      directPointDiff: -10,
      directChipDiff: 20,
      directBalanceDiff: 3000,
    });
    const o3 = new OpponentStat({
      opponentId: 'opp-3',
      opponentName: '相手3',
      registrationIndex: 2,
      coGamesPlayed: 5,
      directPointDiff: 40,
      directChipDiff: -5,
      directBalanceDiff: 1000,
    });
    const o4 = new OpponentStat({
      opponentId: 'opp-4',
      opponentName: '相手4',
      registrationIndex: 0,
      coGamesPlayed: 5,
      directPointDiff: 20,
      directChipDiff: 0,
      directBalanceDiff: 1000,
    });
    const o5 = new OpponentStat({
      opponentId: 'opp-5',
      opponentName: '相手5',
      registrationIndex: 1,
      coGamesPlayed: 5,
      directPointDiff: 20,
      directChipDiff: 0,
      directBalanceDiff: 1000,
    });
    const oppList = new OpponentStatList([o5, o3, o4, o2, o1]);
    assert.deepEqual(
      [...oppList].map((o) => o.opponentId()),
      ['opp-1', 'opp-2', 'opp-3', 'opp-4', 'opp-5']
    );

    // 4. 異常系網羅（不在プレイヤーID・単月収支合計不一致・累積収支不連続・着順回数合計不一致・対局数0以下・不正年月）
    assert.throws(() => store.playerCareerDetail({ playerId: 'non-existent' }), /プレイヤーが存在しない/);
    assert.throws(() => store.playerCareerDetail({ playerId: '' }), /非空文字列または null/);
    assert.throws(() => store.playerCareerDetail(null), /オブジェクトである必要がある/);

    // 単月合計P合計と期間内合計Pの不一致エラー（RULE-00600-004 例外時挙動）
    assert.throws(() => swingMonths.validateTotalBalance(-500), /各月の単月合計Pの合計が期間内合計Pと一致しない/);
    assert.throws(
      () => new MonthlyPlayerStatList([...swingMonths], { expectedTotalBalance: 0 }),
      /各月の単月合計Pの合計が期間内合計Pと一致しない/
    );
    assert.throws(
      () =>
        new PlayerCareerDetail({
          playerId: 'p1',
          playerName: 'プレイヤー1',
          filteredSessionCount: 2,
          sessionsPlayed: 2,
          gamesPlayed: 2,
          averageRank: 2.5,
          totalPoints: -20,
          totalBalance: 9999,
          rankCounts: { first: 1, second: 0, third: 0, fourth: 1 },
          monthlyStats: swingMonths,
        }),
      /各月の単月合計Pの合計が期間内合計Pと一致しない/
    );

    // 先頭対象月からの累積合計P不連続エラー
    assert.throws(
      () =>
        new MonthlyPlayerStatList([
          new MonthlyPlayerStat({
            yearMonth: '2026-01',
            sessionsPlayed: 1,
            gamesPlayed: 0,
            totalPoints: 0,
            balance: 1000,
            cumulativeBalance: 1000,
          }),
          new MonthlyPlayerStat({
            yearMonth: '2026-02',
            sessionsPlayed: 1,
            gamesPlayed: 0,
            totalPoints: 0,
            balance: 500,
            cumulativeBalance: 1200,
          }),
        ]),
      /累積合計Pが先頭対象月からの単月合計P累計と一致しない/
    );

    // 年別集計（YearlyPlayerStat / YearlyPlayerStatList）・月別年別抽出（forYear）・PlayerCareerDetail年別整合検証 (RULE-00600-004)
    const y2025 = new YearlyPlayerStat({
      year: '2025',
      sessionsPlayed: 2,
      gamesPlayed: 4,
      averageRank: 2.25,
      totalPoints: 40,
      balance: 2000,
      cumulativeBalance: 2000,
    });
    const y2026 = new YearlyPlayerStat({
      year: '2026',
      sessionsPlayed: 1,
      gamesPlayed: 0,
      averageRank: null,
      totalPoints: 0,
      balance: -500,
      cumulativeBalance: 1500,
    });
    assert.equal(y2025.year(), '2025');
    assert.equal(y2025.sessionsPlayedTone('unsigned'), 'positive');
    assert.equal(y2025.formatGamesPlayed({ withUnit: true }), '4回');
    assert.equal(y2025.gamesPlayedTone('unsigned'), 'positive');
    assert.equal(y2025.averageRankText(), '2.25');
    assert.equal(y2025.averageRankTone('unsigned'), 'positive');
    assert.equal(y2026.gamesPlayedTone('unsigned'), 'zero');
    assert.equal(y2026.averageRankText(), '—');
    assert.equal(y2026.averageRankTone('unsigned'), 'zero');
    assert.ok(y2025.compareByYearAsc(y2026) < 0);
    assert.ok(y2026.compareByYearDesc(y2025) < 0);

    const yearlyList = new YearlyPlayerStatList([y2026, y2025], { expectedTotalBalance: 1500 });
    assert.equal(yearlyList.count(), 2);
    assert.equal(yearlyList.isEmpty(), false);
    assert.equal(yearlyList.at(0).year(), '2026');
    assert.equal(yearlyList.atAscending(0).year(), '2025');
    assert.equal(yearlyList.latestYear(), '2026');
    assert.equal(yearlyList.hasYear('2025'), true);
    assert.equal(yearlyList.hasYear('2024'), false);
    assert.equal(yearlyList.previousYearOf('2026'), '2025');
    assert.equal(yearlyList.previousYearOf('2025'), null);
    assert.equal(yearlyList.nextYearOf('2025'), '2026');
    assert.equal(yearlyList.nextYearOf('2026'), null);
    assert.equal(yearlyList.defaultGranularity(), 'yearly');
    assert.deepEqual(yearlyList.balanceRange(), { min: -500, max: 2000, axisMin: -500, axisMax: 2000 });
    assert.equal(new YearlyPlayerStatList([y2025]).defaultGranularity(), 'monthly');
    assert.equal(new YearlyPlayerStatList().defaultGranularity(), 'monthly');
    assert.equal(new YearlyPlayerStatList().latestYear(), null);
    assert.equal(new YearlyPlayerStatList().balanceRange(), null);

    // MonthlyPlayerStatList.forYear の選択年先頭月0起点累積再計算と異常系検証
    const multiYearMonths = new MonthlyPlayerStatList([
      new MonthlyPlayerStat({
        yearMonth: '2025-11',
        sessionsPlayed: 1,
        gamesPlayed: 2,
        averageRank: 2.0,
        totalPoints: 20,
        balance: 1000,
        cumulativeBalance: 1000,
      }),
      new MonthlyPlayerStat({
        yearMonth: '2025-12',
        sessionsPlayed: 1,
        gamesPlayed: 2,
        averageRank: 2.5,
        totalPoints: 20,
        balance: 1000,
        cumulativeBalance: 2000,
      }),
      new MonthlyPlayerStat({
        yearMonth: '2026-01',
        sessionsPlayed: 1,
        gamesPlayed: 0,
        averageRank: null,
        totalPoints: 0,
        balance: -500,
        cumulativeBalance: 1500,
      }),
    ]);
    assert.equal(multiYearMonths.at(0).year(), '2026');
    const y2026Months = multiYearMonths.forYear('2026', { expectedYearBalance: -500 });
    assert.equal(y2026Months.count(), 1);
    assert.equal(y2026Months.at(0).cumulativeBalance().value(), -500, '選択年先頭月から0起点で累積再計算される');
    assert.equal(y2026Months.totalBalance().value(), -500);
    assert.doesNotThrow(() => multiYearMonths.validateMatchesYearlyStats(yearlyList));

    // 年別・月別集計の異常系検証
    assert.throws(
      () => new YearlyPlayerStat({ year: '2025-01', sessionsPlayed: 1, gamesPlayed: 0, totalPoints: 0, balance: 0, cumulativeBalance: 0 }),
      /対局年は YYYY 形式である必要がある/
    );
    assert.throws(
      () => new YearlyPlayerStat({ year: '2025', sessionsPlayed: 1, gamesPlayed: 0, averageRank: 2.0, totalPoints: 0, balance: 0, cumulativeBalance: 0 }),
      /年内の対局数が0回のとき平均着順は指定できない/
    );
    assert.throws(
      () => new YearlyPlayerStat({ year: '2025', sessionsPlayed: 1, gamesPlayed: 1, averageRank: null, totalPoints: 10, balance: 0, cumulativeBalance: 0 }),
      /年内の対局数が1回以上のとき平均着順が必須である/
    );
    assert.throws(
      () => new YearlyPlayerStatList([y2025, y2025]),
      /年別集計の対局年が重複している/
    );
    assert.throws(
      () =>
        new YearlyPlayerStatList([
          y2025,
          new YearlyPlayerStat({
            year: '2026',
            sessionsPlayed: 1,
            gamesPlayed: 0,
            totalPoints: 0,
            balance: -500,
            cumulativeBalance: 9999,
          }),
        ]),
      /年別集計の累積合計Pが先頭対象年からの単年合計P累計と一致しない/
    );
    assert.throws(() => yearlyList.previousYearOf('2024'), /対象データに存在しない年が指定されている/);
    assert.throws(() => yearlyList.nextYearOf('2024'), /対象データに存在しない年が指定されている/);
    assert.throws(() => multiYearMonths.forYear('2026-01'), /対局年は YYYY 形式である必要がある/);
    assert.throws(
      () => multiYearMonths.forYear('2026', { expectedYearBalance: 9999 }),
      /各月の単月合計Pの合計が期間内合計Pと一致しない/
    );
    assert.throws(
      () =>
        multiYearMonths.validateMatchesYearlyStats(
          new YearlyPlayerStatList([
            new YearlyPlayerStat({
              year: '2025',
              sessionsPlayed: 2,
              gamesPlayed: 4,
              averageRank: 2.25,
              totalPoints: 40,
              balance: 2000,
              cumulativeBalance: 2000,
            }),
          ])
        ),
      /月別集計の対象年が年別集計に存在しない/
    );

    // 10年分（120か月分）データでの PlayerCareerDetail 年別・月別集計および年内0起点累積整合性
    const tenYearStore = new JanboStore({ storage: new MemoryStorage() });
    tenYearStore.initializeEmpty({ confirmed: true });
    const tp1 = tenYearStore.registerInitialSelfPlayer({ id: 'tp1', name: '十年選手A' });
    const tp2 = tenYearStore.addPlayer({ id: 'tp2', name: '十年選手B' });
    const tp3 = tenYearStore.addPlayer({ id: 'tp3', name: '十年選手C' });
    const tp4 = tenYearStore.addPlayer({ id: 'tp4', name: '十年選手D' });
    const tenYearRuleId = tenYearStore.rules().first().id();
    for (let y = 2017; y <= 2026; y += 1) {
      for (let m = 1; m <= 12; m += 1) {
        const ymStr = `${y}-${String(m).padStart(2, '0')}`;
        const sess = tenYearStore.createSession({
          id: `s-${ymStr}`,
          date: `${ymStr}-15`,
          ruleId: tenYearRuleId,
          playerIds: [tp1.id(), tp2.id(), tp3.id(), tp4.id()],
          rate: 50,
          chipPrice: 100,
        });
        const winScore = m % 2 === 0 ? 45000 : 15000;
        const secondScore = m % 2 === 0 ? 15000 : 45000;
        tenYearStore.addHalfGame(sess.id(), {
          id: `g-${ymStr}-1`,
          entries: [
            { playerId: tp1.id(), seatOrder: 0, rawScore: winScore },
            { playerId: tp2.id(), seatOrder: 1, rawScore: secondScore },
            { playerId: tp3.id(), seatOrder: 2, rawScore: 20000 },
            { playerId: tp4.id(), seatOrder: 3, rawScore: 20000 },
          ],
        });
      }
    }
    const tenYearDetail = tenYearStore.playerCareerDetail({ playerId: tp1.id(), period: 'all' });
    assert.equal(tenYearDetail.yearlyStats().count(), 10);
    assert.equal(tenYearDetail.defaultTrendGranularity(), 'yearly');
    assert.equal(tenYearDetail.yearlyStats().latestYear(), '2026');
    assert.equal(tenYearDetail.yearlyStats().atAscending(0).year(), '2017');
    assert.equal(tenYearDetail.yearlyStats().atAscending(9).year(), '2026');
    assert.equal(tenYearDetail.monthlyStats().count(), 120);
    const tenYear2021Months = tenYearDetail.monthlyStatsForYear('2021');
    assert.equal(tenYear2021Months.count(), 12);
    assert.equal(
      tenYear2021Months.totalBalance().equals(tenYearDetail.yearlyStats().findByYear('2021').balance()),
      true
    );
    assert.equal(
      tenYear2021Months.atAscending(0).cumulativeBalance().equals(tenYear2021Months.atAscending(0).balance()),
      true,
      '選択年先頭月の累積合計Pは0起点（単月合計Pと一致）になる'
    );
    assert.throws(() => tenYearDetail.monthlyStatsForYear('2016'), /対象データに存在しない年が指定されている/);

    // 1着〜4着獲得回数合計と対局数の不一致エラー（RULE-00600-003 例外時挙動）
    assert.throws(
      () =>
        new PlayerCareerDetail({
          playerId: 'p1',
          playerName: 'プレイヤー1',
          sessionsPlayed: 0,
          gamesPlayed: 3,
          averageRank: 2.0,
          rankCounts: { first: 1, second: 1, third: 0, fourth: 0 },
        }),
      /獲得回数合計が参加半荘数と一致しない/
    );

    // 対戦相手別成績の対局数0回以下エラー（RULE-00700-001 例外時挙動）
    assert.throws(
      () =>
        new OpponentStat({
          opponentId: 'p2',
          opponentName: 'プレイヤー2',
          registrationIndex: 1,
          coGamesPlayed: 0,
          directPointDiff: 0,
          directChipDiff: 0,
          directBalanceDiff: 0,
        }),
      /対局数は1以上の整数である必要がある/
    );

    // 月別集計の不正年月・0回時の不整合エラー（RULE-00600-004 例外時挙動）
    assert.throws(
      () =>
        new MonthlyPlayerStat({
          yearMonth: '2026-13',
          sessionsPlayed: 1,
          gamesPlayed: 0,
          totalPoints: 0,
          balance: 0,
          cumulativeBalance: 0,
        }),
      /実在する日付ではない/
    );
    assert.throws(
      () =>
        new MonthlyPlayerStat({
          yearMonth: '2026/04',
          sessionsPlayed: 1,
          gamesPlayed: 0,
          totalPoints: 0,
          balance: 0,
          cumulativeBalance: 0,
        }),
      /YYYY-MM 形式/
    );
    assert.throws(
      () =>
        new MonthlyPlayerStat({
          yearMonth: '2026-04',
          sessionsPlayed: 1,
          gamesPlayed: 0,
          averageRank: 2.0,
          totalPoints: 0,
          balance: 0,
          cumulativeBalance: 0,
        }),
      /0回のとき平均着順は指定できない/
    );

    // RankCounts.shareRateOf の0回エラーと順位範囲外エラー
    assert.throws(() => new RankCounts().shareRateOf(1), /1以上の整数/);
    assert.throws(
      () => new RankCounts({ first: 1, second: 0, third: 0, fourth: 0 }).shareRateOf(5),
      /1〜4の整数/
    );
  });

  it('ドメイン小粒・一覧・通算集計クラスの境界値・不正型入力検証・複数月昇順降順・ルール更新同期を網羅検証する', () => {
    // 1. GameDate: 同値判定の偽側境界・紀元1年1月の先月下限エラー・期間オプション型検証・isWithinRange直接境界
    const gdA = new GameDate('2026-04-05');
    const gdB = new GameDate('2026-04-20');
    assert.equal(gdA.equals(gdB), false);
    assert.equal(gdA.equals('2026-04-05'), false);
    assert.equal(gdA.equals(null), false);

    const yearOneJan = new GameDate('0001-01-15');
    assert.equal(yearOneJan.toIsoString(), '0001-01-15');
    assert.throws(() => yearOneJan.resolvePeriodRange({ period: 'lastMonth' }), /先月の年が許容範囲外である/);
    for (const badOpt of [null, 123, 'all', []]) {
      assert.throws(() => gdA.resolvePeriodRange(badOpt), /期間条件オプションはオブジェクトである必要がある/);
    }
    assert.throws(() => gdA.isWithinRange('2026-04-01', null), /開始日は GameDate インスタンスまたは null/);
    assert.throws(() => gdA.isWithinRange(null, '2026-04-30'), /終了日は GameDate インスタンスまたは null/);
    assert.throws(() => gdA.isWithinRange(gdB, gdA), /開始日が終了日より後/);
    assert.equal(gdA.isWithinRange(gdA, gdA), true);
    assert.equal(gdA.isWithinRange(gdB, null), false);
    assert.equal(gdA.isWithinRange(null, new GameDate('2026-04-04')), false);
    assert.equal(gdA.isWithinRange(), true);

    // 2. JanboStore & GameSessionList: ストレージ検証・firstOrNull・ルール更新時の精算完了同期・未承認インポート・絞り込み不正型
    assert.throws(
      () => new JanboStore({ storage: { getItem: () => null } }),
      /getItem および setItem メソッドを持つ必要がある/
    );
    assert.throws(
      () => new JanboStore({ storage: { setItem: () => {} } }),
      /getItem および setItem メソッドを持つ必要がある/
    );
    assert.throws(() => new JanboStore({ storageKey: '   ' }), /ストレージキーは非空文字列である必要がある/);
    assert.throws(() => new JanboStore({ storageKey: 123 }), /ストレージキーは非空文字列である必要がある/);

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    assert.equal(store.currentSession(), null);
    assert.equal(store.sessions().firstOrNull(), null);
    assert.throws(() => store.createSession(null), /対局セッション作成パラメータが必須である/);
    assert.throws(() => store.createSession(123), /対局セッション作成パラメータが必須である/);

    const customRule1 = store.addRule({
      id: 'rule-c1',
      name: 'カスタム1',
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
    const customRule2 = store.addRule({
      id: 'rule-c2',
      name: 'カスタム2',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [20, 10, -10, -20],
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
    assert.equal(customRule1.isPreset(), false);
    assert.equal(customRule2.isPreset(), false);

    store.createSession({
      id: 'sc1',
      date: '2026-04-10',
      ruleId: 'rule-c1',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.addHalfGame('sc1', {
      id: 'sc1-g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    store.createSession({
      id: 's13',
      date: '2026-04-11',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.addHalfGame('s13', {
      id: 's13-g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    store.createSession({
      id: 'sc2-empty',
      date: '2026-04-12',
      ruleId: 'rule-c2',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });

    assert.equal(store.sessions().firstOrNull().id(), 'sc1');
    assert.equal(store.sessions().hasGamesUsingRule('rule-c1'), true);
    assert.equal(store.sessions().hasGamesUsingRule('rule-c2'), false);

    // 他ルールに半荘登録済みセッションが存在しても、半荘0件のカスタム2は持ち点変更が可能
    const updatedC2 = store.updateRule('rule-c2', {
      ...customRule2.toRecord(),
      startPoints: 30000,
      returnPoints: 30000,
    });
    assert.equal(updatedC2.startPoints().value(), 30000);

    // sc1 と s13 の双方で送金明細を精算完了にした後、rule-c1 のウマのみ変更すると sc1 だけ完了状態がクリアされ s13 は維持される
    const sc1TransferBefore = store.settleSession('sc1').transferAt(0);
    const s13TransferBefore = store.settleSession('s13').transferAt(0);
    assert.equal(
      store.toggleTransferSettled('sc1', sc1TransferBefore.fromPlayerId(), sc1TransferBefore.toPlayerId()),
      true
    );
    assert.equal(
      store.toggleTransferSettled('s13', s13TransferBefore.fromPlayerId(), s13TransferBefore.toPlayerId()),
      true
    );
    store.updateRule('rule-c1', {
      ...customRule1.toRecord(),
      uma: [40, 20, -20, -40],
    });
    assert.equal(store.settleSession('sc1').transferAt(0).isSettled(), false);
    assert.equal(store.settleSession('s13').transferAt(0).isSettled(), true);

    // 非選択セッション削除時は選択中IDを維持し、選択中セッション削除時は残存先頭セッションへ切り替わる
    assert.equal(store.currentSessionId(), 'sc2-empty');
    store.removeSession('s13');
    assert.equal(store.currentSessionId(), 'sc2-empty');
    store.removeSession('sc2-empty');
    assert.equal(store.currentSessionId(), 'sc1');

    // confirmed 省略（既定 false）の importJson は検証のみ行い既存データを上書きしない
    const backupJson = store.exportJson();
    store.addPlayer({ id: 'p-temp', name: '一時メンバー' });
    const dryImport = store.importJson(backupJson);
    assert.deepEqual(dryImport, { validated: true, restored: false });
    assert.equal(store.players().has('p-temp'), true);

    const catalog = { rules: store.rules(), players: store.players() };
    for (const badCriteria of [null, 123, 'all', []]) {
      assert.throws(() => store.sessions().filter(badCriteria, catalog), /絞り込み条件はオブジェクトである必要がある/);
    }
    for (const badCatalog of [null, 123, 'cat', []]) {
      assert.throws(
        () => store.sessions().filter({}, badCatalog),
        /絞り込み検証用の台帳指定はオブジェクトである必要がある/
      );
    }
    assert.equal(store.filterSessions({ ruleId: '' }).count(), 1);
    assert.throws(() => store.filterSessions({ ruleId: 123 }), /計算ルールIDが不正である/);
    assert.throws(() => store.filterSessions({ participantIds: [123] }), /同卓参加メンバーIDが不正である/);
    assert.throws(() => store.playerCareerDetail(123), /プレイヤー通算詳細の集計条件はオブジェクトである必要がある/);
    assert.throws(() => store.playerCareerDetail([]), /プレイヤー通算詳細の集計条件はオブジェクトである必要がある/);
    assert.throws(() => store.playerCareerDetail({ playerId: '   ' }), /表示対象のプレイヤーIDは非空文字列または null/);
    assert.throws(() => store.playerCareerDetail({ playerId: 123 }), /表示対象のプレイヤーIDは非空文字列または null/);

    // 3. PercentageRate & RankCounts: 非整数・安全整数上限超過・エラー文言内数値・addRank全順位
    assert.throws(() => new PercentageRate({ numerator: 1, denominator: 1.5 }), /分母は1以上の整数である必要がある/);
    assert.throws(() => new PercentageRate({ numerator: 1, denominator: '4' }), /分母は1以上の整数である必要がある/);
    assert.throws(
      () => new PercentageRate({ numerator: 0, denominator: Number.MAX_SAFE_INTEGER }),
      /整数演算が安全範囲を超過している/
    );
    assert.throws(
      () => new PercentageRate({ numerator: 5_000_000_000_000, denominator: 10_000_000_000_000 }),
      /整数演算が安全範囲を超過している/
    );
    assert.throws(() => new PercentageRate(50, 123), /百分率の生成オプションはオブジェクトである必要がある/);
    assert.throws(() => new PercentageRate(50, []), /百分率の生成オプションはオブジェクトである必要がある/);
    assert.throws(() => new PercentageRate('50'), /百分率の値が不正である/);
    assert.throws(() => new PercentageRate(Infinity), /百分率の値が不正である/);
    assert.throws(() => new PercentageRate(100.1), /許容範囲外である: 100\.1%/);
    assert.throws(() => new PercentageRate(-0.1), /許容範囲外である: -0\.1%/);
    assert.throws(() => new PercentageRate(50).format(123), /百分率の書式オプションはオブジェクトである必要がある/);
    assert.throws(() => new PercentageRate(50).format([]), /百分率の書式オプションはオブジェクトである必要がある/);

    for (const badRc of [null, 123, []]) {
      assert.throws(() => new RankCounts(badRc), /着順獲得回数の定義はオブジェクトである必要がある/);
    }
    assert.throws(() => new RankCounts({ first: 1.5 }), /0以上の整数である必要がある/);
    assert.throws(() => new RankCounts({ second: '1' }), /0以上の整数である必要がある/);
    assert.throws(
      () => new RankCounts({ first: Number.MAX_SAFE_INTEGER, second: 1 }),
      /着順獲得回数の合計が安全な整数範囲を超過している/
    );
    const rcBuilt = new RankCounts().addRank(1).addRank(2).addRank(3).addRank(4);
    assert.equal(rcBuilt.equals(new RankCounts({ first: 1, second: 1, third: 1, fourth: 1 })), true);
    assert.throws(() => rcBuilt.validateTotalGames(1.5), /参加半荘数は0以上の整数である必要がある/);
    assert.throws(() => rcBuilt.validateTotalGames(-1), /参加半荘数は0以上の整数である必要がある/);
    assert.throws(() => rcBuilt.validateTotalGames('4'), /参加半荘数は0以上の整数である必要がある/);
    assert.throws(() => rcBuilt.shareRateOf(1, 3), /獲得回数合計が参加半荘数と一致しない/);

    // 4. MonthlyPlayerStat & MonthlyPlayerStatList: 境界値・非整数・トーン異常系・昇順/降順インデックス・findByYearMonth
    for (const badMp of [null, 123, []]) {
      assert.throws(() => new MonthlyPlayerStat(badMp), /月別集計の定義はオブジェクトである必要がある/);
    }
    assert.throws(
      () =>
        new MonthlyPlayerStat({
          yearMonth: 202604,
          sessionsPlayed: 1,
          gamesPlayed: 0,
          totalPoints: 0,
          balance: 0,
          cumulativeBalance: 0,
        }),
      /YYYY-MM 形式である必要がある/
    );
    for (const badSess of [1.5, 0, '1']) {
      assert.throws(
        () =>
          new MonthlyPlayerStat({
            yearMonth: '2026-04',
            sessionsPlayed: badSess,
            gamesPlayed: 0,
            totalPoints: 0,
            balance: 0,
            cumulativeBalance: 0,
          }),
        /月別集計の参加対局数は1以上の整数である必要がある/
      );
    }
    for (const badGames of [1.5, -1, '0']) {
      assert.throws(
        () =>
          new MonthlyPlayerStat({
            yearMonth: '2026-04',
            sessionsPlayed: 1,
            gamesPlayed: badGames,
            totalPoints: 0,
            balance: 0,
            cumulativeBalance: 0,
          }),
        /月別集計の対局数は0以上の整数である必要がある/
      );
    }
    assert.throws(
      () =>
        new MonthlyPlayerStat({
          yearMonth: '2026-04',
          sessionsPlayed: 1,
          gamesPlayed: 0,
          totalPoints: 5,
          balance: 0,
          cumulativeBalance: 0,
        }),
      /0回のとき総スコアは0である必要がある/
    );
    assert.throws(
      () =>
        new MonthlyPlayerStat({
          yearMonth: '2026-04',
          sessionsPlayed: 1,
          gamesPlayed: 1,
          averageRank: null,
          totalPoints: 0,
          balance: 0,
          cumulativeBalance: 0,
        }),
      /1回以上のとき平均着順が必須である/
    );
    const mpMar = new MonthlyPlayerStat({
      yearMonth: '2026-03',
      sessionsPlayed: 1,
      gamesPlayed: 0,
      totalPoints: 0,
      balance: -500,
      cumulativeBalance: -500,
    });
    const mpApr = new MonthlyPlayerStat({
      yearMonth: '2026-04',
      sessionsPlayed: 1,
      gamesPlayed: 2,
      averageRank: 2.0,
      totalPoints: 10,
      balance: 500,
      cumulativeBalance: 0,
    });
    assert.equal(mpApr.formatGamesPlayed(), '2');
    assert.equal(mpApr.formatGamesPlayed({ withUnit: true }), '2回');
    assert.throws(() => mpApr.formatGamesPlayed(null), /オブジェクトである必要がある/);
    assert.throws(() => mpApr.formatGamesPlayed({ withUnit: 'yes' }), /真偽値である必要がある/);
    assert.throws(() => mpApr.sessionsPlayedTone('signed'), /非損益項目/);
    assert.throws(() => mpApr.sessionsPlayedTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => mpApr.gamesPlayedTone('signed'), /非損益項目/);
    assert.throws(() => mpApr.gamesPlayedTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => mpApr.averageRankTone('signed'), /非損益項目/);
    assert.throws(() => mpApr.averageRankTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => mpApr.compareByYearMonthDesc({}), /MonthlyPlayerStat インスタンス/);
    assert.throws(() => mpApr.compareByYearMonthAsc({}), /MonthlyPlayerStat インスタンス/);

    assert.throws(() => new MonthlyPlayerStatList('bad'), /配列である必要がある/);
    assert.throws(() => new MonthlyPlayerStatList([], null), /生成オプションはオブジェクトである必要がある/);
    assert.throws(() => new MonthlyPlayerStatList([{}]), /MonthlyPlayerStat インスタンス/);
    assert.throws(() => new MonthlyPlayerStatList([mpMar, mpMar]), /対局年月が重複している/);

    const mpList = new MonthlyPlayerStatList([mpMar, mpApr]);
    for (const badIdx of [0.5, -1, 2, '0']) {
      assert.throws(() => mpList.at(badIdx), /月別集計インデックスが範囲外である/);
      assert.throws(() => mpList.atAscending(badIdx), /月別集計の昇順インデックスが範囲外である/);
    }
    assert.equal(mpList.findByYearMonth(null), null);
    assert.equal(mpList.findByYearMonth(123), null);
    assert.equal(mpList.findByYearMonth('   '), null);

    // 5. OpponentStat & OpponentStatList: 書式・トーン・境界値・非整数検証・findByOpponentId
    for (const badOpp of [null, 123, []]) {
      assert.throws(() => new OpponentStat(badOpp), /対戦相手別成績の定義はオブジェクトである必要がある/);
    }
    const baseOppParams = {
      opponentId: 'p2',
      opponentName: '佐藤',
      registrationIndex: 1,
      coGamesPlayed: 4,
      directPointDiff: -15.5,
      directChipDiff: -3,
      directBalanceDiff: -1375,
    };
    const validOpp = new OpponentStat(baseOppParams);
    assert.equal(validOpp.formatCoGamesPlayed(), '4');
    assert.equal(validOpp.formatCoGamesPlayed({ withUnit: true }), '4回');
    assert.equal(validOpp.formatDirectPointDiff(), '-15.5pt');
    assert.equal(validOpp.formatDirectPointDiff({ withUnit: false }), '-15.5');
    assert.equal(validOpp.directPointDiffTone('signed'), 'negative');
    assert.equal(validOpp.formatDirectChipDiff(), '-3枚');
    assert.equal(validOpp.formatDirectChipDiff({ withUnit: false }), '-3');
    assert.equal(validOpp.directChipDiffTone('signed'), 'negative');
    assert.equal(validOpp.formatDirectBalanceDiff(), '-1,375P');
    assert.equal(validOpp.formatDirectBalanceDiff({ withUnit: false }), '-1,375');
    assert.equal(validOpp.directBalanceDiffTone('signed'), 'negative');

    const zeroChipOpp = new OpponentStat({ ...baseOppParams, opponentId: 'p3', registrationIndex: 2, directChipDiff: -0 });
    assert.equal(Object.is(zeroChipOpp.directChipDiff(), -0), false);
    assert.equal(zeroChipOpp.formatDirectChipDiff(), '0枚');
    assert.equal(zeroChipOpp.directChipDiffTone('signed'), 'zero');

    assert.throws(() => validOpp.coGamesPlayedTone('signed'), /非損益項目/);
    assert.throws(() => validOpp.coGamesPlayedTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => validOpp.directChipDiffTone('unknown'), /未定義の表示区分値/);
    for (const badFmtOpt of [null, 123, []]) {
      assert.throws(() => validOpp.formatCoGamesPlayed(badFmtOpt), /対局数の書式オプションはオブジェクトである必要がある/);
      assert.throws(() => validOpp.formatDirectPointDiff(badFmtOpt), /スコア差の書式オプションはオブジェクトである必要がある/);
      assert.throws(() => validOpp.formatDirectChipDiff(badFmtOpt), /チップ差の書式オプションはオブジェクトである必要がある/);
      assert.throws(() => validOpp.formatDirectBalanceDiff(badFmtOpt), /合計P差の書式オプションはオブジェクトである必要がある/);
    }
    assert.throws(() => validOpp.formatCoGamesPlayed({ withUnit: 'yes' }), /withUnit オプションは真偽値である必要がある/);
    assert.throws(() => validOpp.formatDirectPointDiff({ withUnit: 'yes' }), /withUnit オプションは真偽値である必要がある/);
    assert.throws(() => validOpp.formatDirectChipDiff({ withUnit: 'yes' }), /withUnit オプションは真偽値である必要がある/);
    assert.throws(() => validOpp.formatDirectBalanceDiff({ withUnit: 'yes' }), /withUnit オプションは真偽値である必要がある/);
    assert.throws(() => validOpp.compareForDisplay({}), /OpponentStat インスタンス/);

    for (const badId of ['   ', 123]) {
      assert.throws(
        () => new OpponentStat({ ...baseOppParams, opponentId: badId }),
        /対戦相手のプレイヤーIDは非空文字列である必要がある/
      );
    }
    for (const badName of ['   ', 123]) {
      assert.throws(
        () => new OpponentStat({ ...baseOppParams, opponentName: badName }),
        /対戦相手のプレイヤー名は非空文字列である必要がある/
      );
    }
    for (const badReg of [1.5, -1, '1']) {
      assert.throws(
        () => new OpponentStat({ ...baseOppParams, registrationIndex: badReg }),
        /台帳登録順インデックスは0以上の整数である必要がある/
      );
    }
    for (const badCo of [1.5, 0, -1, '4']) {
      assert.throws(
        () => new OpponentStat({ ...baseOppParams, coGamesPlayed: badCo }),
        /対局数は1以上の整数である必要がある/
      );
    }
    for (const badChip of [1.5, NaN, '3']) {
      assert.throws(
        () => new OpponentStat({ ...baseOppParams, directChipDiff: badChip }),
        /チップ差は1枚単位の整数である必要がある/
      );
    }

    assert.throws(() => new OpponentStatList('bad'), /配列である必要がある/);
    assert.throws(() => new OpponentStatList([{}]), /OpponentStat インスタンス/);
    assert.throws(() => new OpponentStatList([validOpp, validOpp]), /相手プレイヤーIDが重複している/);
    assert.throws(
      () => new OpponentStatList([validOpp, new OpponentStat({ ...baseOppParams, opponentId: 'p9', registrationIndex: 1 })]),
      /台帳登録順インデックスが重複している/
    );
    const validOppList = new OpponentStatList([zeroChipOpp, validOpp]);
    for (const badIdx of [0.5, -1, 2, '0']) {
      assert.throws(() => validOppList.at(badIdx), /対戦相手別同卓成績インデックスが範囲外である/);
    }
    assert.equal(validOppList.findByOpponentId(null), null);
    assert.equal(validOppList.findByOpponentId(123), null);
    assert.equal(validOppList.findByOpponentId('   '), null);

    // 6. PlayerCareerDetail: 直接生成時の境界・型検証と負の総チップ書式トーン
    const negChipSummary = new PlayerCareerDetail({
      playerId: 'p1',
      playerName: '田中',
      totalChips: -5,
    });
    assert.equal(negChipSummary.isSelf(), false);
    assert.equal(negChipSummary.formatTotalChips(), '-5枚');
    assert.equal(negChipSummary.totalChipsTone('signed'), 'negative');
    assert.throws(() => negChipSummary.formatGamesPlayed(null), /対局数の書式オプションはオブジェクトである必要がある/);
    assert.throws(() => negChipSummary.formatGamesPlayed({ withUnit: 'yes' }), /withUnit オプションは真偽値である必要がある/);
    assert.throws(() => negChipSummary.gamesPlayedTone('signed'), /非損益項目/);
    assert.throws(() => negChipSummary.gamesPlayedTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => negChipSummary.totalChipsTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => negChipSummary.formatTotalChips(null), /総チップの書式オプションはオブジェクトである必要がある/);
    assert.throws(() => negChipSummary.formatTotalChips({ withUnit: 'yes' }), /withUnit オプションは真偽値である必要がある/);

    for (const badCd of [null, 123, []]) {
      assert.throws(
        () => new PlayerCareerDetail(badCd),
        /プレイヤー通算詳細の生成パラメータはオブジェクトである必要がある/
      );
    }
    for (const badPid of ['   ', 123]) {
      assert.throws(
        () =>
          new PlayerCareerDetail({
            playerId: badPid,
            sessions: store.sessions(),
            players: store.players(),
            rules: store.rules(),
          }),
        /表示対象のプレイヤーIDは非空文字列である必要がある/
      );
      assert.throws(
        () => new PlayerCareerDetail({ playerId: badPid, playerName: '田中' }),
        /表示対象のプレイヤーIDは非空文字列である必要がある/
      );
    }
    for (const badPname of ['   ', 123]) {
      assert.throws(
        () => new PlayerCareerDetail({ playerId: 'p1', playerName: badPname }),
        /表示対象のプレイヤー名は非空文字列である必要がある/
      );
    }
    assert.throws(
      () => new PlayerCareerDetail({ playerId: 'p1', playerName: '田中', isSelf: 'yes' }),
      /自分プレイヤー該当区分は真偽値である必要がある/
    );
    for (const badFc of [1.5, -1, '0']) {
      assert.throws(
        () => new PlayerCareerDetail({ playerId: 'p1', playerName: '田中', filteredSessionCount: badFc }),
        /対象対局セッション総数は0以上の整数である必要がある/
      );
    }
    for (const badSp of [1.5, -1, '0', 3]) {
      assert.throws(
        () =>
          new PlayerCareerDetail({
            playerId: 'p1',
            playerName: '田中',
            filteredSessionCount: 2,
            sessionsPlayed: badSp,
          }),
        /参加対局数が不正である/
      );
    }
    assert.throws(
      () =>
        new PlayerCareerDetail({
          playerId: 'p1',
          playerName: '田中',
          sessionsPlayed: 0,
          monthlyStats: new MonthlyPlayerStatList([
            new MonthlyPlayerStat({
              yearMonth: '2026-04',
              sessionsPlayed: 1,
              gamesPlayed: 0,
              totalPoints: 0,
              balance: 0,
              cumulativeBalance: 0,
            }),
          ]),
        }),
      /参加対局数が0件のとき月別集計は空である必要がある/
    );
    assert.throws(
      () =>
        new PlayerCareerDetail({
          playerId: 'p2',
          playerName: '佐藤',
          opponentStats: new OpponentStatList([validOpp]),
        }),
      /表示対象プレイヤー自身が対戦相手別成績に含まれている/
    );
  });
});

describe('対局入力方式（素点入力 / ポイント入力）ドメインルール (RULE-CMN-001/002, RULE-00100-001/002/004/005/008/013, RULE-00400-006, RULE-00600-001/003)', () => {
  it('PointValue の 0.1pt 入力文字列パース・正規化・toInputString・不正値拒否を検証する', () => {
    assert.equal(new PointValue('45', { unit: 'input' }).value(), 45);
    assert.equal(new PointValue('-12.5', { unit: 'input' }).value(), -12.5);
    assert.equal(new PointValue('10.0', { unit: 'input' }).toInputString(), '10');
    assert.equal(new PointValue('-12.5', { unit: 'input' }).toInputString(), '-12.5');
    assert.equal(new PointValue('0', { unit: 'input' }).toInputString(), '0');
    const negZero = new PointValue('-0.0', { unit: 'input' });
    assert.equal(Object.is(negZero.value(), -0), false);
    assert.equal(negZero.value(), 0);
    assert.equal(negZero.toInputString(), '0');

    for (const bad of ['', '-', '.', '12.', '.5', '1.25', '+10', 'abc', 10, null]) {
      assert.throws(() => new PointValue(bad, { unit: 'input' }), /0\.1pt単位入力が不正/);
    }
  });

  it('HalfGameEntry・HalfGame のポイント直接入力明細の排他制約・合計0pt検証・同点折半着順算出を検証する', () => {
    assert.throws(
      () => new HalfGameEntry({ playerId: 'p1', seatOrder: 0, rawScore: 25000, directPoint: 10 }),
      /いずれか一方のみ/
    );
    assert.throws(
      () => new HalfGameEntry({ playerId: 'p1', seatOrder: 0 }),
      /いずれか一方のみ/
    );
    assert.throws(
      () => new HalfGameEntry({ playerId: 'p1', seatOrder: 0, directPoint: -30, bustedBy: 'p2' }),
      /飛ばし相手は指定できない/
    );
    assert.throws(
      () => new HalfGameEntry({ playerId: 'p1', seatOrder: 0, directPoint: -30, yakitori: true }),
      /焼き鳥は指定できない/
    );

    const pointEntry = new HalfGameEntry({ playerId: 'p1', seatOrder: 0, directPoint: 42.3 });
    assert.equal(pointEntry.isPointEntry(), true);
    assert.equal(pointEntry.rawScore(), null);
    assert.equal(pointEntry.directPoint().value(), 42.3);
    assert.equal(pointEntry.isBusted(null), false);
    assert.deepEqual(pointEntry.toRecord('g1'), {
      halfGameId: 'g1',
      playerId: 'p1',
      seatOrder: 0,
      rawScore: null,
      directPoint: 42.3,
      bustedBy: null,
      yakitori: false,
    });

    assert.throws(
      () =>
        new HalfGame({
          id: 'g-mix',
          gameNumber: 1,
          entries: [
            { playerId: 'p1', seatOrder: 0, directPoint: 10 },
            { playerId: 'p2', seatOrder: 1, rawScore: 25000 },
            { playerId: 'p3', seatOrder: 2, directPoint: -5 },
            { playerId: 'p4', seatOrder: 3, directPoint: -5 },
          ],
        }),
      /混在している/
    );

    // 2人同点トップ（+20.5, +20.5, -10.5, -30.5）→ 1着タイ（実効1.5）・3着・4着、合計0.0pt、isBusted=false
    const gameTie = new HalfGame({
      id: 'g-pt-1',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, directPoint: 20.5 },
        { playerId: 'p2', seatOrder: 1, directPoint: -30.5 },
        { playerId: 'p3', seatOrder: 2, directPoint: 20.5 },
        { playerId: 'p4', seatOrder: 3, directPoint: -10.5 },
      ],
    });
    assert.equal(gameTie.isPointGame(), true);
    const calc = gameTie.calculate(null);
    assert.equal(calc.rawSum, null);
    assert.equal(calc.expectedSum, null);
    assert.equal(calc.pointSum.value(), 0);
    assert.equal(calc.entryResultFor('p1').rank, 1);
    assert.equal(calc.entryResultFor('p1').effectiveRank.value(), 1.5);
    assert.equal(calc.entryResultFor('p1').totalPoint.value(), 20.5);
    assert.equal(calc.entryResultFor('p1').rawScore, null);
    assert.equal(calc.entryResultFor('p1').isBusted, false);
    assert.equal(calc.entryResultFor('p3').rank, 1);
    assert.equal(calc.entryResultFor('p3').effectiveRank.value(), 1.5);
    assert.equal(calc.entryResultFor('p4').rank, 3);
    assert.equal(calc.entryResultFor('p4').effectiveRank.value(), 3);
    assert.equal(calc.entryResultFor('p2').rank, 4);
    assert.equal(calc.entryResultFor('p2').effectiveRank.value(), 4);

    // 合計不一致・計算ルール誤指定はエラー停止
    const badSumGame = new HalfGame({
      id: 'g-pt-bad',
      gameNumber: 1,
      entries: [
        { playerId: 'p1', seatOrder: 0, directPoint: 10 },
        { playerId: 'p2', seatOrder: 1, directPoint: 0 },
        { playerId: 'p3', seatOrder: 2, directPoint: -5 },
        { playerId: 'p4', seatOrder: 3, directPoint: -4 },
      ],
    });
    assert.throws(() => badSumGame.calculate(null), /ポイント合計が0ptと一致しない/);

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    assert.throws(() => gameTie.calculate(store.rules().first()), /ポイント入力の半荘に計算ルールは指定できない/);
  });

  it('GameSession・JanboStore のポイント入力セッション作成・0半荘切替・半荘登録後切替禁止・自動計算・精算・通算成績・JSON互換復元を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);
    store.setSelfPlayer('p1');

    // カスタムルールを追加して素点入力セッションを作成後、ポイント入力セッションを作成
    store.addRule({
      id: 'rule-custom-pt-test',
      name: 'テスト用ルール',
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
      id: 's-raw-1',
      date: '2026-06-01',
      inputMode: 'raw',
      ruleId: 'rule-mleague',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.addHalfGame('s-raw-1', {
      id: 'g-raw-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });

    // ポイント入力セッション作成時に非nullルールIDや未知inputMode・明示nullは拒否
    assert.throws(
      () =>
        store.createSession({
          id: 's-bad-mode',
          date: '2026-06-02',
          inputMode: 'unknown',
          ruleId: null,
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /未定義の入力方式/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 's-null-mode',
          date: '2026-06-02',
          inputMode: null,
          ruleId: null,
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /未定義の入力方式/
    );
    assert.throws(
      () =>
        store.updateSessionSettings('s-raw-1', {
          date: '2026-06-01',
          memo: '',
          inputMode: null,
          ruleId: 'rule-mleague',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
        }),
      /未定義の入力方式/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 's-bad-rule',
          date: '2026-06-02',
          inputMode: 'point',
          ruleId: 'rule-mleague',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 200,
        }),
      /計算ルールIDは指定できない/
    );

    const ptSession = store.createSession({
      id: 's-pt-1',
      date: '2026-06-05',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 100,
      chipPrice: 500,
    });
    assert.equal(ptSession.inputMode(), 'point');
    assert.equal(ptSession.isPointInput(), true);
    assert.equal(ptSession.ruleId(), null);
    assert.equal(ptSession.resolveRule(store.rules()), null);
    assert.equal(ptSession.canChangeInputMode(), true);

    // 直近対局がポイント入力のとき、新規対局ドラフトは inputMode='point' かつ計算ルール初期候補は最新素点対局の rule-mleague を引き継ぐ
    const nextDraft = store.createDefaultSessionDraft(new Date(2026, 5, 6));
    assert.equal(nextDraft.inputMode, 'point');
    assert.equal(nextDraft.ruleId, 'rule-mleague');
    assert.equal(store.defaultRuleIdForRawInput(), 'rule-mleague');

    // ポイント入力セッションはカスタムルールを参照しないため削除を阻害しない
    assert.equal(store.sessions().isRuleReferenced('rule-custom-pt-test'), false);
    store.removeRule('rule-custom-pt-test');

    // 0半荘の間はポイント入力 ⇔ 素点入力の相互切替が可能
    store.updateSessionSettings('s-pt-1', {
      date: '2026-06-05',
      memo: '切替テスト',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    });
    assert.equal(ptSession.inputMode(), 'raw');
    assert.equal(ptSession.ruleId(), 'rule-one-three');

    store.updateSessionSettings('s-pt-1', {
      date: '2026-06-05',
      memo: 'ポイント復帰',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    });
    assert.equal(ptSession.inputMode(), 'point');
    assert.equal(ptSession.ruleId(), null);

    // 3人入力時点の4人目自動計算（0.1pt精度）とフォーカス移動自動補完
    const draftCalc = ptSession.recalculatePointInlineDraft([
      { playerId: 'p1', pointInput: '42.3', manuallyEdited: true },
      { playerId: 'p2', pointInput: '15.7', manuallyEdited: true },
      { playerId: 'p3', pointInput: '-20.5', manuallyEdited: true },
      { playerId: 'p4', pointInput: null, manuallyEdited: false },
    ]);
    assert.equal(draftCalc.isReady, true);
    assert.equal(draftCalc.entries[3].pointInput, '-37.5');
    assert.equal(draftCalc.entries[3].autoFilled, true);
    assert.equal(draftCalc.pointSum.value(), 0);

    // フォーカス移動補完（合計不一致時に残りポイント自動入力、'-' や '12.' 途中入力時は上書きしない）
    const focusFill = ptSession.fillFocusedPointDraftSlot(
      [
        { playerId: 'p1', pointInput: '50', manuallyEdited: true },
        { playerId: 'p2', pointInput: '10', manuallyEdited: true },
        { playerId: 'p3', pointInput: '-20', manuallyEdited: true },
        { playerId: 'p4', pointInput: '-30', manuallyEdited: true },
      ],
      'p4',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(focusFill.filled, true);
    assert.equal(focusFill.entries[3].pointInput, '-40');
    assert.equal(focusFill.isReady, true);

    const typingDot = ptSession.fillFocusedPointDraftSlot(
      [
        { playerId: 'p1', pointInput: '50', manuallyEdited: true },
        { playerId: 'p2', pointInput: '10', manuallyEdited: true },
        { playerId: 'p3', pointInput: '-20', manuallyEdited: true },
        { playerId: 'p4', pointInput: '12.', manuallyEdited: true },
      ],
      'p4',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(typingDot.filled, false);

    // ポイント入力半荘を登録（p5は抜け番）
    store.addHalfGame('s-pt-1', {
      id: 'g-pt-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, directPoint: 42.3 },
        { playerId: 'p2', seatOrder: 1, directPoint: 15.7 },
        { playerId: 'p3', seatOrder: 2, directPoint: -20.5 },
        { playerId: 'p4', seatOrder: 3, directPoint: -37.5 },
      ],
    });
    assert.equal(ptSession.canChangeInputMode(), false);

    // 半荘登録後は素点入力への変更を拒否
    assert.throws(
      () =>
        store.updateSessionSettings('s-pt-1', {
          date: '2026-06-05',
          memo: '',
          inputMode: 'raw',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        }),
      /半荘登録済みセッションでは入力方式を変更できない/
    );

    // 精算・チップ・場代・共有テキスト・自分成績が整合動作する
    store.updateSessionChips('s-pt-1', { p1: 2, p2: -2, p3: 0, p4: 0, p5: 0 });
    store.updateSessionFeePayment('s-pt-1', 'p1', 4000);
    const settlement = store.settleSession('s-pt-1');
    assert.equal(settlement.memberStat('p1').totalPoints.value(), 42.3);
    assert.equal(settlement.memberStat('p1').gameBalance, 4230 + 1000);
    assert.equal(settlement.memberStat('p5').gamesPlayed, 0);
    assert.equal(settlement.memberStat('p5').feeShare, 0);
    assert.equal(settlement.memberStat('p1').feeShare, 1000);
    assert.equal(settlement.isTransferSuppressed(), false);
    assert.match(settlement.formatShareText(store.players()), /2026-06-05/);

    const selfStat = store.selfSessionStat('s-pt-1');
    assert.equal(selfStat.averageRankText, '1.00');
    assert.equal(selfStat.rankCounts.countOf(1), 1);

    // 通算成績のルール絞り込み（すべて / ポイント入力 / 特定ルール）と飛び率対象外
    assert.equal(store.filterSessions({ ruleId: '' }).count(), 2);
    assert.equal(store.filterSessions({ ruleId: GameSession.POINT_INPUT_FILTER_ID }).count(), 1);
    assert.equal(store.filterSessions({ ruleId: GameSession.POINT_INPUT_FILTER_ID }).firstOrNull().id(), 's-pt-1');
    assert.equal(store.filterSessions({ ruleId: 'rule-mleague' }).count(), 1);

    const ptCareer = store.playerCareerDetail({
      playerId: 'p4',
      ruleId: GameSession.POINT_INPUT_FILTER_ID,
    });
    assert.equal(ptCareer.gamesPlayed(), 1);
    assert.equal(ptCareer.totalPoints().value(), -37.5);
    assert.equal(ptCareer.tobiCount(), 0);
    assert.equal(ptCareer.tobiRateText(), '0.0%');

    // JSONエクスポート＆復元往復と旧形式（inputMode欠落）互換読込
    const exportedJson = store.exportJson();
    const restored = new JanboStore();
    assert.deepEqual(restored.importJson(exportedJson, { confirmed: true }), { validated: true, restored: true });
    assert.equal(restored.sessions().getById('s-pt-1').inputMode(), 'point');
    assert.equal(restored.sessions().getById('s-pt-1').ruleId(), null);
    assert.equal(restored.settleSession('s-pt-1').memberStat('p1').totalPoints.value(), 42.3);

    // 旧形式JSON（inputMode 項目が存在しない）の素点入力互換読込
    const legacyObj = JSON.parse(exportedJson);
    legacyObj.sessions = legacyObj.sessions.filter((s) => s.id === 's-raw-1');
    delete legacyObj.sessions[0].inputMode;
    legacyObj.sessionParticipants = legacyObj.sessionParticipants.filter((p) => p.sessionId === 's-raw-1');
    legacyObj.halfGames = legacyObj.halfGames.filter((g) => g.sessionId === 's-raw-1');
    legacyObj.halfGameEntries = legacyObj.halfGameEntries.filter((e) => e.halfGameId === 'g-raw-1');
    legacyObj.settledTransfers = [];
    legacyObj.currentSessionId = 's-raw-1';
    const legacyStore = new JanboStore();
    assert.deepEqual(legacyStore.importJson(JSON.stringify(legacyObj), { confirmed: true }), {
      validated: true,
      restored: true,
    });
    assert.equal(legacyStore.sessions().getById('s-raw-1').inputMode(), 'raw');

    // 異常JSON検証: 未定義inputMode / pointに非null ruleId / point明細にrawScore混入 / raw明細にdirectPoint混入
    const badModeObj = JSON.parse(exportedJson);
    badModeObj.sessions.find((s) => s.id === 's-pt-1').inputMode = 'invalid';
    assert.throws(() => new JanboStore().importJson(JSON.stringify(badModeObj), { confirmed: true }), /未定義の入力方式/);

    const badRuleObj = JSON.parse(exportedJson);
    badRuleObj.sessions.find((s) => s.id === 's-pt-1').ruleId = 'rule-one-three';
    assert.throws(
      () => new JanboStore().importJson(JSON.stringify(badRuleObj), { confirmed: true }),
      /計算ルールIDは指定できない/
    );

    const badPtEntryRawObj = JSON.parse(exportedJson);
    badPtEntryRawObj.halfGameEntries.find((e) => e.halfGameId === 'g-pt-1').rawScore = 25000;
    assert.throws(
      () => new JanboStore().importJson(JSON.stringify(badPtEntryRawObj), { confirmed: true }),
      /入力素点は保持できない/
    );

    const badRawEntryPtObj = JSON.parse(exportedJson);
    badRawEntryPtObj.halfGameEntries.find((e) => e.halfGameId === 'g-raw-1').directPoint = 10;
    assert.throws(
      () => new JanboStore().importJson(JSON.stringify(badRawEntryPtObj), { confirmed: true }),
      /直接入力ポイントは保持できない/
    );
  });
});

describe('対局セッション単位のJSONエクスポート・自動判別・自動紐付けインポート (RULE-00400-010, RULE-00400-011)', () => {
  it('RULE-00400-010: GameDateファイル名安全化・素点入力/ポイント入力/途中状態対局の単一対局JSONエクスポートと異常系停止を検証する', () => {
    const gameDate = new GameDate('2026-06-10');
    assert.equal(
      gameDate.toSessionExportFileName('session-2026-01'),
      'janbo-auto-session-2026-06-10-session-2026-01.json'
    );
    assert.equal(
      gameDate.toSessionExportFileName('s/01:test*ok'),
      'janbo-auto-session-2026-06-10-s_01_test_ok.json'
    );
    assert.throws(() => gameDate.toSessionExportFileName(''), /非空のセッションID/);
    assert.throws(() => gameDate.toSessionExportFileName('///'), /セッションID文字が含まれない/);

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    store.addPlayer({ id: 'p1', name: 'Aさん' });
    store.addPlayer({ id: 'p2', name: 'Bさん' });
    store.addPlayer({ id: 'p3', name: 'Cさん' });
    store.addPlayer({ id: 'p4', name: 'Dさん' });
    store.addPlayer({ id: 'p5', name: 'Eさん' });
    store.addPlayer({ id: 'p-unused', name: '無関係さん' });

    const customRule = store.addRule({
      id: 'rule-custom-share',
      name: '身内特別ルール',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [30, 10, -10, -30],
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

    store.createSession({
      id: 's-share-raw',
      date: '2026-06-10',
      memo: '金夜セット',
      inputMode: 'raw',
      ruleId: customRule.id(),
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'games',
    });
    store.addHalfGame('s-share-raw', {
      id: 'g-share-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 52000, bustedBy: null, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, bustedBy: null, yakitori: true },
        { playerId: 'p4', seatOrder: 3, rawScore: -2000, bustedBy: 'p1', yakitori: true },
      ],
    });
    store.updateSessionChips('s-share-raw', { p1: 3, p2: 0, p3: -1, p4: -2, p5: 0 });
    store.updateSessionFeePayment('s-share-raw', 'p1', 4000);
    const settlementBefore = store.settleSession('s-share-raw');
    assert.ok(settlementBefore.transferCount() > 0);
    const firstTransfer = settlementBefore.transferAt(0);
    store.toggleTransferSettled('s-share-raw', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId());

    const exportedRaw = store.exportSessionBackup('s-share-raw');
    assert.equal(exportedRaw.fileName, 'janbo-auto-session-2026-06-10-s-share-raw.json');
    const parsedRaw = JSON.parse(exportedRaw.content);
    assert.equal(parsedRaw.exportType, 'session');
    assert.equal(parsedRaw.version, 1);
    assert.equal(parsedRaw.session.id, 's-share-raw');
    assert.equal(parsedRaw.players.length, 5);
    assert.equal(
      parsedRaw.players.some((p) => p.id === 'p-unused'),
      false,
      '他対局や未参加の無関係プレイヤーを含めないこと'
    );
    assert.equal(parsedRaw.rule.id, 'rule-custom-share');
    assert.equal(parsedRaw.halfGames.length, 1);
    assert.equal(parsedRaw.halfGameEntries.length, 4);
    assert.equal(parsedRaw.settledTransfers.length, 1);

    // ポイント入力セッションでは rule: null となる
    store.createSession({
      id: 's-share-pt',
      date: '2026-06-11',
      memo: 'ポイント対局',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 100,
      chipPrice: 0,
      feeSplitMode: 'equal',
    });
    store.addHalfGame('s-share-pt', {
      id: 'g-pt-share-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: null, directPoint: 32.5, bustedBy: null, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: null, directPoint: 7.5, bustedBy: null, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: null, directPoint: -10, bustedBy: null, yakitori: false },
        { playerId: 'p4', seatOrder: 3, rawScore: null, directPoint: -30, bustedBy: null, yakitori: false },
      ],
    });
    const exportedPt = store.exportSessionBackup('s-share-pt');
    const parsedPt = JSON.parse(exportedPt.content);
    assert.equal(parsedPt.exportType, 'session');
    assert.equal(parsedPt.session.ruleId, null);
    assert.equal(parsedPt.rule, null);

    // チップ合計不一致・手動場代不一致の途中状態対局もエクスポート→再インポート可能
    store.createSession({
      id: 's-in-progress',
      date: '2026-06-12',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'manual',
    });
    store.updateSessionChips('s-in-progress', { p1: 3, p2: 0, p3: 0, p4: 0 });
    store.updateSessionFeePayment('s-in-progress', 'p1', 4000);
    store.updateSessionManualFeeShare('s-in-progress', 'p1', 1000);
    const inProgressJson = store.exportSessionJson('s-in-progress');
    const destInProgress = new JanboStore();
    destInProgress.initializeEmpty({ confirmed: true });
    const importedInProgress = destInProgress.importSessionJson(inProgressJson, { confirmed: true });
    assert.equal(importedInProgress.imported, true);
    assert.equal(destInProgress.settleSession('s-in-progress').isTransferSuppressed(), true);

    assert.throws(() => store.exportSessionJson('s-missing'), /存在しない/);
    assert.throws(() => store.exportSessionBackup('s-missing'), /存在しない/);
  });

  it('RULE-00400-011: 種別自動判別・名前一致プレイヤー紐付け(bustedBy/送金ペア含む)・計算ルール一致/衝突新規追加・同一対局ID上書き/別対局追加・異常系遮断を検証する', () => {
    const srcStore = new JanboStore();
    srcStore.initializeEmpty({ confirmed: true });
    srcStore.addPlayer({ id: 'src-p1', name: '佐藤' });
    srcStore.addPlayer({ id: 'src-p2', name: '鈴木' });
    srcStore.addPlayer({ id: 'src-p3', name: '高橋' });
    srcStore.addPlayer({ id: 'src-p4', name: '田中' });
    srcStore.addRule({
      id: 'rule-collide-id',
      name: '高レート独自',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [40, 10, -10, -40],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'split',
      tobiEnabled: true,
      tobiBonus: 20,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    srcStore.createSession({
      id: 's-shared-01',
      date: '2026-06-15',
      memo: '初回共有',
      inputMode: 'raw',
      ruleId: 'rule-collide-id',
      playerIds: ['src-p1', 'src-p2', 'src-p3', 'src-p4'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('s-shared-01', {
      id: 'g-shared-1',
      entries: [
        { playerId: 'src-p1', seatOrder: 0, rawScore: 54000, bustedBy: null, yakitori: false },
        { playerId: 'src-p2', seatOrder: 1, rawScore: 28000, bustedBy: null, yakitori: false },
        { playerId: 'src-p3', seatOrder: 2, rawScore: 22000, bustedBy: null, yakitori: false },
        { playerId: 'src-p4', seatOrder: 3, rawScore: -4000, bustedBy: 'src-p1', yakitori: false },
      ],
    });
    srcStore.updateSessionChips('s-shared-01', { 'src-p1': 2, 'src-p2': -2, 'src-p3': 0, 'src-p4': 0 });
    srcStore.updateSessionFeePayment('s-shared-01', 'src-p2', 4000);
    const srcSettlement = srcStore.settleSession('s-shared-01');
    assert.ok(srcSettlement.transferCount() > 0);
    const srcTr = srcSettlement.transferAt(0);
    srcStore.toggleTransferSettled('s-shared-01', srcTr.fromPlayerId(), srcTr.toPlayerId());

    const sessionJson = srcStore.exportSessionJson('s-shared-01');
    const fullBackupJson = srcStore.exportJson();

    // 1. detectImportJsonType の自動判別と異常系
    const destStorage = new MemoryStorage();
    const destStore = new JanboStore({ storage: destStorage });
    destStore.load();
    assert.equal(destStore.detectImportJsonType(fullBackupJson), 'backup');
    const explicitBackup = JSON.parse(fullBackupJson);
    explicitBackup.exportType = 'backup';
    assert.equal(destStore.detectImportJsonType(JSON.stringify(explicitBackup)), 'backup');
    assert.equal(destStore.detectImportJsonType(sessionJson), 'session');
    assert.throws(
      () => destStore.detectImportJsonType(JSON.stringify({ exportType: 'unknown' })),
      /未定義のJSONエクスポート種別/
    );
    assert.throws(() => destStore.detectImportJsonType('[]'), /ルート構造はオブジェクト/);
    assert.throws(() => destStore.importJson(sessionJson, { confirmed: true }), /全バックアップJSONではない/);

    // 2. 取り込み先端末の事前台帳（名前一致別IDの「佐藤」「鈴木」、未登録「高橋」とID衝突する別名「山本」、同ID別設定カスタムルール）
    destStore.addPlayer({ id: 'dest-p-sato', name: '佐藤' });
    destStore.addPlayer({ id: 'dest-p-suzuki', name: '鈴木' });
    destStore.addPlayer({ id: 'src-p3', name: '山本' }); // src-p3(高橋) とID衝突
    destStore.addRule({
      id: 'rule-collide-id',
      name: '既存ローカル独自',
      startPoints: 30000,
      returnPoints: 30000,
      uma: [20, 10, -10, -20],
      roundingUnit: 1000,
      roundingMethod: 'round',
      tieRule: 'split',
      tobiEnabled: false,
      tobiBonus: 0,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });

    // 事前計画（confirmed: false）は既存データを一切変更しない
    const preview = destStore.importSessionJson(sessionJson, { confirmed: false });
    assert.equal(preview.validated, true);
    assert.equal(preview.imported, false);
    assert.equal(preview.plan instanceof SessionImportPlan, true);
    assert.deepEqual([...preview.plan.matchedPlayerNamesIterable()], ['佐藤', '鈴木']);
    assert.deepEqual([...preview.plan.newPlayerNamesIterable()], ['高橋', '田中']);
    assert.equal(preview.plan.ruleAction(), 'new');
    assert.notEqual(preview.plan.resolvedRuleId(), 'rule-collide-id');
    assert.equal(preview.plan.hasSessionIdConflict(), false);
    assert.equal(destStore.players().count(), 3);
    assert.equal(destStore.sessions().count(), 0);

    // 承認実行でプレイヤー紐付け・新規追加（ID衝突回避）・新規カスタムルール追加（既存ルール不変）・全ID置換を確認
    const imported1 = destStore.importSessionJson(sessionJson, { confirmed: true });
    assert.equal(imported1.imported, true);
    assert.equal(imported1.action, 'added');
    assert.equal(imported1.sessionId, 's-shared-01');
    assert.equal(destStore.players().count(), 5);
    const takahashi = destStore.players().findByName('高橋');
    const tanaka = destStore.players().findByName('田中');
    assert.ok(takahashi);
    assert.ok(tanaka);
    assert.notEqual(takahashi.id(), 'src-p3', '既存プレイヤー「山本」のIDと衝突しない新IDが採番されること');
    assert.equal(destStore.players().getById('src-p3').name(), '山本');
    // 既存ルール(持ち点30000)は変更されず、新ルール(持ち点25000・isPreset=false)が台帳の先頭へ追加されていること
    assert.equal(destStore.rules().getById('rule-collide-id').startPoints().value(), 30000);
    const importedSession = destStore.sessions().getById('s-shared-01');
    assert.notEqual(importedSession.ruleId(), 'rule-collide-id');
    assert.equal(destStore.rules().first().id(), importedSession.ruleId());
    assert.equal(destStore.rules().getById(importedSession.ruleId()).isPreset(), false);
    assert.equal(destStore.rules().getById(importedSession.ruleId()).umaAt(0).value(), 40);

    // bustedBy および settledTransfers のプレイヤーIDが解決先IDへ完全置換されていること
    const importedGame = [...importedSession.gamesIterable()][0];
    const tanakaEntry = [...importedGame].find((entry) => entry.playerId() === tanaka.id());
    assert.ok(tanakaEntry);
    assert.equal(tanakaEntry.bustedBy(), 'dest-p-sato');
    const destSettlement = destStore.settleSession('s-shared-01');
    assert.equal(
      destSettlement.memberStat('dest-p-sato').totalPoints.value(),
      srcSettlement.memberStat('src-p1').totalPoints.value()
    );
    let settledCount = 0;
    for (let i = 0; i < destSettlement.transferCount(); i += 1) {
      if (destSettlement.transferAt(i).isSettled()) {
        settledCount += 1;
      }
    }
    assert.equal(settledCount, 1);

    // 3. 同一対局ID重複時の挙動（未指定エラー / duplicate別対局追加 / overwrite上書き）
    assert.throws(
      () => destStore.importSessionJson(sessionJson, { confirmed: true }),
      /衝突解決方式/
    );

    // 別対局として追加（duplicate）: 新セッションID・重複しない半荘IDが採番され、既存ルールが名称＋設定一致で再利用されること
    const dupRes = destStore.importSessionJson(sessionJson, {
      confirmed: true,
      conflictMode: 'duplicate',
    });
    assert.equal(dupRes.action, 'duplicated');
    assert.notEqual(dupRes.sessionId, 's-shared-01');
    assert.equal(dupRes.plan.ruleAction(), 'existing', '2回目取込では既に追加済みの同名同設定ルールへ自動紐付けされること');
    assert.equal(destStore.sessions().count(), 2);
    const dupGameId = [...destStore.sessions().getById(dupRes.sessionId).gamesIterable()][0].id();
    assert.notEqual(dupGameId, importedGame.id(), '別対局追加時に半荘IDも重複回避採番されること');

    // 全バックアップエクスポート→復元でセッション横断の半荘ID一意性検証も通過すること
    const roundTripStore = new JanboStore();
    assert.deepEqual(roundTripStore.importJson(destStore.exportJson(), { confirmed: true }), {
      validated: true,
      restored: true,
    });
    assert.equal(roundTripStore.sessions().count(), 2);

    // 既存対局の上書き（overwrite）: メモ変更版を取り込むと件数2のまま内容が更新されること
    srcStore.updateSessionSettings('s-shared-01', {
      date: '2026-06-15',
      memo: '更新後メモ',
      inputMode: 'raw',
      ruleId: 'rule-collide-id',
      playerIds: ['src-p1', 'src-p2', 'src-p3', 'src-p4'],
    });
    const updatedSessionJson = srcStore.exportSessionJson('s-shared-01');
    const overwriteRes = destStore.importSessionJson(updatedSessionJson, {
      confirmed: true,
      conflictMode: 'overwrite',
    });
    assert.equal(overwriteRes.action, 'overwritten');
    assert.equal(overwriteRes.sessionId, 's-shared-01');
    assert.equal(destStore.sessions().count(), 2);
    assert.equal(destStore.sessions().getById('s-shared-01').memo(), '更新後メモ');

    // 4. 異常系遮断（既存データを一切変更しないこと）
    const beforeSnapshot = destStore.exportJson();
    const badVer = JSON.parse(sessionJson);
    badVer.version = 2;
    assert.throws(() => destStore.importSessionJson(JSON.stringify(badVer), { confirmed: true }), /未対応の対局JSONバージョン/);

    const extraPlayer = JSON.parse(sessionJson);
    extraPlayer.players.push({ id: 'extra-1', name: '余剰者' });
    assert.throws(
      () => destStore.importSessionJson(JSON.stringify(extraPlayer), { confirmed: true }),
      /プレイヤー一覧と対局参加人数が一致しない/
    );

    const dupName = JSON.parse(sessionJson);
    dupName.players[1].name = dupName.players[0].name;
    assert.throws(() => destStore.importSessionJson(JSON.stringify(dupName), { confirmed: true }), /同名のプレイヤー/);

    const longName = JSON.parse(sessionJson);
    longName.players[0].name = 'あ'.repeat(17);
    assert.throws(() => destStore.importSessionJson(JSON.stringify(longName), { confirmed: true }), /16文字/);

    const mismatchRule = JSON.parse(sessionJson);
    mismatchRule.rule.id = 'other-rule-id';
    assert.throws(
      () => destStore.importSessionJson(JSON.stringify(mismatchRule), { confirmed: true }),
      /添付ルールIDが一致しない/
    );

    const badSum = JSON.parse(sessionJson);
    badSum.halfGameEntries[0].rawScore = 60000;
    assert.throws(() => destStore.importSessionJson(JSON.stringify(badSum), { confirmed: true }), /合計/);

    const badTransferCat = JSON.parse(sessionJson);
    badTransferCat.settledTransfers[0].category = 'invalid';
    assert.throws(
      () => destStore.importSessionJson(JSON.stringify(badTransferCat), { confirmed: true }),
      /未定義の旧区分値/
    );

    // トビOFFルール（Mリーグルール）の対局JSONでも、不正な bustedBy（不在ID・本人・半荘非参加者）は事前検証(confirmed: false)時点で遮断されること
    const tobiOffSrc = new JanboStore();
    tobiOffSrc.initializeEmpty({ confirmed: true });
    tobiOffSrc.addPlayer({ id: 'm1', name: 'M1' });
    tobiOffSrc.addPlayer({ id: 'm2', name: 'M2' });
    tobiOffSrc.addPlayer({ id: 'm3', name: 'M3' });
    tobiOffSrc.addPlayer({ id: 'm4', name: 'M4' });
    tobiOffSrc.addPlayer({ id: 'm5', name: 'M5' });
    tobiOffSrc.createSession({
      id: 's-tobi-off',
      date: '2026-06-16',
      inputMode: 'raw',
      ruleId: 'rule-mleague',
      playerIds: ['m1', 'm2', 'm3', 'm4', 'm5'],
      rate: 50,
      chipPrice: 0,
    });
    tobiOffSrc.addHalfGame('s-tobi-off', {
      id: 'g-tobi-off-1',
      entries: [
        { playerId: 'm1', seatOrder: 0, rawScore: 45000, bustedBy: null, yakitori: false },
        { playerId: 'm2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
        { playerId: 'm3', seatOrder: 2, rawScore: 27000, bustedBy: null, yakitori: false },
        { playerId: 'm4', seatOrder: 3, rawScore: -2000, bustedBy: null, yakitori: false },
      ],
    });
    const tobiOffBaseJson = tobiOffSrc.exportSessionJson('s-tobi-off');

    const tobiOffGhost = JSON.parse(tobiOffBaseJson);
    tobiOffGhost.halfGameEntries[3].bustedBy = 'ghost-player';
    assert.throws(
      () => destStore.importSessionJson(JSON.stringify(tobiOffGhost), { confirmed: false }),
      /非参加者を飛ばし相手に指定できない/
    );

    const tobiOffSelf = JSON.parse(tobiOffBaseJson);
    tobiOffSelf.halfGameEntries[3].bustedBy = 'm4';
    assert.throws(
      () => destStore.importSessionJson(JSON.stringify(tobiOffSelf), { confirmed: false }),
      /本人を飛ばし相手に指定できない/
    );

    const tobiOffAbsent = JSON.parse(tobiOffBaseJson);
    tobiOffAbsent.halfGameEntries[3].bustedBy = 'm5';
    assert.throws(
      () => destStore.importSessionJson(JSON.stringify(tobiOffAbsent), { confirmed: false }),
      /非参加者を飛ばし相手に指定できない/
    );

    assert.equal(destStore.exportJson(), beforeSnapshot, '全異常系で既存データが1バイトも変更されないこと');
  });
});

describe('負の場代立替・場代総額マイナス抑止・対局JSON互換ルール (RULE-00100-015, RULE-00200-003〜006, RULE-00400-011)', () => {
  it('RULE-00200-003〜006 & RULE-00100-015: 負の場代立替の順序制約なし入力・場代総額マイナス時の0P配分と移動抑止・完了チェック消去・正常復帰を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);

    store.createSession({
      id: 's-neg-fee',
      date: '2026-07-01',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    store.addHalfGame('s-neg-fee', {
      id: 'g-neg-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });

    // 1. まず正の場代立替（p1: 10000P）を設定し、移動完了チェックを1件ONにする
    store.updateSessionFeePayment('s-neg-fee', 'p1', 10000);
    const initialSettle = store.settleSession('s-neg-fee');
    assert.equal(initialSettle.hasNegativeTotalFee(), false);
    assert.equal(initialSettle.negativeTotalFeeWarningMessage(), null);
    assert.equal(initialSettle.isTransferSuppressed(), false);
    const firstTr = initialSettle.transferAt(0);
    assert.equal(store.toggleTransferSettled('s-neg-fee', firstTr.fromPlayerId(), firstTr.toPlayerId()), true);
    assert.equal(JSON.parse(store.exportJson()).settledTransfers.length, 1);

    // 2. 飲食注文分の個人負担差引として負の場代立替（p2: -2000P）を入力（場代総額 = 8000P >= 0P の正常系）
    //    各自の均等負担 = 8000 / 5 = 1600P
    //    p1: gameBalance(+3000) + feePaid(10000) - feeShare(1600) = +11400P
    //    p2: gameBalance(+500)  + feePaid(-2000) - feeShare(1600) = -3100P
    //    p3: gameBalance(-1000) + feePaid(0)     - feeShare(1600) = -2600P
    //    p4: gameBalance(-2500) + feePaid(0)     - feeShare(1600) = -4100P
    //    p5: gameBalance(0)     + feePaid(0)     - feeShare(1600) = -1600P
    store.updateSessionFeePayment('s-neg-fee', 'p2', -2000);
    const mixedSettle = store.settleSession('s-neg-fee');
    assert.equal(mixedSettle.totalFee(), 8000);
    assert.equal(mixedSettle.totalFeeAmount().format({ signed: false, withUnit: true }), '8,000P');
    assert.equal(mixedSettle.totalFeeAmount().displayTone('unsigned'), 'positive');
    assert.equal(mixedSettle.hasNegativeTotalFee(), false);
    assert.equal(mixedSettle.negativeTotalFeeWarningMessage(), null);
    assert.equal(mixedSettle.isTransferSuppressed(), false);
    assert.equal(mixedSettle.settlementSum(), 0);
    assert.equal(mixedSettle.memberStat('p2').feePaid, -2000);
    assert.equal(mixedSettle.memberStat('p2').feePaidAmount.format({ signed: false, withUnit: true }), '-2,000P');
    assert.equal(mixedSettle.memberStat('p2').feePaidAmount.displayTone('unsigned'), 'negative');
    assert.equal(mixedSettle.memberStat('p1').settlementNet, 11400);
    assert.equal(mixedSettle.memberStat('p2').settlementNet, -3100);
    assert.equal(mixedSettle.memberStat('p3').settlementNet, -2600);
    assert.equal(mixedSettle.memberStat('p4').settlementNet, -4100);
    assert.equal(mixedSettle.memberStat('p5').settlementNet, -1600);

    // 再度1件完了チェックをONにする
    const mixedTr = mixedSettle.transferAt(0);
    assert.equal(store.toggleTransferSettled('s-neg-fee', mixedTr.fromPlayerId(), mixedTr.toPlayerId()), true);
    assert.equal(JSON.parse(store.exportJson()).settledTransfers.length, 1);

    // 3. p1の場代立替を0Pへ戻すことで場代総額 = -2000P < 0P（負数先行入力と同等状態）にする
    //    例外停止せず、自動配分の各自場代負担は 0P、移動抑止・警告表示・完了チェック消去・共有テキスト抑止が成立すること
    store.updateSessionFeePayment('s-neg-fee', 'p1', 0);
    assert.deepEqual(JSON.parse(store.exportJson()).settledTransfers, []);

    for (const autoMode of ['equal', 'games', 'last', 'top']) {
      store.updateSessionFeeSplitMode('s-neg-fee', autoMode);
      const negRes = store.settleSession('s-neg-fee');
      assert.equal(negRes.totalFee(), -2000);
      assert.equal(negRes.totalFeeAmount().format({ signed: false, withUnit: true }), '-2,000P');
      assert.equal(negRes.totalFeeAmount().displayTone('unsigned'), 'negative');
      assert.equal(negRes.hasNegativeTotalFee(), true);
      assert.equal(negRes.hasManualFeeMismatch(), false);
      assert.equal(negRes.isTransferSuppressed(), true);
      assert.equal(negRes.transferCount(), 0);
      assert.deepEqual([...negRes], []);
      assert.ok(negRes.negativeTotalFeeWarningMessage().includes('場代総額'));
      assert.ok(negRes.negativeTotalFeeWarningMessage().includes('-2,000P'));
      assert.equal(negRes.warningMessage(), negRes.negativeTotalFeeWarningMessage());
      for (const pid of ['p1', 'p2', 'p3', 'p4', 'p5']) {
        assert.equal(negRes.memberStat(pid).feeShare, 0, `${autoMode}: 場代総額<0P時は各自場代負担が0Pであること`);
      }
      assert.equal(negRes.memberStat('p2').settlementNet, 500 + -2000 - 0);
      assert.throws(() => negRes.formatShareText(store.players()), /不一致が未解消/);
      assert.throws(() => store.toggleTransferSettled('s-neg-fee', 'p2', 'p1'), /不一致が未解消/);
    }

    // 4. 手動指定モードで場代総額 < 0P の場合は場代総額マイナスと手動負担合計不一致の双方が抑止・警告されること
    store.updateSessionFeeSplitMode('s-neg-fee', 'manual');
    store.updateSessionManualFeeShare('s-neg-fee', 'p1', 1000);
    const negManualRes = store.settleSession('s-neg-fee');
    assert.equal(negManualRes.hasNegativeTotalFee(), true);
    assert.equal(negManualRes.hasManualFeeMismatch(), true);
    assert.equal(negManualRes.isTransferSuppressed(), true);
    assert.ok(negManualRes.warningMessage().includes('場代総額'));
    assert.ok(negManualRes.warningMessage().includes('各自の場代負担'));

    // 5. 負の場代立替のみを持つ抜け番メンバー（p5）は実績ありとして除外拒否されること
    store.updateSessionFeeSplitMode('s-neg-fee', 'equal');
    store.updateSessionFeePayment('s-neg-fee', 'p5', -500);
    assert.throws(
      () =>
        store.updateSessionSettings('s-neg-fee', {
          date: '2026-07-01',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
        }),
      /除外できない/
    );

    // 6. 負の場代立替の後に正の場代立替を入力して場代総額 >= 0P へ復帰すれば正常集計・共有テキスト出力へ戻る
    store.updateSessionFeePayment('s-neg-fee', 'p1', 5000);
    const recoveredRes = store.settleSession('s-neg-fee');
    assert.equal(recoveredRes.totalFee(), 2500);
    assert.equal(recoveredRes.hasNegativeTotalFee(), false);
    assert.equal(recoveredRes.negativeTotalFeeWarningMessage(), null);
    assert.equal(recoveredRes.isTransferSuppressed(), false);
    assert.equal(recoveredRes.settlementSum(), 0);
    assert.ok(recoveredRes.transferCount() > 0);
    assert.ok(recoveredRes.formatShareText(store.players()).startsWith('【雀卓 集計】2026-07-01'));

    // 7. 負の各自の場代負担（手動指定）・負の換算・負のチップ換算は引き続き拒否されること
    assert.throws(() => store.updateSessionManualFeeShare('s-neg-fee', 'p1', -1), /0P以上の整数/);
    assert.throws(() => store.updateSessionRate('s-neg-fee', -1), /0P以上の整数/);
    assert.throws(() => store.updateSessionChipPrice('s-neg-fee', -1), /0P以上の整数/);
  });

  it('RULE-00400-011 & RULE-CMN-001: 負の場代立替および場代総額<0Pを含む対局JSON・全バックアップJSONの入出力互換と検算前提を検証する', () => {
    const srcStore = new JanboStore();
    srcStore.initializeEmpty({ confirmed: true });
    srcStore.addPlayer({ id: 'np1', name: '佐藤' });
    srcStore.addPlayer({ id: 'np2', name: '鈴木' });
    srcStore.addPlayer({ id: 'np3', name: '高橋' });
    srcStore.addPlayer({ id: 'np4', name: '田中' });

    // セッションA: 負の場代立替を含むが場代総額 >= 0P（+6000 + (-2000) = +4000P）
    srcStore.createSession({
      id: 's-neg-ok',
      date: '2026-07-02',
      ruleId: 'rule-one-three',
      playerIds: ['np1', 'np2', 'np3', 'np4'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('s-neg-ok', {
      id: 'g-neg-ok-1',
      entries: [
        { playerId: 'np1', seatOrder: 0, rawScore: 35000 },
        { playerId: 'np2', seatOrder: 1, rawScore: 28000 },
        { playerId: 'np3', seatOrder: 2, rawScore: 22000 },
        { playerId: 'np4', seatOrder: 3, rawScore: 15000 },
      ],
    });
    srcStore.updateSessionFeePayment('s-neg-ok', 'np1', 6000);
    srcStore.updateSessionFeePayment('s-neg-ok', 'np2', -2000);

    // セッションB: 負の場代立替により場代総額 < 0P（-1500P）
    srcStore.createSession({
      id: 's-neg-total',
      date: '2026-07-03',
      ruleId: 'rule-one-three',
      playerIds: ['np1', 'np2', 'np3', 'np4'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('s-neg-total', {
      id: 'g-neg-total-1',
      entries: [
        { playerId: 'np1', seatOrder: 0, rawScore: 32000 },
        { playerId: 'np2', seatOrder: 1, rawScore: 26000 },
        { playerId: 'np3', seatOrder: 2, rawScore: 24000 },
        { playerId: 'np4', seatOrder: 3, rawScore: 18000 },
      ],
    });
    srcStore.updateSessionFeePayment('s-neg-total', 'np2', -1500);

    const sessionOkJson = srcStore.exportSessionJson('s-neg-ok');
    const sessionNegTotalJson = srcStore.exportSessionJson('s-neg-total');
    const backupJson = srcStore.exportJson();

    // JSON物理キー互換（feePaid に負の整数、rate / chipPrice / manualFeeShare / settledTransfers 維持）
    const parsedNegTotal = JSON.parse(sessionNegTotalJson);
    assert.equal(parsedNegTotal.session.rate, 50);
    assert.equal(parsedNegTotal.session.chipPrice, 200);
    assert.equal(parsedNegTotal.sessionParticipants.find((p) => p.playerId === 'np2').feePaid, -1500);

    // 対局JSON取込: 場代総額 >= 0P と 場代総額 < 0P の双方を正常に取り込めること
    const destStore = new JanboStore();
    destStore.initializeEmpty({ confirmed: true });

    const okImport = destStore.importSessionJson(sessionOkJson, { confirmed: true });
    assert.equal(okImport.imported, true);
    const okSettled = destStore.settleSession('s-neg-ok');
    assert.equal(okSettled.totalFee(), 4000);
    assert.equal(okSettled.hasNegativeTotalFee(), false);
    assert.equal(okSettled.isTransferSuppressed(), false);
    assert.equal(okSettled.settlementSum(), 0);

    const negTotalImport = destStore.importSessionJson(sessionNegTotalJson, { confirmed: true });
    assert.equal(negTotalImport.imported, true);
    const negTotalSettled = destStore.settleSession('s-neg-total');
    assert.equal(negTotalSettled.totalFee(), -1500);
    assert.equal(negTotalSettled.hasNegativeTotalFee(), true);
    assert.equal(negTotalSettled.isTransferSuppressed(), true);
    assert.equal(negTotalSettled.transferCount(), 0);
    assert.equal(negTotalSettled.memberStat('np2').feePaid, -1500);
    assert.equal(negTotalSettled.memberStat('np2').feeShare, 0);

    // 対局JSON内の手動場代負担が負数の場合は拒否されること
    const badManualJson = JSON.parse(sessionOkJson);
    badManualJson.sessionParticipants[0].manualFeeShare = -500;
    assert.throws(
      () => destStore.planSessionImport(JSON.stringify(badManualJson)),
      /0P以上の整数/
    );

    // 全バックアップJSON復元と PlayerCareerDetail 集計も場代総額 < 0P セッションを含めて正常完了すること
    const restoredStore = new JanboStore();
    assert.deepEqual(restoredStore.importJson(backupJson, { confirmed: true }), {
      validated: true,
      restored: true,
    });
    assert.equal(restoredStore.settleSession('s-neg-total').hasNegativeTotalFee(), true);
    const career = restoredStore.playerCareerDetail({ playerId: 'np1' });
    assert.equal(career.sessionsPlayed(), 2);
    assert.equal(career.gamesPlayed(), 2);
  });

  it('RULE-00100-015 & RULE-CMN-005: updateAllFeePayments / updateSessionFeePayments の一括保存・途中負総額経由時の完了保持・不正混在時の部分保存抑止を検証する', () => {
    let saveCount = 0;
    const countingStorage = {
      data: new Map(),
      getItem(k) {
        return this.data.has(k) ? this.data.get(k) : null;
      },
      setItem(k, v) {
        saveCount += 1;
        this.data.set(k, String(v));
      },
      removeItem(k) {
        this.data.delete(k);
      },
    };
    const store = new JanboStore({ storage: countingStorage });
    store.initializeEmpty({ confirmed: true });
    seedStandardFivePlayers(store);

    const session = store.createSession({
      id: 's-fee-bulk',
      date: '2026-07-07',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 0,
      chipPrice: 100,
      feeSplitMode: 'equal',
    });
    // チップ: p3=+30(+3000P), p4=-30(-3000P)
    // 初期場代立替: p1=3000, p2=0, p3=1000, p4=1000, p5=0 (場代総額=5000P, 均等負担1000Pずつ)
    // 差引: p1=+2000, p2=-1000, p3=+3000, p4=-3000, p5=-1000 -> 移動: p4->p3(3000), p2->p1(1000), p5->p1(1000)
    store.updateSessionChips('s-fee-bulk', { p1: 0, p2: 0, p3: 30, p4: -30, p5: 0 });
    store.updateSessionFeePayments('s-fee-bulk', { p1: 3000, p2: 0, p3: 1000, p4: 1000, p5: 0 });
    assert.equal(store.toggleTransferSettled('s-fee-bulk', 'p4', 'p3'), true);
    assert.equal(store.toggleTransferSettled('s-fee-bulk', 'p2', 'p1'), true);

    // 1回の確定で p1: 3000 -> -3000, p2: 0 -> 6000 を一括更新する
    // （逐次更新すると p1 更新直後に場代総額=-1000P<0P となり完了チェックが全消去される順序だが、一括更新では最終結果で不変な p4->p3(3000P) の完了チェックが保持される）
    const beforeSaves = saveCount;
    store.updateSessionFeePayments('s-fee-bulk', { p1: -3000, p2: 6000, p3: 1000, p4: 1000, p5: 0 });
    assert.equal(saveCount, beforeSaves + 1);
    assert.equal(session.feePaidOf('p1'), -3000);
    assert.equal(session.feePaidOf('p2'), 6000);

    const afterBulk = store.settleSession('s-fee-bulk');
    assert.equal(afterBulk.totalFee(), 5000);
    assert.equal(afterBulk.hasNegativeTotalFee(), false);
    assert.equal(afterBulk.findTransfer('p4', 'p3').isSettled(), true);
    assert.equal(afterBulk.findTransfer('p1', 'p2').amount(), 4000);
    assert.equal(afterBulk.findTransfer('p1', 'p2').isSettled(), false);

    // 不正値混在・欠落メンバー・セッション外メンバー・非オブジェクトはいずれも既存値を変更せずエラー停止する
    const savesBeforeInvalid = saveCount;
    assert.throws(
      () => store.updateSessionFeePayments('s-fee-bulk', { p1: 1000, p2: 1.5, p3: 1000, p4: 1000, p5: 0 }),
      /1P単位の整数/
    );
    assert.throws(
      () => store.updateSessionFeePayments('s-fee-bulk', { p1: 1000, p2: 2000, p3: 1000, p4: 1000 }),
      /不足している/
    );
    assert.throws(
      () => store.updateSessionFeePayments('s-fee-bulk', { p1: 1000, p2: 2000, p3: 1000, p4: 1000, p5: 0, p9: 0 }),
      /セッション外のプレイヤー/
    );
    assert.throws(() => store.updateSessionFeePayments('s-fee-bulk', null), /オブジェクトである必要がある/);
    assert.throws(() => store.updateSessionFeePayments('s-fee-bulk', []), /オブジェクトである必要がある/);
    assert.equal(saveCount, savesBeforeInvalid);
    assert.equal(session.feePaidOf('p1'), -3000);
    assert.equal(session.feePaidOf('p2'), 6000);
  });
});

describe('複数対局一括マージ取込ルール (RULE-00400-012 / SCN-MJA-016)', () => {
  it('RULE-00400-012: 全バックアップJSONからの一括マージでバッチ横断プレイヤー統合・新規ルール先頭群配置・未参照台帳除外・既存自分維持・1回保存を検証する', () => {
    // 送り元端末: 素点2対局（新規カスタムルール2種＋既存プリセット1種、うち1種は既存ルールとID衝突・設定違い）＋ポイント1対局＋対局未参照の余剰プレイヤー・余剰ルール
    const srcStore = new JanboStore();
    srcStore.initializeEmpty({ confirmed: true });
    srcStore.registerInitialSelfPlayer({ id: 'src-p1', name: '祥吾' });
    srcStore.addPlayer({ id: 'src-p2', name: 'ふじ' });
    srcStore.addPlayer({ id: 'src-p3', name: '山上理久' });
    srcStore.addPlayer({ id: 'src-p4', name: '亀井' });
    srcStore.addPlayer({ id: 'src-p5', name: 'たくや' });
    srcStore.addPlayer({ id: 'src-unused', name: '未参加太郎' });

    // 既存プリセット rule-one-three と同一IDだが設定違いにするため、カスタムルール2種と未参照ルール1種を登録
    srcStore.addRule({
      id: 'rule-batch-1',
      name: 'セット独自ルールA',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [25, 5, -5, -25],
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
    srcStore.addRule({
      id: 'rule-conflict-id',
      name: 'セット独自ルールB',
      startPoints: 30000,
      returnPoints: 30000,
      uma: [20, 10, -10, -20],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'seat',
      tobiEnabled: false,
      tobiBonus: 0,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });
    srcStore.addRule({
      id: 'rule-unused',
      name: '未使用ルール',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [40, 10, -10, -40],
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

    // 対局1: 素点入力（rule-batch-1、トビ相手あり＋移動完了チェックあり）
    srcStore.createSession({
      id: 'sess-b1',
      date: '2026-08-01',
      memo: '夏合宿1日目',
      inputMode: 'raw',
      ruleId: 'rule-batch-1',
      playerIds: ['src-p1', 'src-p2', 'src-p3', 'src-p4'],
      rate: 100,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('sess-b1', {
      id: 'g-b1-1',
      entries: [
        { playerId: 'src-p1', seatOrder: 0, rawScore: 45000, bustedBy: null, yakitori: false },
        { playerId: 'src-p2', seatOrder: 1, rawScore: 35000, bustedBy: null, yakitori: false },
        { playerId: 'src-p3', seatOrder: 2, rawScore: 25000, bustedBy: null, yakitori: false },
        { playerId: 'src-p4', seatOrder: 3, rawScore: -5000, bustedBy: 'src-p1', yakitori: false },
      ],
    });
    srcStore.updateSessionChips('sess-b1', { 'src-p1': 2, 'src-p2': 0, 'src-p3': 0, 'src-p4': -2 });
    const srcB1Settle = srcStore.settleSession('sess-b1');
    const firstTransfer = srcB1Settle.transferAt(0);
    srcStore.toggleTransferSettled('sess-b1', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId());

    // 対局2: 素点入力（rule-conflict-id、新規プレイヤー src-p3 を再参照＋src-p5 新規追加、負の場代立替・場代総額<0Pを含む）
    srcStore.createSession({
      id: 'sess-b2',
      date: '2026-08-02',
      memo: '',
      inputMode: 'raw',
      ruleId: 'rule-conflict-id',
      playerIds: ['src-p1', 'src-p3', 'src-p4', 'src-p5'],
      rate: 50,
      chipPrice: 100,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('sess-b2', {
      id: 'g-b2-1',
      entries: [
        { playerId: 'src-p1', seatOrder: 0, rawScore: 40000, bustedBy: null, yakitori: false },
        { playerId: 'src-p3', seatOrder: 1, rawScore: 32000, bustedBy: null, yakitori: false },
        { playerId: 'src-p4', seatOrder: 2, rawScore: 28000, bustedBy: null, yakitori: false },
        { playerId: 'src-p5', seatOrder: 3, rawScore: 20000, bustedBy: null, yakitori: false },
      ],
    });
    srcStore.updateSessionFeePayments('sess-b2', {
      'src-p1': -500,
      'src-p3': 0,
      'src-p4': 0,
      'src-p5': 0,
    });

    // 対局3: ポイント入力（rule-batch-1 の再参照はなし、src-p5 を再参照）
    srcStore.createSession({
      id: 'sess-b3',
      date: '2026-08-03',
      memo: 'ポイント記録',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['src-p1', 'src-p2', 'src-p3', 'src-p5'],
      rate: 100,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });
    srcStore.addHalfGame('sess-b3', {
      id: 'g-b3-1',
      entries: [
        { playerId: 'src-p1', seatOrder: 0, rawScore: null, directPoint: 30, bustedBy: null, yakitori: false },
        { playerId: 'src-p2', seatOrder: 1, rawScore: null, directPoint: 10, bustedBy: null, yakitori: false },
        { playerId: 'src-p3', seatOrder: 2, rawScore: null, directPoint: -10, bustedBy: null, yakitori: false },
        { playerId: 'src-p5', seatOrder: 3, rawScore: null, directPoint: -30, bustedBy: null, yakitori: false },
      ],
    });

    const backupJson = srcStore.exportJson();

    // 受け取り先端末: 既存プレイヤー3名（祥吾・ふじ・黒瀬、「自分」=黒瀬）、既存カスタムルール rule-conflict-id（設定違い）、既存1対局
    let saveCount = 0;
    const countingStorage = {
      data: new Map(),
      getItem(k) {
        return this.data.has(k) ? this.data.get(k) : null;
      },
      setItem(k, v) {
        saveCount += 1;
        this.data.set(k, String(v));
      },
      removeItem(k) {
        this.data.delete(k);
      },
    };
    const destStore = new JanboStore({ storage: countingStorage });
    destStore.initializeEmpty({ confirmed: true });
    destStore.registerInitialSelfPlayer({ id: 'dest-self', name: '黒瀬' });
    destStore.addPlayer({ id: 'dest-p1', name: '祥吾' });
    destStore.addPlayer({ id: 'dest-p2', name: 'ふじ' });
    destStore.addPlayer({ id: 'dest-p4', name: 'ぜに' });
    destStore.addRule({
      id: 'rule-conflict-id',
      name: '既存側同名ID別設定ルール',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [15, 5, -5, -15],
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
    destStore.createSession({
      id: 'sess-existing',
      date: '2026-07-01',
      memo: '既存対局',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      playerIds: ['dest-self', 'dest-p1', 'dest-p2', 'dest-p4'],
      rate: 100,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });

    // 事前計画（confirmed: false）は既存データを一切変更しない
    const savesBeforePlan = saveCount;
    const preview = destStore.importBatchSessions([backupJson], { confirmed: false });
    assert.equal(preview.validated, true);
    assert.equal(preview.imported, false);
    assert.equal(preview.plan instanceof BatchSessionImportPlan, true);
    assert.equal(preview.plan.sourceKind(), 'backup');
    assert.equal(preview.plan.fileCount(), 1);
    assert.equal(preview.plan.totalSessionCount(), 3);
    assert.equal(preview.plan.totalGameCount(), 3);
    assert.equal(preview.plan.hasAnyConflict(), false);
    assert.equal(preview.plan.canMerge(), true);
    assert.equal(saveCount, savesBeforePlan);

    const resolvedPreview = preview.plan.resolveForMode('add');
    assert.deepEqual(resolvedPreview.matchedPlayerNames, ['祥吾', 'ふじ']);
    assert.deepEqual(
      resolvedPreview.newPlayerSpecs.map((p) => p.name),
      ['山上理久', '亀井', 'たくや']
    );
    assert.deepEqual(
      resolvedPreview.newRuleCandidates.map((r) => r.name()),
      ['セット独自ルールA', 'セット独自ルールB']
    );

    // 確定マージ実行（永続保存は1回のみ）
    const result = destStore.importBatchSessions([backupJson], { confirmed: true, conflictMode: 'add' });
    assert.equal(result.imported, true);
    assert.equal(saveCount, savesBeforePlan + 1);
    assert.deepEqual(result.importedSessionIds, ['sess-b1', 'sess-b2', 'sess-b3']);

    // 既存の「自分」設定（黒瀬）は変更されない・未参照プレイヤー/未参照ルールは追加されない
    assert.equal(destStore.selfPlayerId(), 'dest-self');
    assert.equal(destStore.currentSessionId(), 'sess-b3');
    assert.equal(destStore.players().count(), 7);
    assert.equal(destStore.players().findByName('未参加太郎'), null);
    assert.equal(destStore.sessions().count(), 4);

    // 新規カスタムルール2種はバッチ内出現順で計算ルール台帳の先頭群（1件目・2件目）へ配置され、ID衝突ルールは別ID採番される
    const destRuleList = [...destStore.rules()];
    assert.equal(destRuleList[0].name(), 'セット独自ルールA');
    assert.equal(destRuleList[0].isPreset(), false);
    assert.equal(destRuleList[1].name(), 'セット独自ルールB');
    assert.equal(destRuleList[1].isPreset(), false);
    assert.notEqual(destRuleList[1].id(), 'rule-conflict-id');
    assert.equal(destStore.rules().getById('rule-conflict-id').name(), '既存側同名ID別設定ルール');
    assert.equal(destRuleList.some((r) => r.name() === '未使用ルール'), false);

    // バッチ横断で同一新規プレイヤーIDへ統一され、飛ばし相手・移動完了状態・負の場代総額も整合復元されている
    const rikuId = destStore.players().findByName('山上理久').id();
    const kameiId = destStore.players().findByName('亀井').id();
    const takuyaId = destStore.players().findByName('たくや').id();
    const b1 = destStore.sessions().getById('sess-b1');
    assert.equal(b1.hasParticipant('dest-p1'), true);
    assert.equal(b1.hasParticipant('dest-p2'), true);
    assert.equal(b1.hasParticipant(rikuId), true);
    assert.equal(b1.hasParticipant(kameiId), true);
    const b1Game = [...b1.gamesIterable()][0];
    assert.equal(b1Game.entryFor(kameiId).bustedBy(), 'dest-p1');
    const destB1Settle = destStore.settleSession('sess-b1');
    assert.equal(destB1Settle.transferAt(0).isSettled(), true);
    assert.equal(destStore.settleSession('sess-b2').hasNegativeTotalFee(), true);
    assert.equal(destStore.sessions().getById('sess-b2').hasParticipant(rikuId), true);
    assert.equal(destStore.sessions().getById('sess-b3').hasParticipant(takuyaId), true);
    assert.equal(destStore.sessions().getById('sess-b3').isPointInput(), true);
  });

  it('RULE-00400-012: 複数ファイル混在選択時の衝突解決3方式（skip / overwrite / duplicate）、スキップ専用台帳非追加、全件スキップ、半荘ID衝突回避を検証する', () => {
    const srcA = new JanboStore();
    srcA.initializeEmpty({ confirmed: true });
    srcA.addPlayer({ id: 'a1', name: '東家' });
    srcA.addPlayer({ id: 'a2', name: '南家' });
    srcA.addPlayer({ id: 'a3', name: '西家' });
    srcA.addPlayer({ id: 'a4', name: 'スキップ専用太郎' });
    srcA.addRule({
      id: 'rule-skip-only',
      name: 'スキップ専用ルール',
      startPoints: 25000,
      returnPoints: 30000,
      uma: [35, 10, -10, -35],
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
    srcA.createSession({
      id: 'sess-shared',
      date: '2026-09-01',
      memo: '更新版メモ',
      inputMode: 'raw',
      ruleId: 'rule-skip-only',
      playerIds: ['a1', 'a2', 'a3', 'a4'],
      rate: 100,
      chipPrice: 100,
      feeSplitMode: 'equal',
    });
    srcA.addHalfGame('sess-shared', {
      id: 'g-collide-other',
      entries: [
        { playerId: 'a1', seatOrder: 0, rawScore: 40000, bustedBy: null, yakitori: false },
        { playerId: 'a2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
        { playerId: 'a3', seatOrder: 2, rawScore: 20000, bustedBy: null, yakitori: false },
        { playerId: 'a4', seatOrder: 3, rawScore: 10000, bustedBy: null, yakitori: false },
      ],
    });
    const sessionJsonConflict = srcA.exportSessionJson('sess-shared');

    const srcB = new JanboStore();
    srcB.initializeEmpty({ confirmed: true });
    srcB.addPlayer({ id: 'b1', name: '東家' });
    srcB.addPlayer({ id: 'b2', name: '南家' });
    srcB.addPlayer({ id: 'b3', name: '西家' });
    srcB.addPlayer({ id: 'b4', name: '新規参加者' });
    srcB.createSession({
      id: 'sess-new-from-file',
      date: '2026-09-02',
      memo: '新規対局',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['b1', 'b2', 'b3', 'b4'],
      rate: 50,
      chipPrice: 100,
      feeSplitMode: 'equal',
    });
    srcB.addHalfGame('sess-new-from-file', {
      id: 'g-collide-other',
      entries: [
        { playerId: 'b1', seatOrder: 0, rawScore: null, directPoint: 20, bustedBy: null, yakitori: false },
        { playerId: 'b2', seatOrder: 1, rawScore: null, directPoint: 10, bustedBy: null, yakitori: false },
        { playerId: 'b3', seatOrder: 2, rawScore: null, directPoint: -10, bustedBy: null, yakitori: false },
        { playerId: 'b4', seatOrder: 3, rawScore: null, directPoint: -20, bustedBy: null, yakitori: false },
      ],
    });
    const backupJsonNew = srcB.exportJson();

    const makeDestStore = () => {
      const store = new JanboStore();
      store.initializeEmpty({ confirmed: true });
      store.registerInitialSelfPlayer({ id: 'd1', name: '東家' });
      store.addPlayer({ id: 'd2', name: '南家' });
      store.addPlayer({ id: 'd3', name: '西家' });
      store.addPlayer({ id: 'd4', name: '北家' });
      // 既存別セッションに g-collide-other を持たせて半荘ID衝突回避を検証
      store.createSession({
        id: 'sess-other',
        date: '2026-08-20',
        memo: '他セッション',
        inputMode: 'point',
        ruleId: null,
        playerIds: ['d1', 'd2', 'd3', 'd4'],
        rate: 50,
        chipPrice: 100,
        feeSplitMode: 'equal',
      });
      store.addHalfGame('sess-other', {
        id: 'g-collide-other',
        entries: [
          { playerId: 'd1', seatOrder: 0, rawScore: null, directPoint: 10, bustedBy: null, yakitori: false },
          { playerId: 'd2', seatOrder: 1, rawScore: null, directPoint: 0, bustedBy: null, yakitori: false },
          { playerId: 'd3', seatOrder: 2, rawScore: null, directPoint: 0, bustedBy: null, yakitori: false },
          { playerId: 'd4', seatOrder: 3, rawScore: null, directPoint: -10, bustedBy: null, yakitori: false },
        ],
      });
      store.createSession({
        id: 'sess-shared',
        date: '2026-09-01',
        memo: '既存版メモ',
        inputMode: 'point',
        ruleId: null,
        playerIds: ['d1', 'd2', 'd3', 'd4'],
        rate: 50,
        chipPrice: 100,
        feeSplitMode: 'equal',
      });
      return store;
    };

    // 1. skip: スキップされた対局専用のプレイヤー・ルールは追加されず、未衝突対局のみ追加・半荘ID重複回避される
    const destSkip = makeDestStore();
    const skipRes = destSkip.importBatchSessions([sessionJsonConflict, backupJsonNew], {
      confirmed: true,
      conflictMode: 'skip',
    });
    assert.equal(skipRes.resolved.skippedCount, 1);
    assert.equal(skipRes.resolved.addedCount, 1);
    assert.equal(skipRes.resolved.targetSessionCount, 1);
    assert.equal(destSkip.sessions().getById('sess-shared').memo(), '既存版メモ');
    assert.equal(destSkip.players().findByName('スキップ専用太郎'), null);
    assert.equal([...destSkip.rules()].some((r) => r.name() === 'スキップ専用ルール'), false);
    assert.ok(destSkip.players().findByName('新規参加者'));
    const addedNewGameId = [...destSkip.sessions().getById('sess-new-from-file').gamesIterable()][0].id();
    assert.notEqual(addedNewGameId, 'g-collide-other');

    // 2. 全件衝突で skip: 既存データ無変更で正常終了
    const destAllSkip = makeDestStore();
    const beforeSnapshot = destAllSkip.exportJson();
    const allSkipRes = destAllSkip.importBatchSessions([sessionJsonConflict], {
      confirmed: true,
      conflictMode: 'skip',
      sourceKind: 'files',
    });
    assert.equal(allSkipRes.imported, true);
    assert.equal(allSkipRes.resolved.targetSessionCount, 0);
    assert.equal(allSkipRes.resolved.skippedCount, 1);
    assert.deepEqual(allSkipRes.importedSessionIds, []);
    assert.equal(destAllSkip.exportJson(), beforeSnapshot);

    // 3. overwrite: 衝突対局を上書き＋未衝突対局を追加、全セッション横断で半荘IDが一意
    const destOverwrite = makeDestStore();
    const ovRes = destOverwrite.importBatchSessions([sessionJsonConflict, backupJsonNew], {
      confirmed: true,
      conflictMode: 'overwrite',
    });
    assert.equal(ovRes.resolved.overwrittenCount, 1);
    assert.equal(ovRes.resolved.addedCount, 1);
    assert.equal(destOverwrite.sessions().getById('sess-shared').memo(), '更新版メモ');
    assert.ok(destOverwrite.players().findByName('スキップ専用太郎'));
    assert.equal([...destOverwrite.rules()][0].name(), 'スキップ専用ルール');
    const allGameIdsOv = [];
    for (const s of destOverwrite.sessions()) {
      for (const g of s.gamesIterable()) allGameIdsOv.push(g.id());
    }
    assert.equal(new Set(allGameIdsOv).size, allGameIdsOv.length);

    // 4. duplicate: 衝突対局を新対局ID・新半荘IDで追加し既存対局は保持
    const destDup = makeDestStore();
    const dupRes = destDup.importBatchSessions([sessionJsonConflict, backupJsonNew], {
      confirmed: true,
      conflictMode: 'duplicate',
    });
    assert.equal(dupRes.resolved.duplicatedCount, 1);
    assert.equal(dupRes.resolved.addedCount, 1);
    assert.equal(destDup.sessions().count(), 4);
    assert.equal(destDup.sessions().getById('sess-shared').memo(), '既存版メモ');
    const duplicatedId = dupRes.importedSessionIds[0];
    assert.notEqual(duplicatedId, 'sess-shared');
    assert.equal(destDup.sessions().getById(duplicatedId).memo(), '更新版メモ');
    const allGameIdsDup = [];
    for (const s of destDup.sessions()) {
      for (const g of s.gamesIterable()) allGameIdsDup.push(g.id());
    }
    assert.equal(new Set(allGameIdsDup).size, allGameIdsDup.length);
  });

  it('RULE-00400-012: 選択ファイル内ID重複・一部ファイル破損・0件対局・衝突解決方式不正で既存データを変更せず停止することを検証する', () => {
    const src = new JanboStore();
    src.initializeEmpty({ confirmed: true });
    src.addPlayer({ id: 'p1', name: '東家' });
    src.addPlayer({ id: 'p2', name: '南家' });
    src.addPlayer({ id: 'p3', name: '西家' });
    src.addPlayer({ id: 'p4', name: '北家' });
    src.createSession({
      id: 'sess-dup-check',
      date: '2026-09-10',
      memo: '',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
      feeSplitMode: 'equal',
    });
    const sessionJson = src.exportSessionJson('sess-dup-check');
    const backupWithSession = src.exportJson();

    const emptyStore = new JanboStore();
    emptyStore.initializeEmpty({ confirmed: true });
    const emptyBackupJson = emptyStore.exportJson();

    const dest = new JanboStore();
    dest.initializeEmpty({ confirmed: true });
    dest.importJson(backupWithSession, { confirmed: true });
    const snapshot = dest.exportJson();

    // 複数ファイル内に同一対局IDが重複している場合はエラー停止
    assert.throws(
      () => dest.planBatchSessionImport([sessionJson, backupWithSession]),
      /同一の対局セッションIDが重複/
    );

    // 複数ファイル中1件に不正JSONや未定義exportTypeが混在している場合はエラー停止
    assert.throws(
      () => dest.planBatchSessionImport([sessionJson, '{broken']),
      /JSON構文が不正/
    );
    assert.throws(
      () => dest.planBatchSessionImport([sessionJson, JSON.stringify({ exportType: 'unknown' })]),
      /未定義のJSONエクスポート種別/
    );

    // 複数ファイル同時選択で抽出対局が0件の場合はエラー停止
    assert.throws(
      () => dest.planBatchSessionImport([emptyBackupJson, emptyBackupJson]),
      /取り込み対象の対局が含まれていない/
    );

    // 単一バックアップで対局0件は canMerge()=false、確定マージ実行はエラー停止
    const emptyPlan = dest.planBatchSessionImport([emptyBackupJson], { sourceKind: 'backup' });
    assert.equal(emptyPlan.canMerge(), false);
    assert.throws(
      () => dest.importBatchSessions([emptyBackupJson], { confirmed: true, sourceKind: 'backup' }),
      /取り込み対象の対局が0件/
    );

    // 衝突ありで conflictMode 未指定・add・未知値はエラー停止
    assert.throws(
      () => dest.importBatchSessions([sessionJson], { confirmed: true, sourceKind: 'files' }),
      /衝突解決方式/
    );
    assert.throws(
      () => dest.importBatchSessions([sessionJson], { confirmed: true, conflictMode: 'add', sourceKind: 'files' }),
      /衝突解決方式/
    );
    assert.throws(
      () => dest.importBatchSessions([sessionJson], { confirmed: true, conflictMode: 'invalid', sourceKind: 'files' }),
      /衝突解決方式/
    );

    // 衝突なしで skip を指定した場合はエラー停止
    const cleanDest = new JanboStore();
    cleanDest.initializeEmpty({ confirmed: true });
    assert.throws(
      () => cleanDest.importBatchSessions([sessionJson], { confirmed: true, conflictMode: 'skip', sourceKind: 'files' }),
      /未定義の衝突解決方式/
    );

    // いずれの異常系後も既存データは無傷である
    assert.equal(dest.exportJson(), snapshot);
  });
});

describe('対局別ルール調整 (RuleAdjustment) と対局一覧メンバー名検索フィルタ (RULE-00100-001 / RULE-00500-004)', () => {
  it('RULE-00100-001: RuleAdjustment の4群検証・ベース一致時null正規化・ルール台帳非増加・計算/集計/JSON入出力互換を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    for (const [id, name] of [
      ['p1', '祥吾'],
      ['p2', 'ふじ'],
      ['p3', '亀井'],
      ['p4', 'ぜに'],
    ]) {
      store.addPlayer({ id, name });
    }
    store.setSelfPlayer('p1');
    const initialRuleCount = store.rules().count();
    const baseRule = store.rules().getById('rule-one-three');

    // ベースルールと全項目一致時は normalizeFor により null へ正規化される
    const noDiff = new RuleAdjustment({
      roundingUnit: baseRule.roundingUnit(),
      roundingMethod: baseRule.roundingMethod(),
      tieRule: baseRule.tieRule(),
      tobiEnabled: baseRule.tobiEnabled(),
      tobiBonus: baseRule.tobiBonus(),
      hakoshita: baseRule.hakoshita(),
      yakitoriEnabled: baseRule.yakitoriEnabled(),
      yakitoriPenalty: baseRule.yakitoriPenalty(),
      yakitoriMode: baseRule.yakitoriMode(),
    }).normalizeFor(baseRule);
    assert.equal(noDiff, null);

    // 許可外キー・空オブジェクト・端数片側欠落・負値・未知区分値はエラーで拒否される
    assert.throws(() => new RuleAdjustment({}), /1項目以上の差分指定/);
    assert.throws(() => new RuleAdjustment({ startPoints: 30000 }), /許可されていない項目/);
    assert.throws(() => new RuleAdjustment({ roundingUnit: 100 }), /両方まとめて指定/);
    assert.throws(() => new RuleAdjustment({ tieRule: 'unknown' }), /未定義の同点処理区分/);
    assert.throws(() => new RuleAdjustment({ tobiBonus: -10 }), /トビ賞ptは0以上/);
    assert.throws(() => new RuleAdjustment({ yakitoriPenalty: -5 }), /焼き鳥ペナルティptは0以上/);

    // 4群すべてをベースルールから調整した対局を作成（ルール台帳は増えない）
    const adjustment = new RuleAdjustment({
      roundingUnit: 100,
      roundingMethod: 'none',
      tieRule: 'seat',
      tobiEnabled: true,
      tobiBonus: 20,
      hakoshita: false,
      yakitoriEnabled: true,
      yakitoriPenalty: 15,
      yakitoriMode: 'top',
    }).normalizeFor(baseRule);
    assert.ok(adjustment instanceof RuleAdjustment);

    const session = store.createSession({
      id: 'sess-adj-1',
      date: '2026-12-30',
      ruleId: 'rule-one-three',
      ruleAdjustment: adjustment,
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    assert.equal(store.rules().count(), initialRuleCount, '対局別ルール調整で計算ルール台帳は増えない');
    assert.equal(session.hasRuleAdjustment(), true);

    // 直近の素点入力対局のルール調整が次の新規対局ドラフトへ引き継がれる
    const nextDraft = store.createDefaultSessionDraft('2026-12-31');
    assert.equal(nextDraft.ruleId, 'rule-one-three');
    assert.ok(nextDraft.ruleAdjustment instanceof RuleAdjustment);
    assert.deepEqual(nextDraft.ruleAdjustment.toRecord(), adjustment.toRecord());

    const effective = session.resolveRule(store.rules());
    assert.equal(effective.roundingUnit(), 100);
    assert.equal(effective.roundingMethod(), 'none');
    assert.equal(effective.tieRule(), 'seat');
    assert.equal(effective.tobiBonus().value(), 20);
    assert.equal(effective.hakoshita(), false);
    assert.equal(effective.yakitoriEnabled(), true);
    assert.equal(effective.yakitoriPenalty().value(), 15);
    assert.match(effective.formatAdjustmentSummary(), /焼鳥:15pt.*飛賞:20pt・箱下なし.*同点:席順優先.*100点まで/);

    // 調整後ルール（100点まで・席順優先・箱下なし・トビ賞20pt・焼き鳥15pt）で半荘計算される
    const game = store.addHalfGame('sess-adj-1', {
      id: 'g-adj-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 45300, bustedBy: null, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 28700, bustedBy: null, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 28700, bustedBy: null, yakitori: true },
        { playerId: 'p4', seatOrder: 3, rawScore: -2700, bustedBy: 'p1', yakitori: true },
      ],
    });
    const calc = game.calculate(effective);
    // p2とp3は28700同点で席順優先によりp2=2位(+10), p3=3位(-10)
    assert.equal(calc.entryResultFor('p2').rank, 2);
    assert.equal(calc.entryResultFor('p3').rank, 3);
    assert.equal(calc.entryResultFor('p4').tobiPoint.value(), -20);
    assert.equal(calc.entryResultFor('p1').tobiPoint.value(), 20);
    assert.equal(calc.entryResultFor('p3').yakitoriPoint.value(), -15);
    assert.equal(calc.entryResultFor('p4').yakitoriPoint.value(), -15);
    assert.equal(calc.entryResultFor('p1').yakitoriPoint.value(), 30);
    assert.equal(calc.pointSum.isZero(), true);

    // ポイント入力セッションに ruleAdjustment を指定するとエラーで拒否される
    assert.throws(
      () =>
        store.createSession({
          id: 'sess-pt-invalid',
          date: '2026-12-30',
          inputMode: 'point',
          ruleId: null,
          ruleAdjustment: adjustment,
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 100,
        }),
      /ポイント入力の対局セッションに対局別ルール調整は指定できない/
    );

    // 全バックアップJSONおよび単一対局JSONの入出力で ruleAdjustment が欠損なく保持され、他端末でもルール台帳が増えない
    const backupJson = store.exportJson();
    const restored = new JanboStore();
    restored.importJson(backupJson, { confirmed: true });
    assert.equal(restored.rules().count(), initialRuleCount);
    assert.equal(restored.sessions().getById('sess-adj-1').hasRuleAdjustment(), true);
    assert.deepEqual(
      restored.sessions().getById('sess-adj-1').ruleAdjustment().toRecord(),
      adjustment.toRecord()
    );

    const sessionJson = store.exportSessionJson('sess-adj-1');
    const otherDevice = new JanboStore();
    otherDevice.initializeEmpty({ confirmed: true });
    const importRes = otherDevice.importSessionJson(sessionJson, { confirmed: true });
    assert.equal(importRes.imported, true);
    assert.equal(otherDevice.rules().count(), initialRuleCount, '単一対局JSON取込時もベースルールへ紐付きルール台帳は増えない');
    assert.equal(otherDevice.sessions().getById('sess-adj-1').hasRuleAdjustment(), true);
    assert.deepEqual(
      otherDevice.sessions().getById('sess-adj-1').ruleAdjustment().toRecord(),
      adjustment.toRecord()
    );

    // 旧形式バックアップJSON（ruleAdjustment項目なし）の互換読込と、ベース一致調整の手編集JSON正規化
    const legacyBackup = JSON.parse(backupJson);
    delete legacyBackup.sessions[0].ruleAdjustment;
    legacyBackup.halfGames = [];
    legacyBackup.halfGameEntries = [];
    const legacyStore = new JanboStore();
    legacyStore.importJson(JSON.stringify(legacyBackup), { confirmed: true });
    assert.equal(legacyStore.sessions().getById('sess-adj-1').hasRuleAdjustment(), false);

    const redundantBackup = JSON.parse(backupJson);
    redundantBackup.sessions[0].ruleAdjustment = {
      tieRule: baseRule.tieRule(),
      roundingUnit: baseRule.roundingUnit(),
      roundingMethod: baseRule.roundingMethod(),
    };
    redundantBackup.halfGames = [];
    redundantBackup.halfGameEntries = [];
    const redundantStore = new JanboStore();
    redundantStore.importJson(JSON.stringify(redundantBackup), { confirmed: true });
    assert.equal(redundantStore.sessions().getById('sess-adj-1').hasRuleAdjustment(), false);

    // 複数対局一括マージ（importBatchSessions）でも ruleAdjustment が保持され、ルール台帳は増えない
    const batchDest = new JanboStore();
    batchDest.initializeEmpty({ confirmed: true });
    const batchRes = batchDest.importBatchSessions([backupJson], {
      confirmed: true,
      sourceKind: 'backup',
    });
    assert.equal(batchRes.imported, true);
    assert.equal(batchDest.rules().count(), initialRuleCount);
    assert.equal(batchDest.sessions().getById('sess-adj-1').hasRuleAdjustment(), true);

    // PlayerCareerDetail（飛び率）は実効ルール（ベース＋ruleAdjustment）を参照する（Mリーグ=トビOFFにトビON調整）
    const careerStore = new JanboStore();
    careerStore.initializeEmpty({ confirmed: true });
    for (const [id, name] of [
      ['p1', '祥吾'],
      ['p2', 'ふじ'],
      ['p3', '亀井'],
      ['p4', 'ぜに'],
    ]) {
      careerStore.addPlayer({ id, name });
    }
    careerStore.createSession({
      id: 'sess-tobi-adj',
      date: '2026-12-28',
      ruleId: 'rule-mleague',
      ruleAdjustment: { tobiEnabled: true, tobiBonus: 10, hakoshita: true },
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    careerStore.addHalfGame('sess-tobi-adj', {
      id: 'g-tobi-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 45000, bustedBy: null, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 27000, bustedBy: null, yakitori: false },
        { playerId: 'p4', seatOrder: 3, rawScore: -2000, bustedBy: 'p1', yakitori: false },
      ],
    });
    const careerP4 = careerStore.playerCareerDetail({ playerId: 'p4', referenceDate: '2026-12-31' });
    assert.equal(careerP4.tobiRateText(), '100.0%');

    // ベースルール更新（updateRule）時に ruleAdjustment を維持した実効ルールで完了状態同期が走る
    const firstTransfer = careerStore.settleSession('sess-tobi-adj').transferAt(0);
    careerStore.toggleTransferSettled('sess-tobi-adj', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId());
    assert.equal(careerStore.settleSession('sess-tobi-adj').transferAt(0).isSettled(), true);
    const mlRule = careerStore.rules().getById('rule-mleague');
    careerStore.updateRule('rule-mleague', {
      ...mlRule.toRecord(),
      uma: [20, 10, -10, -20],
    });
    assert.equal(careerStore.sessions().getById('sess-tobi-adj').hasRuleAdjustment(), true);
    assert.equal(careerStore.settleSession('sess-tobi-adj').transferAt(0).isSettled(), false);

    // updateSettings でベース計算ルールを変更すると ruleAdjustment がリセットされる
    careerStore.updateSessionSettings('sess-tobi-adj', {
      date: '2026-12-28',
      memo: '',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
    });
    assert.equal(careerStore.sessions().getById('sess-tobi-adj').hasRuleAdjustment(), false);
  });

  it('RULE-00500-004: GameSessionList.filter のメンバー名検索（単一・複数AND・大小無視・期間/ルール併用・型異常）を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    for (const [id, name] of [
      ['p1', 'Alice'],
      ['p2', 'ふじ'],
      ['p3', '亀井'],
      ['p4', 'ぜに'],
      ['p5', '黒瀬'],
    ]) {
      store.addPlayer({ id, name });
    }
    store.createSession({
      id: 's1',
      date: '2026-12-30',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    store.createSession({
      id: 's2',
      date: '2026-11-15',
      ruleId: 'rule-mleague',
      playerIds: ['p1', 'p2', 'p3', 'p5'],
      rate: 50,
      chipPrice: 100,
    });
    store.createSession({
      id: 's3',
      date: '2026-12-20',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 100,
    });

    assert.deepEqual(
      [...store.filterSessions({ memberQuery: 'alice' })].map((s) => s.id()),
      ['s1', 's2']
    );
    assert.deepEqual(
      [...store.filterSessions({ memberQuery: 'ふじ　黒瀬' })].map((s) => s.id()),
      ['s2', 's3']
    );
    assert.deepEqual(
      [...store.filterSessions({ memberQuery: '黒瀬', period: 'thisMonth', referenceDate: '2026-12-31' })].map(
        (s) => s.id()
      ),
      ['s3']
    );
    assert.deepEqual(
      [...store.filterSessions({ ruleId: GameSession.POINT_INPUT_FILTER_ID })].map((s) => s.id()),
      ['s3']
    );
    assert.throws(() => store.filterSessions({ memberQuery: 123 }), /メンバー検索語は文字列/);
  });
});


describe('3人麻雀セット対応 (Phase A: FOUR_PLAYER / THREE_PLAYER 両対応ドメインルール)', () => {
  it('GameFormat 区分クラスと小粒クラス（AverageRank / EffectiveRank / RankCounts）の3人セット対応および異常系を検証する', () => {
    assert.equal(domainExports.GameFormat, GameFormat);
    assert.deepEqual(
      [...GameFormat].map((f) => f.code()),
      ['FOUR_PLAYER', 'THREE_PLAYER']
    );
    assert.throws(() => new GameFormat({ code: 'FOUR_PLAYER' }), /GameFormat\.of/);

    const f4 = GameFormat.FOUR_PLAYER;
    const f3 = GameFormat.THREE_PLAYER;
    assert.equal(GameFormat.of('FOUR_PLAYER'), f4);
    assert.equal(GameFormat.of(f3), f3);
    assert.equal(f4.isFourPlayer(), true);
    assert.equal(f4.isThreePlayer(), false);
    assert.equal(f4.tableSize(), 4);
    assert.equal(f4.minParticipants(), 4);
    assert.equal(f4.maxParticipants(), 6);
    assert.equal(f4.maxSeatOrder(), 3);
    assert.equal(f4.maxRank(), 4);
    assert.deepEqual([...f4.ranksIterable()], [1, 2, 3, 4]);
    assert.equal(f4.expectedEffectiveRankSum(), 10);
    assert.equal(f4.expectedEffectiveRankHalves(), 20);
    assert.equal(f4.maxAverageRankHundredths(), 400);
    assert.equal(f4.defaultFeeSplitMode(4), 'equal');
    assert.equal(f4.defaultFeeSplitMode(5), 'games');
    assert.equal(f4.label(), '4人セット');
    assert.equal(f4.ruleTabLabel(), '4人用');
    assert.equal(f4.careerCardTitle(), '4人戦成績');
    assert.equal(f4.badgeLabel(), null);

    assert.equal(f3.isFourPlayer(), false);
    assert.equal(f3.isThreePlayer(), true);
    assert.equal(f3.tableSize(), 3);
    assert.equal(f3.minParticipants(), 3);
    assert.equal(f3.maxParticipants(), 5);
    assert.equal(f3.maxSeatOrder(), 2);
    assert.equal(f3.maxRank(), 3);
    assert.deepEqual([...f3.ranksIterable()], [1, 2, 3]);
    assert.equal(f3.expectedEffectiveRankSum(), 6);
    assert.equal(f3.expectedEffectiveRankHalves(), 12);
    assert.equal(f3.maxAverageRankHundredths(), 300);
    assert.equal(f3.defaultFeeSplitMode(3), 'equal');
    assert.equal(f3.defaultFeeSplitMode(4), 'games');
    assert.equal(f3.label(), '3人セット');
    assert.equal(f3.ruleTabLabel(), '3人用');
    assert.equal(f3.careerCardTitle(), '3人戦成績');
    assert.equal(f3.badgeLabel(), '三麻');

    for (const invalid of ['FREE_SOLO', 'all', '', null, undefined, 3, {}]) {
      assert.throws(() => GameFormat.of(invalid), /未定義の対局形式/);
    }

    // AverageRank: 3人セットは 1.00〜3.00 のみ許可、2.00 以下は positive・2.01 以上 (> 2.00) は negative
    assert.equal(f4.averageRankMidpointHundredths(), 250);
    assert.equal(f3.averageRankMidpointHundredths(), 200);
    const avg3Min = new AverageRank(1.0, { gameFormat: f3 });
    const avg3Mid = new AverageRank(2.0, { gameFormat: 'THREE_PLAYER' });
    const avg3OverMid = new AverageRank(2.01, { gameFormat: 'THREE_PLAYER' });
    const avg3Max = new AverageRank(3.0, { gameFormat: 'THREE_PLAYER' });
    assert.equal(avg3Min.format(), '1.00');
    assert.equal(avg3Min.displayTone('unsigned'), 'positive');
    assert.equal(avg3Mid.format(), '2.00');
    assert.equal(avg3Mid.displayTone('unsigned'), 'positive');
    assert.equal(avg3OverMid.format(), '2.01');
    assert.equal(avg3OverMid.displayTone('unsigned'), 'negative');
    assert.equal(avg3Max.format(), '3.00');
    assert.equal(avg3Max.displayTone('unsigned'), 'negative');
    assert.equal(avg3Max.gameFormat(), f3);
    assert.throws(() => new AverageRank(3.01, { gameFormat: 'THREE_PLAYER' }), /1\.00〜3\.00/);
    assert.throws(() => new AverageRank(0.99, { gameFormat: 'THREE_PLAYER' }), /1\.00〜3\.00/);
    assert.throws(() => new AverageRank(2.0, { gameFormat: null }), /未定義の対局形式/);

    // EffectiveRank: 3人セットは順位枠 1〜3、合計 6、平均着順上限 3.00
    const er12 = new EffectiveRank({ startRank: 1, endRank: 2 }, { gameFormat: 'THREE_PLAYER' });
    const er3 = new EffectiveRank({ startRank: 3, endRank: 3 }, { gameFormat: 'THREE_PLAYER' });
    assert.equal(er12.value(), 1.5);
    assert.equal(er3.value(), 3);
    assert.doesNotThrow(() => er12.add(er12).add(er3).validateHalfGameTotal('THREE_PLAYER'));
    assert.throws(() => er12.add(er12).add(er3).validateHalfGameTotal('FOUR_PLAYER'), /実効着順合計が10と一致しない/);
    assert.throws(
      () => new EffectiveRank({ startRank: 3, endRank: 4 }, { gameFormat: 'THREE_PLAYER' }),
      /順位枠が不正/
    );
    assert.throws(() => new EffectiveRank(10).validateHalfGameTotal('THREE_PLAYER'), /実効着順合計が6と一致しない/);
    assert.equal(new EffectiveRank(6).toAverageRank(2, 'THREE_PLAYER').format(), '3.00');
    assert.throws(() => new EffectiveRank(7).toAverageRank(2, 'THREE_PLAYER'), /1\.00〜3\.00/);

    // RankCounts: 3人セットは 1〜3着のみ（4着非ゼロ・rank=4参照・4Pとの合算を拒否、連対率は1〜2着）
    const rc3 = new RankCounts({ gameFormat: 'THREE_PLAYER', first: 2, second: 1, third: 2, gamesPlayed: 5 });
    assert.equal(rc3.gameFormat(), f3);
    assert.equal(rc3.maxRank(), 3);
    assert.deepEqual([...rc3.ranksIterable()], [1, 2, 3]);
    assert.equal(rc3.totalGames(), 5);
    assert.equal(rc3.shareRateOf(1).format(), '40.0%');
    assert.equal(rc3.shareRateOf(2).format(), '20.0%');
    assert.equal(rc3.shareRateOf(3).format(), '40.0%');
    assert.equal(rc3.rentaiRate().format(), '60.0%');
    assert.throws(() => rc3.countOf(4), /順位番号は1〜3/);
    assert.throws(() => rc3.addRank(4), /順位番号は1〜3/);
    assert.throws(() => rc3.shareRateOf(4), /順位番号は1〜3/);
    assert.throws(() => rc3.formatOf(4), /順位番号は1〜3/);
    assert.throws(() => rc3.displayToneOf(4), /順位番号は1〜3/);
    assert.throws(
      () => new RankCounts({ gameFormat: 'THREE_PLAYER', first: 1, fourth: 1 }),
      /3人セットの着順獲得回数に4着は指定できない/
    );
    assert.throws(
      () => rc3.add(new RankCounts({ gameFormat: 'FOUR_PLAYER', first: 1 })),
      /対局形式の異なる着順獲得回数/
    );
  });

  it('RULE-00400-004 & 013 & RULE-CMN-001 & 00400-006: 三麻プリセット3種・形式別ルール管理・4位ウマnull制約・旧形式互換読込と0件時末尾補充を検証する', () => {
    const store = new JanboStore({ storage: new MemoryStorage() });
    store.initializeEmpty({ confirmed: true });

    // プリセット8種（4人用5種 + 3人用3種）の内容検証
    const fourRules = store.rules().filterByFormat(GameFormat.FOUR_PLAYER);
    const threeRules = store.rules().filterByFormat(GameFormat.THREE_PLAYER);
    assert.equal(fourRules.count(), 5);
    assert.equal(threeRules.count(), 3);
    assert.deepEqual(
      [...threeRules].map((r) => r.id()),
      ['rule-sanma-0-20', 'rule-sanma-0-30', 'rule-sanma-simple']
    );

    const s020 = store.rules().getById('rule-sanma-0-20');
    assert.equal(s020.name(), '3麻0-20(トビあり・焼鳥なし)');
    assert.equal(s020.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(s020.gameFormatCode(), 'THREE_PLAYER');
    assert.equal(s020.isPreset(), true);
    assert.equal(s020.startPoints().value(), 35000);
    assert.equal(s020.returnPoints().value(), 40000);
    assert.equal(s020.expectedTotalScore().value(), 105000);
    assert.equal(s020.umaAt(0).value(), 20);
    assert.equal(s020.umaAt(1).value(), 0);
    assert.equal(s020.umaAt(2).value(), -20);
    assert.throws(() => s020.umaAt(3), /順位インデックスは0〜2/);
    assert.deepEqual(s020.toRecord().uma, [20, 0, -20, null]);
    assert.equal(s020.toRecord().gameFormat, 'THREE_PLAYER');
    assert.equal(s020.roundingUnit(), 1000);
    assert.equal(s020.roundingMethod(), 'goshya');
    assert.equal(s020.tieRule(), 'split');
    assert.equal(s020.tobiEnabled(), true);
    assert.equal(s020.tobiBonus().value(), 10);
    assert.equal(s020.hakoshita(), true);
    assert.equal(s020.yakitoriEnabled(), false);
    assert.equal(s020.yakitoriPenalty().value(), 0);

    const s030 = store.rules().getById('rule-sanma-0-30');
    assert.equal(s030.name(), '3麻0-30(トビあり・焼鳥なし)');
    assert.deepEqual(s030.toRecord().uma, [30, 0, -30, null]);
    assert.equal(s030.startPoints().value(), 35000);
    assert.equal(s030.returnPoints().value(), 40000);

    const sSimple = store.rules().getById('rule-sanma-simple');
    assert.equal(sSimple.name(), '3麻ウマなし(トビなし・焼鳥なし)');
    assert.equal(sSimple.startPoints().value(), 35000);
    assert.equal(sSimple.returnPoints().value(), 35000);
    assert.deepEqual(sSimple.toRecord().uma, [0, 0, 0, null]);
    assert.equal(sSimple.tobiEnabled(), false);
    assert.equal(sSimple.tobiBonus().value(), 0);

    // 3人用・4人用のウマ制約と異常系
    const base3 = s020.toRecord();
    assert.throws(() => new ScoringRule({ ...base3, id: 'bad-3p-u4-num', uma: [20, 0, -20, 0] }), /4位ウマは null/);
    assert.throws(() => new ScoringRule({ ...base3, id: 'bad-3p-u4-neg', uma: [20, 0, -10, -10] }), /4位ウマは null/);
    assert.throws(() => new ScoringRule({ ...base3, id: 'bad-3p-len3', uma: [20, 0, -20] }), /4要素/);
    assert.throws(() => new ScoringRule({ ...base3, id: 'bad-3p-sum', uma: [20, 10, -20, null] }), /3順位合計は0/);
    assert.throws(() => new ScoringRule({ ...base3, id: 'bad-3p-order', uma: [0, 20, -20, null] }), /1位 >= 2位 >= 3位/);
    assert.throws(() => new ScoringRule({ ...base3, id: 'bad-fmt-null', gameFormat: null }), /未定義の対局形式/);
    assert.throws(() => new ScoringRule({ ...base3, id: 'bad-fmt-free', gameFormat: 'FREE_SOLO' }), /未定義の対局形式/);
    assert.throws(
      () => new ScoringRule({ ...store.rules().getById('rule-one-three').toRecord(), id: 'bad-4p-null4', uma: [20, 0, -20, null] }),
      /ポイント値が不正/
    );

    // 既存ルールの対局形式変更禁止（updateRule / ScoringRule.update）
    assert.throws(
      () => store.updateRule('rule-sanma-0-20', { ...base3, gameFormat: 'FOUR_PLAYER', uma: [20, 10, -10, -20] }),
      /対局形式は変更できない/
    );
    assert.throws(
      () => store.updateRule('rule-one-three', { ...store.rules().getById('rule-one-three').toRecord(), gameFormat: 'THREE_PLAYER', uma: [20, 0, -20, null] }),
      /対局形式は変更できない/
    );

    // 3人用ルールの新規追加・複製は同一形式を維持して先頭配置される
    const dup3 = store.duplicateRule('rule-sanma-0-20', 'rule-sanma-dup', '三麻カスタム複製');
    assert.equal(dup3.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(dup3.isPreset(), false);
    assert.equal(store.rules().first().id(), 'rule-sanma-dup');
    assert.equal(store.rules().firstByFormat('THREE_PLAYER').id(), 'rule-sanma-dup');
    assert.equal(store.rules().firstByFormat('FOUR_PLAYER').id(), 'rule-one-three');

    // 旧形式データ（gameFormat省略・3人用ルール0件）の load() / importJson() 互換読込＋末尾補充
    const legacyBackup = JSON.parse(store.exportJson());
    legacyBackup.rules = legacyBackup.rules
      .filter((r) => r.gameFormat === 'FOUR_PLAYER')
      .map((r) => {
        const copy = { ...r };
        delete copy.gameFormat;
        return copy;
      });
    assert.equal(legacyBackup.rules.length, 5);

    const legacyStorage = new MemoryStorage();
    legacyStorage.setItem('janbo_auto_state_v1', JSON.stringify(legacyBackup));
    const loadedStore = new JanboStore({ storage: legacyStorage });
    const loadRes = loadedStore.load();
    assert.equal(loadRes.initialized, false);
    assert.equal(loadedStore.rules().count(), 8);
    assert.deepEqual(
      [...loadedStore.rules()].map((r) => r.id()),
      [
        'rule-one-three',
        'rule-one-two',
        'rule-gotto',
        'rule-mleague',
        'rule-yakitori-set',
        'rule-sanma-0-20',
        'rule-sanma-0-30',
        'rule-sanma-simple',
      ]
    );

    // 既に3人用ルールが1件（カスタムのみ）存在するバックアップ復元時は、三麻プリセット3種を補充しない
    const oneCustom3pBackup = JSON.parse(store.exportJson());
    oneCustom3pBackup.rules = [
      store.rules().getById('rule-one-three').toRecord(),
      { ...base3, id: 'rule-sanma-only-custom', name: '独自三麻', isPreset: false },
    ];
    const noSupStore = new JanboStore({ storage: new MemoryStorage() });
    noSupStore.importJson(JSON.stringify(oneCustom3pBackup), { confirmed: true });
    assert.equal(noSupStore.rules().count(), 2);
    assert.equal(noSupStore.rules().countByFormat('THREE_PLAYER'), 1);
    assert.equal(noSupStore.rules().firstByFormat('THREE_PLAYER').id(), 'rule-sanma-only-custom');
  });

  it('RULE-00100-001 & 002: 3人セットの参加人数3〜5人・直前形式初期選択・形式別ルール候補・0半荘形式切替・半荘登録後変更禁止を検証する', () => {
    const store = new JanboStore({ storage: new MemoryStorage() });
    store.initializeEmpty({ confirmed: true });
    for (const [id, name] of [
      ['p1', '自分'],
      ['p2', '東'],
      ['p3', '南'],
      ['p4', '西'],
      ['p5', '北'],
      ['p6', '予備'],
    ]) {
      store.addPlayer({ id, name });
    }
    store.setSelfPlayer('p1');

    // 履歴0件時: 初期形式 FOUR_PLAYER、3人指定ドラフトは最大3人・rule-sanma-0-20・equal
    const draft0 = store.createDefaultSessionDraft('2026-06-01');
    assert.equal(draft0.gameFormat, 'FOUR_PLAYER');
    assert.equal(draft0.ruleId, 'rule-one-three');
    assert.deepEqual(draft0.playerIds, ['p1', 'p2', 'p3', 'p4']);

    const draft3Init = store.createDefaultSessionDraft('2026-06-01', { gameFormat: 'THREE_PLAYER' });
    assert.equal(draft3Init.gameFormat, 'THREE_PLAYER');
    assert.equal(draft3Init.ruleId, 'rule-sanma-0-20');
    assert.equal(draft3Init.ruleAdjustment, null);
    assert.deepEqual(draft3Init.playerIds, ['p1', 'p2', 'p3']);
    assert.equal(draft3Init.feeSplitMode, 'equal');

    // 参加人数境界（3人セット: 3〜5人許容、2人・6人拒否；4人セット: 3人・7人拒否）
    assert.throws(
      () =>
        store.createSession({
          id: 's3-too-few',
          date: '2026-06-01',
          gameFormat: 'THREE_PLAYER',
          ruleId: 'rule-sanma-0-20',
          playerIds: ['p1', 'p2'],
          rate: 50,
          chipPrice: 100,
        }),
      /3人以上5人以下/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 's3-too-many',
          date: '2026-06-01',
          gameFormat: 'THREE_PLAYER',
          ruleId: 'rule-sanma-0-20',
          playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
          rate: 50,
          chipPrice: 100,
        }),
      /3人以上5人以下/
    );
    // 形式不一致ルール指定は即エラー
    assert.throws(
      () =>
        store.createSession({
          id: 's3-wrong-rule',
          date: '2026-06-01',
          gameFormat: 'THREE_PLAYER',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3'],
          rate: 50,
          chipPrice: 100,
        }),
      /対局形式が一致しない/
    );
    assert.throws(
      () =>
        store.createSession({
          id: 's4-wrong-rule',
          date: '2026-06-01',
          gameFormat: 'FOUR_PLAYER',
          ruleId: 'rule-sanma-0-20',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
          rate: 50,
          chipPrice: 100,
        }),
      /対局形式が一致しない/
    );

    // 4人セット(ルール調整あり) → 3人セット(4人回し・ルール調整あり)を作成
    store.createSession({
      id: 's4-1',
      date: '2026-06-01',
      gameFormat: 'FOUR_PLAYER',
      ruleId: 'rule-one-two',
      ruleAdjustment: { tieRule: 'seat' },
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    const s3 = store.createSession({
      id: 's3-1',
      date: '2026-06-05',
      gameFormat: 'THREE_PLAYER',
      ruleId: 'rule-sanma-0-30',
      ruleAdjustment: { yakitoriEnabled: true, yakitoriPenalty: 10, yakitoriMode: 'split' },
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 100,
      chipPrice: 200,
    });
    assert.equal(s3.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(s3.isThreePlayer(), true);
    assert.equal(s3.feeSplitMode(), 'games'); // 3人セットの4人回しは games

    // 直前対局が THREE_PLAYER なので次期ドラフトは THREE_PLAYER、換算 100/200、3人用最新ルール＋調整を引き継ぐ
    const draftNext = store.createDefaultSessionDraft('2026-06-06');
    assert.equal(draftNext.gameFormat, 'THREE_PLAYER');
    assert.equal(draftNext.ruleId, 'rule-sanma-0-30');
    assert.deepEqual(draftNext.ruleAdjustment.toRecord(), {
      yakitoriEnabled: true,
      yakitoriPenalty: 10,
      yakitoriMode: 'split',
    });
    assert.equal(draftNext.rate, 100);
    assert.equal(draftNext.chipPrice, 200);
    assert.deepEqual(draftNext.playerIds, ['p1', 'p2', 'p3']);

    // 4人セットへ切り替えた候補は 4人セットの過去最新素点対局（rule-one-two + seat）を返す
    const cand4 = store.defaultRuleCandidateForFormat('FOUR_PLAYER');
    assert.equal(cand4.gameFormat, 'FOUR_PLAYER');
    assert.equal(cand4.ruleId, 'rule-one-two');
    assert.deepEqual(cand4.ruleAdjustment.toRecord(), { tieRule: 'seat' });

    // 0半荘セッションでは対局形式の切替（THREE_PLAYER → FOUR_PLAYER → THREE_PLAYER）が可能
    assert.equal(s3.canChangeGameFormat(), true);
    store.updateSessionSettings('s3-1', {
      date: '2026-06-05',
      gameFormat: 'FOUR_PLAYER',
      inputMode: 'raw',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
    });
    assert.equal(store.sessions().getById('s3-1').gameFormat(), GameFormat.FOUR_PLAYER);
    assert.equal(store.sessions().getById('s3-1').ruleAdjustment(), null);

    store.updateSessionSettings('s3-1', {
      date: '2026-06-05',
      gameFormat: 'THREE_PLAYER',
      inputMode: 'raw',
      ruleId: 'rule-sanma-0-20',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
    });
    assert.equal(store.sessions().getById('s3-1').gameFormat(), GameFormat.THREE_PLAYER);

    // 1半荘登録後は対局形式変更・入力方式変更を拒否
    store.addHalfGame('s3-1', {
      id: 'g3-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 50000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
      ],
    });
    assert.equal(store.sessions().getById('s3-1').canChangeGameFormat(), false);
    assert.throws(
      () =>
        store.updateSessionSettings('s3-1', {
          date: '2026-06-05',
          gameFormat: 'FOUR_PLAYER',
          inputMode: 'raw',
          ruleId: 'rule-one-three',
          playerIds: ['p1', 'p2', 'p3', 'p4'],
        }),
      /半荘登録済みセッションでは対局形式を変更できない/
    );
    assert.throws(
      () =>
        store.updateSessionSettings('s3-1', {
          date: '2026-06-05',
          gameFormat: 'THREE_PLAYER',
          inputMode: 'point',
          ruleId: null,
          playerIds: ['p1', 'p2', 'p3', 'p4'],
        }),
      /入力方式を変更できない/
    );
  });

  it('RULE-00100-003〜013: 3人セットの自動計算・素点計算（オカ/ウマ/同点折半/席順優先/箱下なし/トビ/焼き鳥1〜2人＆全員3人）およびポイント直接入力を検証する', () => {
    const store = new JanboStore({ storage: new MemoryStorage() });
    store.initializeEmpty({ confirmed: true });
    for (const [id, name] of [
      ['p1', '東'],
      ['p2', '南'],
      ['p3', '西'],
      ['p4', '抜け番'],
    ]) {
      store.addPlayer({ id, name });
    }

    const s3 = store.createSession({
      id: 's3-calc',
      date: '2026-06-10',
      gameFormat: 'THREE_PLAYER',
      ruleId: 'rule-sanma-0-20',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    const rule020 = store.rules().getById('rule-sanma-0-20');

    // 初回参加初期選択は先頭3人
    assert.deepEqual(
      [...s3.defaultNextParticipants(store.players())].map((p) => p.id()),
      ['p1', 'p2', 'p3']
    );

    // 素点ドラフト自動計算（2人入力で3人目が 105000 - 2人合計 自動入力）
    const draftRaw = s3.recalculateInlineDraft(
      [
        { playerId: 'p1', hundredsInput: '500' },
        { playerId: 'p2', hundredsInput: '350' },
        { playerId: 'p3', hundredsInput: null },
      ],
      rule020
    );
    assert.equal(draftRaw.isReady, true);
    assert.equal(draftRaw.expectedSum.value(), 105000);
    assert.equal(draftRaw.entries[2].hundredsInput, '200');
    assert.equal(draftRaw.entries[2].autoFilled, true);

    // 差分発生時のフォーカス補完
    const focusRaw = s3.fillFocusedDraftSlot(
      [
        { playerId: 'p1', hundredsInput: '550' },
        { playerId: 'p2', hundredsInput: '350' },
        { playerId: 'p3', hundredsInput: '200' },
      ],
      'p3',
      rule020,
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(focusRaw.filled, true);
    assert.equal(focusRaw.entries[2].hundredsInput, '150');
    assert.equal(focusRaw.isReady, true);

    // 不正人数明細・seatOrder=3・合計不一致は拒否
    assert.throws(
      () =>
        store.addHalfGame('s3-calc', {
          id: 'bad-4entries',
          entries: [
            { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
            { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
            { playerId: 'p3', seatOrder: 2, rawScore: 35000 },
            { playerId: 'p4', seatOrder: 3, rawScore: 0 },
          ],
        }),
      /厳密に3人/
    );
    assert.throws(
      () =>
        store.addHalfGame('s3-calc', {
          id: 'bad-seat3',
          entries: [
            { playerId: 'p1', seatOrder: 0, rawScore: 50000 },
            { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
            { playerId: 'p3', seatOrder: 3, rawScore: 20000 },
          ],
        }),
      /席順は0〜2/
    );
    assert.throws(
      () =>
        store.addHalfGame('s3-calc', {
          id: 'bad-sum',
          entries: [
            { playerId: 'p1', seatOrder: 0, rawScore: 50000 },
            { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
            { playerId: 'p3', seatOrder: 2, rawScore: 15000 },
          ],
        }),
      /素点合計が持ち点×3と一致しない/
    );

    // 1. 標準計算（オカ+15ptトップ吸収＋ウマ+20/0/-20）
    // p1=50000, p2=35000, p3=20000 -> p2:-5, p3:-20, p1:+25 / ウマ +20,0,-20 -> +45, -5, -40
    const g1 = new HalfGame({
      id: 'g3-std',
      gameNumber: 1,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 50000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
      ],
    });
    const c1 = g1.calculate(rule020);
    assert.equal(c1.pointSum.isZero(), true);
    assert.equal(c1.effectiveRankSum.value(), 6);
    assert.equal(c1.entryResultFor('p1').totalPoint.value(), 45);
    assert.equal(c1.entryResultFor('p2').totalPoint.value(), -5);
    assert.equal(c1.entryResultFor('p3').totalPoint.value(), -40);
    assert.equal(c1.entryResultFor('p1').rank, 1);
    assert.equal(c1.entryResultFor('p2').rank, 2);
    assert.equal(c1.entryResultFor('p3').rank, 3);

    // 2. 同点折半（1-2位同点: 45000, 45000, 15000）
    // 非1位 p3=(15000-40000)/1000=-25 -> 1位プール +25 -> 各 +12.5
    // ウマ1-2位 (+20+0)/2 = +10 各、p3=-20 -> p1:+22.5, p2:+22.5, p3:-45
    // 実効着順: 1.5, 1.5, 3 -> 合計 6
    const gTieSplit = new HalfGame({
      id: 'g3-tie-split',
      gameNumber: 2,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 45000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 45000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 15000 },
      ],
    });
    const cTieSplit = gTieSplit.calculate(rule020);
    assert.equal(cTieSplit.entryResultFor('p1').rank, 1);
    assert.equal(cTieSplit.entryResultFor('p2').rank, 1);
    assert.equal(cTieSplit.entryResultFor('p1').effectiveRank.value(), 1.5);
    assert.equal(cTieSplit.entryResultFor('p2').effectiveRank.value(), 1.5);
    assert.equal(cTieSplit.entryResultFor('p3').effectiveRank.value(), 3);
    assert.equal(cTieSplit.entryResultFor('p1').totalPoint.value(), 22.5);
    assert.equal(cTieSplit.entryResultFor('p2').totalPoint.value(), 22.5);
    assert.equal(cTieSplit.entryResultFor('p3').totalPoint.value(), -45);

    // 3人同点（35000×3）の同点折半: 全員 rank=1, effectiveRank=2.0, totalPoint=0
    const g3WayTie = new HalfGame({
      id: 'g3-all-tie',
      gameNumber: 3,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 35000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 35000 },
      ],
    });
    const c3WaySplit = g3WayTie.calculate(rule020);
    for (const pid of ['p1', 'p2', 'p3']) {
      assert.equal(c3WaySplit.entryResultFor(pid).rank, 1);
      assert.equal(c3WaySplit.entryResultFor(pid).effectiveRank.value(), 2);
      assert.equal(c3WaySplit.entryResultFor(pid).totalPoint.value(), 0);
    }

    // 3. 席順優先 + 3人同点 + 同点グループ検出/並替
    const ruleSeat = new RuleAdjustment({ tieRule: 'seat' }).applyTo(rule020);
    const tieGroups = s3.detectTieGroups(
      [
        { playerId: 'p1', rawScore: new RawScore(35000) },
        { playerId: 'p2', rawScore: new RawScore(35000) },
        { playerId: 'p3', rawScore: new RawScore(35000) },
      ],
      ruleSeat
    );
    assert.equal(tieGroups.length, 1);
    assert.deepEqual([...tieGroups[0].playerIds], ['p1', 'p2', 'p3']);
    const reordered = s3.applyTieGroupOrder(['p1', 'p2', 'p3'], tieGroups[0].playerIds, ['p3', 'p1', 'p2']);
    assert.deepEqual(reordered, ['p3', 'p1', 'p2']);

    const c3WaySeat = g3WayTie.calculate(ruleSeat);
    // p1(1位): +10(素点逆算)+20(ウマ)=+30, p2(2位): -5+0=-5, p3(3位): -5-20=-25
    assert.equal(c3WaySeat.entryResultFor('p1').totalPoint.value(), 30);
    assert.equal(c3WaySeat.entryResultFor('p2').totalPoint.value(), -5);
    assert.equal(c3WaySeat.entryResultFor('p3').totalPoint.value(), -25);

    // 4. 箱下なし（0点止め）＋トビ賞
    // p1=70000, p2=40000, p3=-5000 (bustedBy: p2) -> 箱下なし: p3=0, p2=35000, p1=70000
    // 素点換算: p2=-5, p3=-40, p1=+45 / ウマ +20,0,-20 / トビ賞 p2:+10, p3:-10 -> p1:+65, p2:+5, p3:-70
    const ruleNoHako = new RuleAdjustment({ tobiEnabled: true, tobiBonus: 10, hakoshita: false }).applyTo(rule020);
    const gTobi = new HalfGame({
      id: 'g3-tobi',
      gameNumber: 4,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 70000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 2, rawScore: -5000, bustedBy: 'p2' },
      ],
    });
    const cTobi = gTobi.calculate(ruleNoHako);
    assert.equal(cTobi.entryResultFor('p2').effectiveRawScore.value(), 35000);
    assert.equal(cTobi.entryResultFor('p3').effectiveRawScore.value(), 0);
    assert.equal(cTobi.entryResultFor('p1').totalPoint.value(), 65);
    assert.equal(cTobi.entryResultFor('p2').totalPoint.value(), 5);
    assert.equal(cTobi.entryResultFor('p3').totalPoint.value(), -70);

    // 5. 焼き鳥（3人セット: 1〜2人該当時は移動発生、3人全員該当時は0pt移動）
    const ruleYakiSplit = new RuleAdjustment({
      yakitoriEnabled: true,
      yakitoriPenalty: 10,
      yakitoriMode: 'split',
    }).applyTo(rule020);
    const gYaki2 = new HalfGame({
      id: 'g3-yaki-2',
      gameNumber: 5,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 50000, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000, yakitori: true },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, yakitori: true },
      ],
    });
    const cYaki2 = gYaki2.calculate(ruleYakiSplit);
    assert.equal(cYaki2.entryResultFor('p1').yakitoriPoint.value(), 20);
    assert.equal(cYaki2.entryResultFor('p2').yakitoriPoint.value(), -10);
    assert.equal(cYaki2.entryResultFor('p3').yakitoriPoint.value(), -10);

    // 3人全員焼き鳥は 0pt 移動（RULE-00100-012）
    const gYakiAll3 = new HalfGame({
      id: 'g3-yaki-all3',
      gameNumber: 6,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 50000, yakitori: true },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000, yakitori: true },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, yakitori: true },
      ],
    });
    const cYakiAll3 = gYakiAll3.calculate(ruleYakiSplit);
    for (const pid of ['p1', 'p2', 'p3']) {
      assert.equal(cYakiAll3.entryResultFor(pid).yakitoriPoint.value(), 0);
    }

    // 6. 3人セットのポイント直接入力（2人入力で3人目自動補完・同点折半・合計0.0pt・実効着順合計6）
    const s3Point = store.createSession({
      id: 's3-point',
      date: '2026-06-11',
      gameFormat: 'THREE_PLAYER',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3'],
      rate: 50,
      chipPrice: 100,
    });
    const draftPt = s3Point.recalculatePointInlineDraft([
      { playerId: 'p1', pointInput: '25.5' },
      { playerId: 'p2', pointInput: '-10.2' },
      { playerId: 'p3', pointInput: null },
    ]);
    assert.equal(draftPt.isReady, true);
    assert.equal(draftPt.entries[2].pointInput, '-15.3');

    const focusPt = s3Point.fillFocusedPointDraftSlot(
      [
        { playerId: 'p1', pointInput: '30' },
        { playerId: 'p2', pointInput: '-10' },
        { playerId: 'p3', pointInput: '-15' },
      ],
      'p3',
      { lastEditedPlayerId: 'p1' }
    );
    assert.equal(focusPt.filled, true);
    assert.equal(focusPt.entries[2].pointInput, '-20');

    store.addHalfGame('s3-point', {
      id: 'g3-pt-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, directPoint: 20 },
        { playerId: 'p2', seatOrder: 1, directPoint: -10 },
        { playerId: 'p3', seatOrder: 2, directPoint: -10 },
      ],
    });
    const ptSettle = store.settleSession('s3-point');
    const ptCalc = ptSettle.gameCalculation('g3-pt-1');
    assert.equal(ptCalc.effectiveRankSum.value(), 6);
    assert.equal(ptCalc.entryResultFor('p1').rank, 1);
    assert.equal(ptCalc.entryResultFor('p2').rank, 2);
    assert.equal(ptCalc.entryResultFor('p3').rank, 2);
    assert.equal(ptCalc.entryResultFor('p2').effectiveRank.value(), 2.5);
    assert.equal(ptCalc.entryResultFor('p3').effectiveRank.value(), 2.5);
  });

  it('RULE-00200-002〜007 & RULE-00500-002/004 & RULE-00600-001〜004 & RULE-00700-001〜002: 3人セット精算・形式フィルター・通算成績/年別月別推移/相手別成績の完全分離を検証する', () => {
    const store = new JanboStore({ storage: new MemoryStorage() });
    store.initializeEmpty({ confirmed: true });
    for (const [id, name] of [
      ['p1', '自分'],
      ['p2', '相手A'],
      ['p3', '相手B'],
      ['p4', '相手C'],
      ['p5', '相手D'],
    ]) {
      store.addPlayer({ id, name });
    }
    store.setSelfPlayer('p1');

    // 4人セット対局（2025年）
    store.createSession({
      id: 'sess-4p-2025',
      date: '2025-11-10',
      gameFormat: 'FOUR_PLAYER',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    store.addHalfGame('sess-4p-2025', {
      id: 'g4-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 10000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 40000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 30000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 20000 },
      ],
    });
    store.updateSessionChips('sess-4p-2025', { p1: -2, p2: 2, p3: 0, p4: 0 });

    // 3人セット対局1（2025年、4人回し、場代参加半荘数按分・トビ発生）
    store.createSession({
      id: 'sess-3p-2025',
      date: '2025-12-20',
      gameFormat: 'THREE_PLAYER',
      ruleId: 'rule-sanma-0-20',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    // 半荘1: p1(1着 55000), p2(2着 55000 → 1着同点折半!), p3(3着 -5000 トビ)
    // p3=-45(素点)-20(ウマ)-10(トビ)=-75, 1位プール+45→+22.5各, ウマ(+20+0)/2=+10各, p1トビ+10 -> p1:+42.5, p2:+32.5, p3:-75
    store.addHalfGame('sess-3p-2025', {
      id: 'g3-a1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 55000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 55000 },
        { playerId: 'p3', seatOrder: 2, rawScore: -5000, bustedBy: 'p1' },
      ],
    });
    // 半荘2: p1(3着 -5000 トビ), p2(1着 65000), p4(2着 45000) -> p3は抜け番
    // p1: -45-20-10=-75, p4: +5+0=+5, p2: +40+20+10=+70
    store.addHalfGame('sess-3p-2025', {
      id: 'g3-a2',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: -5000, bustedBy: 'p2' },
        { playerId: 'p2', seatOrder: 1, rawScore: 65000 },
        { playerId: 'p4', seatOrder: 2, rawScore: 45000 },
      ],
    });
    store.updateSessionChips('sess-3p-2025', { p1: 3, p2: -1, p3: -2, p4: 0 });
    store.updateSessionFeePayment('sess-3p-2025', 'p1', 6000);

    // 3人セット対局2（2026年、3人固定、ポイント入力）
    store.createSession({
      id: 'sess-3p-2026',
      date: '2026-02-14',
      gameFormat: 'THREE_PLAYER',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p5'],
      rate: 100,
      chipPrice: 0,
    });
    store.addHalfGame('sess-3p-2026', {
      id: 'g3-b1',
      entries: [
        { playerId: 'p1', seatOrder: 0, directPoint: 30 },
        { playerId: 'p2', seatOrder: 1, directPoint: -10 },
        { playerId: 'p5', seatOrder: 2, directPoint: -20 },
      ],
    });

    // 対局集計・場代按分（p1:2戦, p2:2戦, p3:1戦, p4:1戦 -> 延べ6戦、場代6000P -> 2000, 2000, 1000, 1000）
    const s3Settle = store.settleSession('sess-3p-2025');
    assert.equal(s3Settle.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(s3Settle.memberStat('p1').feeShare, 2000);
    assert.equal(s3Settle.memberStat('p2').feeShare, 2000);
    assert.equal(s3Settle.memberStat('p3').feeShare, 1000);
    assert.equal(s3Settle.memberStat('p4').feeShare, 1000);
    assert.equal(s3Settle.settlementSum(), 0);
    assert.ok(s3Settle.transferCount() > 0);
    assert.ok(s3Settle.formatShareText(store.players()).includes('【雀卓 集計】2025-12-20'));

    // 参加対局別自分成績（3人セット: 1〜3着 RankCounts, 平均着順 (1.5+3)/2 = 2.25）
    const selfStat3 = store.selfSessionStat('sess-3p-2025');
    assert.equal(selfStat3.averageRankText, '2.25');
    assert.equal(selfStat3.rankCounts.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(selfStat3.rankCounts.first(), 1);
    assert.equal(selfStat3.rankCounts.second(), 0);
    assert.equal(selfStat3.rankCounts.third(), 1);

    // 対局一覧の形式フィルター（all / FOUR_PLAYER / THREE_PLAYER + 異常系）
    assert.equal(store.filterSessions({ gameFormat: 'all' }).count(), 3);
    assert.deepEqual(
      [...store.filterSessions({ gameFormat: 'FOUR_PLAYER' })].map((s) => s.id()),
      ['sess-4p-2025']
    );
    assert.deepEqual(
      [...store.filterSessions({ gameFormat: 'THREE_PLAYER' })].map((s) => s.id()),
      ['sess-3p-2025', 'sess-3p-2026']
    );
    assert.deepEqual(
      [...store.filterSessions({ gameFormat: 'THREE_PLAYER', ruleId: GameSession.POINT_INPUT_FILTER_ID })].map((s) => s.id()),
      ['sess-3p-2026']
    );
    assert.throws(
      () => store.filterSessions({ gameFormat: 'THREE_PLAYER', ruleId: 'rule-one-three' }),
      /対局形式が一致しない/
    );
    assert.throws(() => store.filterSessions({ gameFormat: 'FREE_SOLO' }), /未定義の対局形式/);
    assert.throws(() => store.filterSessions({ gameFormat: null }), /未定義の対局形式/);

    // 通算成績の完全分離検証（4人戦 vs 3人戦）
    const career4 = store.playerCareerDetail({ playerId: 'p1', gameFormat: 'FOUR_PLAYER' });
    assert.equal(career4.gameFormat(), GameFormat.FOUR_PLAYER);
    assert.equal(career4.sessionsPlayed(), 1);
    assert.equal(career4.gamesPlayed(), 1);
    assert.equal(career4.rankCounts().fourth(), 1);
    assert.equal(career4.averageRankText(), '4.00');
    assert.equal(career4.totalChips(), -2);
    assert.equal(career4.opponentStats().findByOpponentId('p5'), null);

    const career3 = store.playerCareerDetail({ playerId: 'p1', gameFormat: 'THREE_PLAYER' });
    assert.equal(career3.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(career3.gameFormatCode(), 'THREE_PLAYER');
    assert.deepEqual([...career3.ranksIterable()], [1, 2, 3]);
    assert.equal(career3.sessionsPlayed(), 2);
    assert.equal(career3.gamesPlayed(), 3);
    assert.equal(career3.rankCounts().first(), 2);
    assert.equal(career3.rankCounts().second(), 0);
    assert.equal(career3.rankCounts().third(), 1);
    assert.throws(() => career3.rankShareRateOf(4), /順位番号は1〜3/);
    // 連対率: (2 + 0) / 3 = 66.7%
    assert.equal(career3.rentaiRateText(), '66.7%');
    // 平均着順: (1.5 + 3 + 1) / 3 = 5.5 / 3 = 1.833... -> 1.83
    assert.equal(career3.averageRankText(), '1.83');
    // 飛び率: 3戦中1戦トビ（g3-a2のみ、ポイント入力g3-b1は対象外） -> 33.3%
    assert.equal(career3.tobiCount(), 1);
    assert.equal(career3.tobiRateText(), '33.3%');
    // 総チップ: 3枚（4人セットの-2枚は混ざらない）
    assert.equal(career3.totalChips(), 3);
    // 年別推移（2025年・2026年の2年 -> 初期粒度 yearly）
    assert.equal(career3.yearlyStats().count(), 2);
    assert.equal(career3.defaultTrendGranularity(), 'yearly');
    assert.equal(career3.monthlyStatsForYear('2025').count(), 1);
    assert.equal(career3.monthlyStatsForYear('2026').count(), 1);
    // 対戦相手別成績（3人戦のみの同卓回数: p2=3回, p3=1回, p4=1回, p5=1回）
    assert.equal(career3.opponentStats().findByOpponentId('p2').coGamesPlayed(), 3);
    assert.equal(career3.opponentStats().findByOpponentId('p3').coGamesPlayed(), 1);
    assert.equal(career3.opponentStats().findByOpponentId('p4').coGamesPlayed(), 1);
    assert.equal(career3.opponentStats().findByOpponentId('p5').coGamesPlayed(), 1);

    // 通算成績異常系: gameFormat='all'・null・FREE_SOLO・形式不一致ルールID・混在セッション拒否
    assert.throws(() => store.playerCareerDetail({ playerId: 'p1', gameFormat: 'all' }), /未定義の対局形式/);
    assert.throws(() => store.playerCareerDetail({ playerId: 'p1', gameFormat: null }), /未定義の対局形式/);
    assert.throws(() => store.playerCareerDetail({ playerId: 'p1', gameFormat: 'FREE_SOLO' }), /未定義の対局形式/);
    assert.throws(
      () => store.playerCareerDetail({ playerId: 'p1', gameFormat: 'THREE_PLAYER', ruleId: 'rule-one-three' }),
      /対局形式が一致しない/
    );
    assert.throws(
      () =>
        new PlayerCareerDetail({
          playerId: 'p1',
          gameFormat: 'THREE_PLAYER',
          sessions: store.sessions(),
          players: store.players(),
          rules: store.rules(),
        }),
      /異なる対局形式のセッションが混在/
    );
  });

  it('RULE-00400-006 & 010〜012: 3人セットの対局JSON・バックアップJSON・一括マージ入出力および全異常系遮断を検証する', () => {
    const srcStore = new JanboStore({ storage: new MemoryStorage() });
    srcStore.initializeEmpty({ confirmed: true });
    for (const [id, name] of [
      ['p1', '自分'],
      ['p2', '三麻B'],
      ['p3', '三麻C'],
      ['p4', '四麻D'],
    ]) {
      srcStore.addPlayer({ id, name });
    }
    srcStore.setSelfPlayer('p1');

    // 独自3人用カスタムルール
    srcStore.addRule({
      id: 'rule-sanma-custom-src',
      name: 'オリジナル三麻',
      gameFormat: 'THREE_PLAYER',
      startPoints: 35000,
      returnPoints: 40000,
      uma: [25, 0, -25, null],
      roundingUnit: 1000,
      roundingMethod: 'goshya',
      tieRule: 'seat',
      tobiEnabled: true,
      tobiBonus: 10,
      hakoshita: true,
      yakitoriEnabled: false,
      yakitoriPenalty: 0,
      yakitoriMode: 'top',
    });

    // 3人セット素点対局（ルール調整＋チップ＋場代＋完了移動明細）
    srcStore.createSession({
      id: 'sess-3p-export',
      date: '2026-07-01',
      gameFormat: 'THREE_PLAYER',
      ruleId: 'rule-sanma-custom-src',
      ruleAdjustment: { tieRule: 'split' },
      playerIds: ['p1', 'p2', 'p3'],
      rate: 50,
      chipPrice: 100,
    });
    srcStore.addHalfGame('sess-3p-export', {
      id: 'hg-3p-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 55000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 15000 },
      ],
    });
    srcStore.updateSessionChips('sess-3p-export', { p1: 2, p2: -1, p3: -1 });
    srcStore.updateSessionFeePayment('sess-3p-export', 'p1', 3000);
    const firstTr = srcStore.settleSession('sess-3p-export').transferAt(0);
    srcStore.toggleTransferSettled('sess-3p-export', firstTr.fromPlayerId(), firstTr.toPlayerId());

    // 4人セット対局も同居させる
    srcStore.createSession({
      id: 'sess-4p-export',
      date: '2026-07-02',
      gameFormat: 'FOUR_PLAYER',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 0,
    });
    srcStore.addHalfGame('sess-4p-export', {
      id: 'hg-4p-1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });

    // 対局JSONエクスポート＆別ストアへインポート（新規カスタム3人用ルール自動先頭追加・gameFormat維持）
    const sessionJson = srcStore.exportSessionJson('sess-3p-export');
    const parsedSessionJson = JSON.parse(sessionJson);
    assert.equal(parsedSessionJson.session.gameFormat, 'THREE_PLAYER');
    assert.equal(parsedSessionJson.rule.gameFormat, 'THREE_PLAYER');
    assert.deepEqual(parsedSessionJson.rule.uma, [25, 0, -25, null]);

    const destStore = new JanboStore({ storage: new MemoryStorage() });
    destStore.initializeEmpty({ confirmed: true });
    destStore.addPlayer({ id: 'dest-p1', name: '自分' });
    destStore.setSelfPlayer('dest-p1');

    const plan = destStore.planSessionImport(sessionJson);
    assert.equal(plan.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(plan.gameFormatCode(), 'THREE_PLAYER');
    assert.equal(plan.matchedPlayerCount(), 1);
    assert.equal(plan.newPlayerCount(), 2);
    assert.equal(plan.ruleAction(), 'new');

    const impRes = destStore.importSessionJson(sessionJson, { confirmed: true });
    assert.equal(impRes.imported, true);
    assert.equal(destStore.rules().first().id(), 'rule-sanma-custom-src');
    assert.equal(destStore.rules().first().gameFormat(), GameFormat.THREE_PLAYER);
    const importedSess = destStore.sessions().getById('sess-3p-export');
    assert.equal(importedSess.gameFormat(), GameFormat.THREE_PLAYER);
    assert.deepEqual(importedSess.ruleAdjustment().toRecord(), { tieRule: 'split' });
    assert.equal(destStore.settleSession('sess-3p-export').transferAt(0).isSettled(), true);

    // 4人セット＆3人セット混在のバックアップJSON一括マージ
    const backupJson = srcStore.exportJson();
    const mergeStore = new JanboStore({ storage: new MemoryStorage() });
    mergeStore.initializeEmpty({ confirmed: true });
    const batchRes = mergeStore.importBatchSessions([backupJson], { confirmed: true });
    assert.equal(batchRes.imported, true);
    assert.equal(mergeStore.sessions().count(), 2);
    assert.equal(mergeStore.sessions().getById('sess-3p-export').gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(mergeStore.sessions().getById('sess-4p-export').gameFormat(), GameFormat.FOUR_PLAYER);

    // バックアップJSON上書き復元
    const restoreStore = new JanboStore({ storage: new MemoryStorage() });
    restoreStore.importJson(backupJson, { confirmed: true });
    assert.equal(restoreStore.sessions().getById('sess-3p-export').gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(restoreStore.sessions().getById('sess-4p-export').gameFormat(), GameFormat.FOUR_PLAYER);

    // 異常系JSON遮断（対局JSON・バックアップJSON双方）
    const badFormatSessionJson = JSON.parse(sessionJson);
    badFormatSessionJson.session.gameFormat = 'FREE_SOLO';
    assert.throws(() => destStore.planSessionImport(JSON.stringify(badFormatSessionJson)), /未定義の対局形式/);

    const nullFormatSessionJson = JSON.parse(sessionJson);
    nullFormatSessionJson.session.gameFormat = null;
    assert.throws(() => destStore.planSessionImport(JSON.stringify(nullFormatSessionJson)), /未定義の対局形式/);

    const mismatchRuleFormatJson = JSON.parse(sessionJson);
    mismatchRuleFormatJson.rule = srcStore.rules().getById('rule-one-three').toRecord();
    mismatchRuleFormatJson.session.ruleId = 'rule-one-three';
    assert.throws(() => destStore.planSessionImport(JSON.stringify(mismatchRuleFormatJson)), /対局形式が一致しない/);

    const badSeat3Json = JSON.parse(sessionJson);
    badSeat3Json.halfGameEntries[2].seatOrder = 3;
    assert.throws(() => destStore.planSessionImport(JSON.stringify(badSeat3Json)), /席順は0〜2/);

    const badUma4Json = JSON.parse(sessionJson);
    badUma4Json.rule.uma = [25, 0, -25, 0];
    assert.throws(() => destStore.planSessionImport(JSON.stringify(badUma4Json)), /4位ウマは null/);

    const badBackupRuleMismatch = JSON.parse(backupJson);
    const s3Rec = badBackupRuleMismatch.sessions.find((s) => s.id === 'sess-3p-export');
    s3Rec.ruleId = 'rule-one-three';
    assert.throws(
      () => restoreStore.importJson(JSON.stringify(badBackupRuleMismatch), { confirmed: true }),
      /対局形式が一致しない/
    );

    const badBackupNullFormat = JSON.parse(backupJson);
    badBackupNullFormat.rules[0].gameFormat = null;
    assert.throws(
      () => restoreStore.importJson(JSON.stringify(badBackupNullFormat), { confirmed: true }),
      /未定義の対局形式/
    );
  });

  it('RULE-00100-001 & 00400-004: roundingUnit=100 時の roundingMethod!==none 拒否（RawScore / RuleAdjustment / ScoringRule）および gameFormat: undefined 明示指定拒否を検証する', () => {
    for (const badMethod of ['goshya', 'round', 'floor', 'ceil', 'invalid', null]) {
      assert.throws(() => new RawScore(25000).round(100, badMethod), /丸め方式は none/);
      assert.throws(
        () => new RuleAdjustment({ roundingUnit: 100, roundingMethod: badMethod }),
        /丸め方式は none/
      );
      assert.throws(
        () =>
          new ScoringRule({
            id: 'bad-r100',
            name: '100点丸め不正',
            gameFormat: 'THREE_PLAYER',
            startPoints: 35000,
            returnPoints: 40000,
            uma: [20, 0, -20, null],
            roundingUnit: 100,
            roundingMethod: badMethod,
            tieRule: 'split',
            tobiEnabled: false,
            tobiBonus: 0,
            hakoshita: true,
            yakitoriEnabled: false,
            yakitoriPenalty: 0,
            yakitoriMode: 'top',
          }),
        /丸め方式は none/
      );
    }
    // 100点 + none は正常受理
    const adj100 = new RuleAdjustment({ roundingUnit: 100, roundingMethod: 'none' });
    assert.deepEqual(adj100.toRecord(), { roundingUnit: 100, roundingMethod: 'none' });

    // GameFormat.resolveCompatibleFrom と明示的 gameFormat: undefined 拒否（filterSessions / playerCareerDetail / ScoringRule）
    assert.equal(GameFormat.resolveCompatibleFrom({}), GameFormat.FOUR_PLAYER);
    assert.equal(GameFormat.resolveCompatibleFrom({ gameFormat: 'THREE_PLAYER' }), GameFormat.THREE_PLAYER);
    assert.throws(() => GameFormat.resolveCompatibleFrom({ gameFormat: undefined }), /未定義の対局形式/);
    assert.throws(() => GameFormat.resolveCompatibleFrom({ gameFormat: null }), /未定義の対局形式/);
    assert.throws(() => GameFormat.resolveCompatibleFrom(null), /オブジェクトである必要がある/);

    const store = new JanboStore({ storage: new MemoryStorage() });
    store.initializeEmpty({ confirmed: true });
    store.addPlayer({ id: 'p1', name: 'A' });
    assert.throws(() => store.filterSessions({ gameFormat: undefined }), /未定義の対局形式/);
    assert.throws(() => store.playerCareerDetail({ playerId: 'p1', gameFormat: undefined }), /未定義の対局形式/);
    assert.throws(
      () =>
        new ScoringRule({
          ...store.rules().getById('rule-one-three').toRecord(),
          id: 'r-undef-fmt',
          gameFormat: undefined,
        }),
      /未定義の対局形式/
    );
  });

  it('三麻固有の境界・異常系（形式別ルール非統合・point対局JSON・5人回し・焼き鳥1人/0人・箱下なし未指定/他トビ拒否・0半荘切替・ID衝突連番補充・0半荘「—」表示）を網羅検証する', () => {
    // ① 同一IDまたは同名・同条件（gameFormatのみ異なる）ルールに対する findMatchingRule / importSessionJson / importBatchSessions の形式分離
    const rule4Same = new ScoringRule({
      id: 'rule-shared-id',
      name: '共通名ルール',
      gameFormat: 'FOUR_PLAYER',
      isPreset: false,
      startPoints: 35000,
      returnPoints: 35000,
      uma: [0, 0, 0, 0],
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
    const rule3Same = new ScoringRule({
      id: 'rule-shared-id',
      name: '共通名ルール',
      gameFormat: 'THREE_PLAYER',
      isPreset: false,
      startPoints: 35000,
      returnPoints: 35000,
      uma: [0, 0, 0, null],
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
    assert.equal(rule4Same.hasSameSettings(rule3Same), false);
    const listWith4 = new ScoringRuleList([rule4Same]);
    assert.equal(listWith4.findMatchingRule(rule3Same), null);

    // 同一ID・同名の4人用ルールが存在するストアへ3人用同ID・同名ルールの対局JSONを取り込むと別IDで新規追加される
    const sepSrc = new JanboStore({ storage: new MemoryStorage() });
    sepSrc.initializeEmpty({ confirmed: true });
    for (const [id, name] of [['p1', 'A'], ['p2', 'B'], ['p3', 'C']]) sepSrc.addPlayer({ id, name });
    sepSrc.addRule(rule3Same.toRecord());
    sepSrc.createSession({
      id: 's3-sep',
      date: '2026-08-01',
      gameFormat: 'THREE_PLAYER',
      ruleId: 'rule-shared-id',
      playerIds: ['p1', 'p2', 'p3'],
      rate: 50,
      chipPrice: 0,
    });
    const sepSessionJson = sepSrc.exportSessionJson('s3-sep');

    const sepDest = new JanboStore({ storage: new MemoryStorage() });
    sepDest.initializeEmpty({ confirmed: true });
    sepDest.addRule(rule4Same.toRecord());
    const sepPlan = sepDest.planSessionImport(sepSessionJson);
    assert.equal(sepPlan.ruleAction(), 'new');
    assert.notEqual(sepPlan.resolvedRuleId(), 'rule-shared-id');
    assert.equal(sepPlan.newRuleCandidate().gameFormat(), GameFormat.THREE_PLAYER);
    sepDest.importSessionJson(sepSessionJson, { confirmed: true });
    assert.equal(sepDest.rules().getById('rule-shared-id').gameFormat(), GameFormat.FOUR_PLAYER);
    assert.equal(sepDest.rules().getById(sepPlan.resolvedRuleId()).gameFormat(), GameFormat.THREE_PLAYER);

    // 一括マージでも同一ID・同名の4人用ルールと3人用ルールが統合されず別ID採番される
    const sepBatchDest = new JanboStore({ storage: new MemoryStorage() });
    sepBatchDest.initializeEmpty({ confirmed: true });
    sepBatchDest.addRule(rule4Same.toRecord());
    const batchSepRes = sepBatchDest.importBatchSessions([sepSessionJson], { confirmed: true });
    assert.equal(batchSepRes.resolved.newRuleCandidates.length, 1);
    assert.notEqual(batchSepRes.resolved.newRuleCandidates[0].id(), 'rule-shared-id');
    assert.equal(batchSepRes.resolved.newRuleCandidates[0].gameFormat(), GameFormat.THREE_PLAYER);

    // ② 3人セット point 対局JSON入出力・session.gameFormat省略とrule.gameFormat:THREE_PLAYER混在拒否・参加2人/6人および半荘明細4人拒否
    sepSrc.createSession({
      id: 's3-pt-export',
      date: '2026-08-02',
      gameFormat: 'THREE_PLAYER',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3'],
      rate: 50,
      chipPrice: 100,
    });
    sepSrc.addHalfGame('s3-pt-export', {
      id: 'hg-pt-3p',
      entries: [
        { playerId: 'p1', seatOrder: 0, directPoint: 15.5 },
        { playerId: 'p2', seatOrder: 1, directPoint: -5.5 },
        { playerId: 'p3', seatOrder: 2, directPoint: -10 },
      ],
    });
    const ptSessionJson = sepSrc.exportSessionJson('s3-pt-export');
    const parsedPtSession = JSON.parse(ptSessionJson);
    assert.equal(parsedPtSession.session.gameFormat, 'THREE_PLAYER');
    assert.equal(parsedPtSession.session.inputMode, 'point');
    assert.equal(parsedPtSession.rule, null);
    const ptDest = new JanboStore({ storage: new MemoryStorage() });
    ptDest.initializeEmpty({ confirmed: true });
    const ptImp = ptDest.importSessionJson(ptSessionJson, { confirmed: true });
    assert.equal(ptImp.imported, true);
    assert.equal(ptDest.sessions().getById('s3-pt-export').gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(ptDest.sessions().getById('s3-pt-export').isPointInput(), true);
    assert.equal(ptDest.settleSession('s3-pt-export').memberStat('p1').totalPoints.value(), 15.5);

    // session.gameFormat 省略（FOUR_PLAYER互換）かつ rule.gameFormat='THREE_PLAYER' の混在拒否
    const mixedOmittedSession = JSON.parse(sepSessionJson);
    delete mixedOmittedSession.session.gameFormat;
    assert.throws(() => ptDest.planSessionImport(JSON.stringify(mixedOmittedSession)), /対局形式が一致しない/);

    // 3人セットJSONの参加人数2人・6人・半荘明細4人拒否
    const twoPlayersJson = JSON.parse(ptSessionJson);
    twoPlayersJson.players = twoPlayersJson.players.slice(0, 2);
    twoPlayersJson.sessionParticipants = twoPlayersJson.sessionParticipants.slice(0, 2);
    twoPlayersJson.halfGames = [];
    twoPlayersJson.halfGameEntries = [];
    assert.throws(() => ptDest.planSessionImport(JSON.stringify(twoPlayersJson)), /3人以上5人以下/);

    const sixPlayersJson = JSON.parse(ptSessionJson);
    sixPlayersJson.halfGames = [];
    sixPlayersJson.halfGameEntries = [];
    for (const [idx, id, name] of [[3, 'p4', 'D'], [4, 'p5', 'E'], [5, 'p6', 'F']]) {
      sixPlayersJson.players.push({ id, name });
      sixPlayersJson.sessionParticipants.push({
        sessionId: 's3-pt-export',
        playerId: id,
        orderIndex: idx,
        chips: 0,
        feePaid: 0,
        manualFeeShare: 0,
      });
    }
    assert.throws(() => ptDest.planSessionImport(JSON.stringify(sixPlayersJson)), /3人以上5人以下/);

    const fourEntriesJson = JSON.parse(ptSessionJson);
    fourEntriesJson.players.push({ id: 'p4', name: 'D' });
    fourEntriesJson.sessionParticipants.push({
      sessionId: 's3-pt-export',
      playerId: 'p4',
      orderIndex: 3,
      chips: 0,
      feePaid: 0,
      manualFeeShare: 0,
    });
    fourEntriesJson.halfGameEntries.push({
      halfGameId: 'hg-pt-3p',
      playerId: 'p4',
      seatOrder: 3,
      rawScore: null,
      directPoint: 0,
      bustedBy: null,
      yakitori: false,
    });
    assert.throws(() => ptDest.planSessionImport(JSON.stringify(fourEntriesJson)), /席順は0〜2|厳密に3人/);

    // ③ 3人セット5人回し・焼き鳥1人該当(top/split 0.1pt端数調整)&0人該当・箱下なしbustedBy:null(最上位同点加算)&他トビ指定拒否・0半荘point⇔raw＋形式切替
    const playStore = new JanboStore({ storage: new MemoryStorage() });
    playStore.initializeEmpty({ confirmed: true });
    for (const [id, name] of [['p1', '自分'], ['p2', 'B'], ['p3', 'C'], ['p4', 'D'], ['p5', 'E']]) {
      playStore.addPlayer({ id, name });
    }
    playStore.setSelfPlayer('p1');

    const s3Five = playStore.createSession({
      id: 's3-5rot',
      date: '2026-08-03',
      gameFormat: 'THREE_PLAYER',
      ruleId: 'rule-sanma-0-20',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 50,
      chipPrice: 0,
    });
    assert.equal(s3Five.participantCount(), 5);
    assert.equal(s3Five.feeSplitMode(), 'games');

    // 焼き鳥1人該当: penalty=10.5pt -> split (2人へ均等割: 5.3pt / 5.2pt -> 端数差分は席順先頭者へ)、top (1位総取り +10.5pt)、0人該当 (0pt)
    const rule020 = playStore.rules().getById('rule-sanma-0-20');
    const ruleYakiSplit = new RuleAdjustment({
      yakitoriEnabled: true,
      yakitoriPenalty: 10.5,
      yakitoriMode: 'split',
    }).applyTo(rule020);
    const ruleYakiTop = new RuleAdjustment({
      yakitoriEnabled: true,
      yakitoriPenalty: 10.5,
      yakitoriMode: 'top',
    }).applyTo(rule020);

    const gYaki1 = new HalfGame({
      id: 'g3-yaki-1',
      gameNumber: 1,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 50000, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, yakitori: true },
      ],
    });
    const cYaki1Split = gYaki1.calculate(ruleYakiSplit);
    assert.equal(cYaki1Split.entryResultFor('p1').yakitoriPoint.value(), 5.2);
    assert.equal(cYaki1Split.entryResultFor('p2').yakitoriPoint.value(), 5.3);
    assert.equal(cYaki1Split.entryResultFor('p3').yakitoriPoint.value(), -10.5);
    assert.equal(cYaki1Split.pointSum.isZero(), true);

    const cYaki1Top = gYaki1.calculate(ruleYakiTop);
    assert.equal(cYaki1Top.entryResultFor('p1').yakitoriPoint.value(), 10.5);
    assert.equal(cYaki1Top.entryResultFor('p2').yakitoriPoint.value(), 0);
    assert.equal(cYaki1Top.entryResultFor('p3').yakitoriPoint.value(), -10.5);

    const gYaki0 = new HalfGame({
      id: 'g3-yaki-0',
      gameNumber: 2,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 50000, yakitori: false },
        { playerId: 'p2', seatOrder: 1, rawScore: 35000, yakitori: false },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000, yakitori: false },
      ],
    });
    const cYaki0 = gYaki0.calculate(ruleYakiSplit);
    for (const pid of ['p1', 'p2', 'p3']) {
      assert.equal(cYaki0.entryResultFor(pid).yakitoriPoint.value(), 0);
    }

    // 箱下なしトビで bustedBy: null（最上位2人同点時は同点優先順の先頭者 p1 へ加算・トビ賞移動は0pt）
    const ruleNoHako = new RuleAdjustment({ tobiEnabled: true, tobiBonus: 10, hakoshita: false }).applyTo(rule020);
    const gTobiNull = new HalfGame({
      id: 'g3-tobi-null',
      gameNumber: 3,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 55000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 55000 },
        { playerId: 'p3', seatOrder: 2, rawScore: -5000, bustedBy: null },
      ],
    });
    const cTobiNull = gTobiNull.calculate(ruleNoHako);
    assert.equal(cTobiNull.entryResultFor('p1').effectiveRawScore.value(), 50000);
    assert.equal(cTobiNull.entryResultFor('p2').effectiveRawScore.value(), 55000);
    assert.equal(cTobiNull.entryResultFor('p3').effectiveRawScore.value(), 0);
    assert.equal(cTobiNull.entryResultFor('p1').tobiPoint.value(), 0);
    assert.equal(cTobiNull.entryResultFor('p3').tobiPoint.value(), 0);

    // 他トビ該当者（負素点）を飛ばし相手に指定した場合は拒否
    const gTobiNegTarget = new HalfGame({
      id: 'g3-tobi-bad-target',
      gameNumber: 4,
      gameFormat: 'THREE_PLAYER',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 115000 },
        { playerId: 'p2', seatOrder: 1, rawScore: -5000, bustedBy: 'p3' },
        { playerId: 'p3', seatOrder: 2, rawScore: -5000, bustedBy: 'p1' },
      ],
    });
    assert.throws(() => gTobiNegTarget.calculate(ruleNoHako), /他トビ該当者を飛ばし相手に指定できない/);

    // 0半荘セッションでの point ⇔ raw かつ 4人 ⇔ 3人 同時切替
    playStore.updateSessionSettings('s3-5rot', {
      date: '2026-08-03',
      gameFormat: 'FOUR_PLAYER',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p1', 'p2', 'p3', 'p4'],
    });
    assert.equal(playStore.sessions().getById('s3-5rot').gameFormat(), GameFormat.FOUR_PLAYER);
    assert.equal(playStore.sessions().getById('s3-5rot').isPointInput(), true);

    playStore.updateSessionSettings('s3-5rot', {
      date: '2026-08-03',
      gameFormat: 'THREE_PLAYER',
      inputMode: 'raw',
      ruleId: 'rule-sanma-0-20',
      playerIds: ['p1', 'p2', 'p3'],
    });
    assert.equal(playStore.sessions().getById('s3-5rot').gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(playStore.sessions().getById('s3-5rot').isPointInput(), false);

    // ⑤ 3人セット0半荘時の selfSessionStat / SettlementResult / PlayerCareerDetail の「—」表示
    const zeroSettle = playStore.settleSession('s3-5rot');
    assert.equal(zeroSettle.memberStat('p1').gamesPlayed, 0);
    assert.equal(zeroSettle.memberStat('p1').averageRank, null);
    assert.equal(zeroSettle.memberStat('p1').averageRankText, '—');
    const zeroSelfStat = playStore.selfSessionStat('s3-5rot');
    assert.equal(zeroSelfStat.averageRank, null);
    assert.equal(zeroSelfStat.averageRankText, '—');
    assert.equal(zeroSelfStat.rankCounts.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(zeroSelfStat.rankCounts.totalGames(), 0);
    const zeroCareer = playStore.playerCareerDetail({ playerId: 'p1', gameFormat: 'THREE_PLAYER' });
    assert.equal(zeroCareer.sessionsPlayed(), 1);
    assert.equal(zeroCareer.gamesPlayed(), 0);
    assert.equal(zeroCareer.averageRank(), null);
    assert.equal(zeroCareer.averageRankText(), '—');
    assert.equal(zeroCareer.averageRankTone(), 'zero');
    assert.equal(zeroCareer.rankShareTextOf(1), '—');
    assert.equal(zeroCareer.rankShareTextOf(2), '—');
    assert.equal(zeroCareer.rankShareTextOf(3), '—');
    assert.equal(zeroCareer.rentaiRateText(), '—');
    assert.equal(zeroCareer.tobiRateText(), '—');

    // ④ appendThreePlayerPresetsIfMissing のID衝突連番回避、および importJson({ confirmed: false }) 非補充・既存不変
    const collideList = new ScoringRuleList([
      new ScoringRule({
        ...rule4Same.toRecord(),
        id: 'rule-sanma-0-20',
        name: '既存4人用で衝突ID',
        gameFormat: 'FOUR_PLAYER',
      }),
    ]);
    assert.equal(collideList.appendThreePlayerPresetsIfMissing(), true);
    assert.equal(collideList.count(), 4);
    assert.equal(collideList.getById('rule-sanma-0-20').gameFormat(), GameFormat.FOUR_PLAYER);
    assert.equal(collideList.getById('rule-sanma-0-20-1').gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(collideList.getById('rule-sanma-0-30').gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(collideList.getById('rule-sanma-simple').gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(collideList.appendThreePlayerPresetsIfMissing(), false);

    // confirmed: false では3人用ルール補充も既存ストア上書きも起きない
    const dryTarget = new JanboStore({ storage: new MemoryStorage() });
    dryTarget.initializeEmpty({ confirmed: true });
    dryTarget.addPlayer({ id: 'keep-p', name: '既存維持' });
    const legacyNo3p = JSON.stringify({
      version: 1,
      currentSessionId: null,
      selfPlayerId: null,
      players: [],
      rules: [rule4Same.toRecord()],
      sessions: [],
      sessionParticipants: [],
      halfGames: [],
      halfGameEntries: [],
      settledTransfers: [],
    });
    const dryResult = dryTarget.importJson(legacyNo3p, { confirmed: false });
    assert.deepEqual(dryResult, { validated: true, restored: false });
    assert.equal(dryTarget.players().count(), 1);
    assert.equal(dryTarget.rules().count(), 8);
  });
});
