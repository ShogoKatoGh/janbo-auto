import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AverageRank,
  BatchSessionImportPlan,
  FreeCareerDetail,
  FreeGame,
  FreeRule,
  FreeRuleList,
  FreeSession,
  FreeSessionImportPlan,
  FreeSessionList,
  FreeSettlementResult,
  GameDate,
  GameFormat,
  GameSession,
  JanboStore,
  PointAmount,
  PointValue,
} from '../src/domain/index.js';

/**
 * テスト用のインメモリストレージアダプタである。
 */
class MemoryStorage {
  #map = new Map();
  saveCount = 0;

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
    this.saveCount += 1;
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
 * 初期化済みストアを生成して返す。
 * @returns {{ store: JanboStore, storage: MemoryStorage }} ストアとストレージ
 */
function createInitializedStore() {
  const storage = new MemoryStorage();
  const store = new JanboStore({ storage });
  store.load();
  return { store, storage };
}

/**
 * テスト用に4人プレイヤーとセット対局1件を登録する。
 * @param {JanboStore} store 対象ストア
 */
function seedPlayersAndSetSession(store) {
  store.registerInitialSelfPlayer({ id: 'p1', name: '祥吾' });
  store.addPlayer({ id: 'p2', name: 'ふじ' });
  store.addPlayer({ id: 'p3', name: '亀井' });
  store.addPlayer({ id: 'p4', name: '恵一' });
  store.addPlayer({ id: 'p5', name: '黒瀬' });
  store.createSession({
    id: 'set-s1',
    date: '2026-04-10',
    gameFormat: GameFormat.FOUR_PLAYER,
    memo: 'セット基準対局',
    inputMode: 'raw',
    ruleId: 'rule-one-three',
    playerIds: ['p1', 'p2', 'p3', 'p4'],
    rate: 50,
    chipPrice: 100,
  });
  store.addHalfGame('set-s1', {
    id: 'set-g1',
    entries: [
      { playerId: 'p1', seatOrder: 0, rawScore: 40000, bustedBy: null, yakitori: false },
      { playerId: 'p2', seatOrder: 1, rawScore: 30000, bustedBy: null, yakitori: false },
      { playerId: 'p3', seatOrder: 2, rawScore: 20000, bustedBy: null, yakitori: false },
      { playerId: 'p4', seatOrder: 3, rawScore: 10000, bustedBy: null, yakitori: false },
    ],
  });
}

describe('フリー用プリセット計算ルール初期値・旧形式互換補充 (RULE-FREE-001 / RULE-CMN-001)', () => {
  it('初回起動・全データ初期化時にフリー用プリセット2種およびセット用プリセット8種が生成される', () => {
    const { store } = createInitializedStore();

    assert.equal(store.rules().count(), 8);
    assert.equal(store.freeRules().count(), 2);
    assert.equal(store.freeSessions().count(), 0);
    assert.equal(store.currentFreeSessionId(), null);
    assert.equal(store.currentFreeSession(), null);

    const presets = [...store.freeRules()].map((r) => r.toRecord());
    assert.deepEqual(presets, [
      {
        id: 'free-rule-4p',
        name: 'フリー4人',
        tablePlayerCount: 4,
        isPreset: true,
        rate: 50,
        chipPrice: 100,
        gameFee: 400,
        topPrizeFee: 200,
      },
      {
        id: 'free-rule-3p',
        name: 'フリー3人',
        tablePlayerCount: 3,
        isPreset: true,
        rate: 50,
        chipPrice: 200,
        gameFee: 300,
        topPrizeFee: 200,
      },
    ]);

    // 全データ初期化キャンセル時は既存データ不変
    store.addFreeRule({
      id: 'fr-custom',
      name: 'カスタム雀荘',
      tablePlayerCount: 4,
      rate: 50,
      chipPrice: 100,
      gameFee: 350,
      topPrizeFee: 100,
    });
    assert.equal(store.initializeEmpty({ confirmed: false }), false);
    assert.equal(store.freeRules().count(), 3);

    // 承認時はフリープリセット2種へ初期化
    assert.equal(store.initializeEmpty({ confirmed: true }), true);
    assert.equal(store.freeRules().count(), 2);
    assert.equal(store.freeSessions().count(), 0);
  });

  it('旧形式バックアップJSON（フリー3ストア不在）および freeRules 空配列は互換読込のうえ2種補充し、既存1件以上時は補充しない', () => {
    const { store } = createInitializedStore();
    seedPlayersAndSetSession(store);
    const fullPayload = JSON.parse(store.exportJson());

    // 1. フリー関連3ストア不在の旧形式バックアップJSON
    const legacyPayload = { ...fullPayload };
    delete legacyPayload.freeRules;
    delete legacyPayload.freeSessions;
    delete legacyPayload.freeGames;
    delete legacyPayload.currentFreeSessionId;

    const legacyStore = new JanboStore({ storage: new MemoryStorage() });
    const dryRes = legacyStore.importJson(JSON.stringify(legacyPayload), { confirmed: false });
    assert.deepEqual(dryRes, { validated: true, restored: false });
    assert.equal(legacyStore.freeRules().count(), 0);

    const res = legacyStore.importJson(JSON.stringify(legacyPayload), { confirmed: true });
    assert.deepEqual(res, { validated: true, restored: true });
    assert.equal(legacyStore.freeRules().count(), 2);
    assert.equal(legacyStore.freeSessions().count(), 0);
    assert.equal(legacyStore.sessions().count(), 1);

    // 2. freeRules が空配列の場合も2種補充される
    const emptyFreeRulesPayload = {
      ...fullPayload,
      freeRules: [],
      freeSessions: [],
      freeGames: [],
    };
    const emptyStore = new JanboStore({ storage: new MemoryStorage() });
    emptyStore.importJson(JSON.stringify(emptyFreeRulesPayload), { confirmed: true });
    assert.equal(emptyStore.freeRules().count(), 2);

    // 3. 既にカスタム1件存在する場合は補充されない
    const oneCustomPayload = {
      ...fullPayload,
      freeRules: [
        {
          id: 'fr-only-one',
          name: 'マイ雀荘',
          tablePlayerCount: 4,
          isPreset: false,
          rate: 50,
          chipPrice: 200,
          gameFee: 400,
          topPrizeFee: 100,
        },
      ],
      freeSessions: [],
      freeGames: [],
    };
    const customStore = new JanboStore({ storage: new MemoryStorage() });
    customStore.importJson(JSON.stringify(oneCustomPayload), { confirmed: true });
    assert.equal(customStore.freeRules().count(), 1);
    assert.equal(customStore.freeRules().first().id(), 'fr-only-one');
  });
});

describe('フリー計算ルールの保存検証・先頭追加・編集・複製・削除制約 (RULE-FREE-002)', () => {
  it('FreeRule の正常境界（0P許容）・要約整形・設定一致判定・異常値拒否を検証する', () => {
    const zeroRule = new FreeRule({
      id: 'fr-zero',
      name: '  ノーレート体験  ',
      tablePlayerCount: 3,
      isPreset: false,
      rate: 0,
      chipPrice: 0,
      gameFee: 0,
      topPrizeFee: 0,
    });
    assert.equal(zeroRule.id(), 'fr-zero');
    assert.equal(zeroRule.name(), 'ノーレート体験');
    assert.equal(zeroRule.tablePlayerCount(), 3);
    assert.equal(zeroRule.gameFormat(), GameFormat.THREE_PLAYER);
    assert.equal(zeroRule.badgeLabel(), '三麻フリー');
    assert.equal(zeroRule.rate(), 0);
    assert.equal(zeroRule.chipPrice(), 0);
    assert.equal(zeroRule.gameFee(), 0);
    assert.equal(zeroRule.topPrizeFee(), 0);
    assert.match(zeroRule.formatSummary(), /3人/);

    const sameSettingsOtherName = new FreeRule({
      id: 'fr-other',
      name: '別店舗名',
      tablePlayerCount: 3,
      isPreset: true,
      rate: 0,
      chipPrice: 0,
      gameFee: 0,
      topPrizeFee: 0,
    });
    assert.equal(zeroRule.hasSameSettings(sameSettingsOtherName), true);

    const diffTable = new FreeRule({ ...zeroRule.toRecord(), id: 'fr-4p', tablePlayerCount: 4 });
    assert.equal(zeroRule.hasSameSettings(diffTable), false);
    assert.equal(diffTable.badgeLabel(), 'フリー');

    // 異常値拒否
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), id: '  ' }), /フリー計算ルールID/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), name: '' }), /フリー計算ルール名/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), tablePlayerCount: 2 }), /卓人数は4または3/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), tablePlayerCount: 5 }), /卓人数は4または3/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), tablePlayerCount: '4' }), /卓人数は4または3/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), rate: -1 }), /0P以上の整数/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), chipPrice: -10 }), /0P以上の整数/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), gameFee: 300.5 }), /1P単位の整数/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), topPrizeFee: -100 }), /0P以上の整数/);
    assert.throws(() => new FreeRule({ ...zeroRule.toRecord(), isPreset: 'yes' }), /プリセット区分/);
  });

  it('先頭追加・複製・編集（凍結セッション非波及）・参照中および最後の1件削除拒否を検証する', () => {
    const { store } = createInitializedStore();

    // 新規追加は台帳先頭（1件目）
    const added = store.addFreeRule({
      id: 'fr-shop-a',
      name: '雀荘A (点5)',
      tablePlayerCount: 4,
      rate: 50,
      chipPrice: 100,
      gameFee: 450,
      topPrizeFee: 100,
    });
    assert.equal(store.freeRules().first().id(), added.id());
    assert.equal(added.isPreset(), false);

    // 複製も先頭（1件目）
    const dup = store.duplicateFreeRule('free-rule-3p', 'fr-3p-dup');
    assert.equal(store.freeRules().first().id(), dup.id());
    assert.equal(dup.name(), 'フリー3人（複製）');
    assert.equal(dup.isPreset(), false);
    assert.equal(dup.tablePlayerCount(), 3);

    // フィルタリング検証
    assert.equal(store.freeRules().filterByTablePlayerCount(4).count(), 2);
    assert.equal(store.freeRules().filterByTablePlayerCount(3).count(), 2);
    assert.throws(() => store.freeRules().filterByTablePlayerCount(5), /卓人数は4または3/);

    // セッション作成後にルール台帳を編集しても過去フリー対局の凍結値は不変
    const fs = store.createFreeSession({
      id: 'fs-1',
      date: '2026-04-20',
      freeRuleId: 'fr-shop-a',
    });
    store.updateFreeRule('fr-shop-a', {
      name: '雀荘A 改定後',
      tablePlayerCount: 4,
      rate: 100,
      chipPrice: 500,
      gameFee: 600,
      topPrizeFee: 300,
    });
    assert.equal(store.freeRules().getById('fr-shop-a').name(), '雀荘A 改定後');
    assert.equal(fs.appliedRuleName(), '雀荘A (点5)');
    assert.equal(fs.rate(), 50);
    assert.equal(fs.gameFee(), 450);

    // 参照中ルールは削除不可
    assert.equal(store.canRemoveFreeRule('fr-shop-a'), false);
    assert.throws(() => store.removeFreeRule('fr-shop-a'), /参照中のフリー計算ルールは削除できない/);

    // 未参照ルールは残り1件になるまで削除可能、最後の1件は削除不可
    assert.equal(store.canRemoveFreeRule('fr-3p-dup'), true);
    store.removeFreeRule('fr-3p-dup');
    store.removeFreeRule('free-rule-4p');
    store.removeFreeRule('free-rule-3p');
    assert.equal(store.freeRules().count(), 1);

    // セッションを削除して未参照にしても最後の1件は削除拒否
    store.removeFreeSession('fs-1');
    assert.equal(store.canRemoveFreeRule('fr-shop-a'), false);
    assert.throws(() => store.removeFreeRule('fr-shop-a'), /最後の1件は削除できない/);
    assert.throws(() => store.removeFreeRule('missing-rule'), /存在しない/);
  });
});

describe('フリー対局セッション作成・設定変更・半荘CRUD・連番再採番 (RULE-FREE-003 / RULE-FREE-004)', () => {
  it('初期候補解決・ルール凍結・0半荘時卓人数変更可・半荘登録後の卓人数変更拒否・削除を検証する', () => {
    const { store } = createInitializedStore();

    // 履歴0件時の初期値
    assert.equal(store.defaultNewSessionKind(), 'FOUR_PLAYER');
    assert.equal(store.defaultFreeRuleId(), 'free-rule-4p');
    const draft0 = store.createDefaultFreeSessionDraft('2026-04-21');
    assert.equal(draft0.date, '2026-04-21');
    assert.equal(draft0.freeRuleId, 'free-rule-4p');
    assert.equal(draft0.tablePlayerCount, 4);
    assert.equal(draft0.gameFee, 400);

    // 4人点ピン相当のカスタムルールを1件追加しておく（同卓人数ルール変更検証用）
    store.addFreeRule({
      id: 'fr-4p-pin',
      name: 'カスタム4人点ピン',
      tablePlayerCount: 4,
      rate: 100,
      chipPrice: 500,
      gameFee: 600,
      topPrizeFee: 200,
    });

    // 3人フリー作成後は直近形式が FREE、直近フリー計算ルールが 3p になる
    const s1 = store.createFreeSession({
      id: 'fs-3p',
      date: '2026-04-21',
      freeRuleId: 'free-rule-3p',
      memo: '初回三麻フリー',
    });
    assert.equal(store.defaultNewSessionKind(), 'FREE');
    assert.equal(store.defaultFreeRuleId(), 'free-rule-3p');
    assert.equal(s1.tablePlayerCount(), 3);
    assert.equal(s1.chipDelta(), 0);
    assert.equal(s1.manualTotalFee(), null);
    assert.equal(s1.memo(), '初回三麻フリー');

    // 0半荘時は卓人数が異なるルール（3人 -> 4人）へ変更可能
    store.updateFreeSessionSettings('fs-3p', {
      freeRuleId: 'fr-4p-pin',
      memo: '4人へ変更',
    });
    assert.equal(s1.tablePlayerCount(), 4);
    assert.equal(s1.appliedRuleName(), 'カスタム4人点ピン');
    assert.equal(s1.rate(), 100);
    assert.equal(s1.chipPrice(), 500);
    assert.equal(s1.gameFee(), 600);
    assert.equal(s1.topPrizeFee(), 200);

    // 半荘1件追加後は卓人数が異なるルール（4人 -> 3人）への変更を拒否
    store.addFreeGame('fs-3p', { id: 'fg-1', finishRank: 1, point: 45.2 });
    assert.throws(
      () => store.updateFreeSessionSettings('fs-3p', { freeRuleId: 'free-rule-3p' }),
      /卓人数が異なるフリー計算ルールへは変更できない/
    );

    // 同一卓人数ルール（4人 -> 4人）への変更および単価個別調整は許可
    store.updateFreeSessionSettings('fs-3p', {
      date: '2026-04-22',
      freeRuleId: 'free-rule-4p',
      gameFee: 350,
      topPrizeFee: 0,
      memo: '割引デー',
    });
    assert.equal(s1.date(), '2026-04-22');
    assert.equal(s1.appliedRuleName(), 'フリー4人');
    assert.equal(s1.rate(), 50);
    assert.equal(s1.gameFee(), 350);
    assert.equal(s1.topPrizeFee(), 0);
    assert.equal(s1.memo(), '割引デー');

    // 異常系検証
    assert.throws(
      () => store.createFreeSession({ id: 'fs-bad', date: '2026-02-30', freeRuleId: 'free-rule-4p' }),
      /実在する日付ではない/
    );
    assert.throws(
      () => store.createFreeSession({ id: 'fs-bad2', date: '2026-04-22', freeRuleId: 'no-such-rule' }),
      /存在しない/
    );
    assert.throws(
      () => store.updateFreeSessionSettings('fs-3p', { gameFee: -100 }),
      /0P以上の整数/
    );
    assert.throws(
      () => store.updateFreeSessionSettings('fs-3p', { topPrizeFee: 1.5 }),
      /1P単位の整数/
    );
    assert.throws(() => store.removeFreeSession('no-such-session'), /存在しない/);

    // 削除確認
    store.removeFreeSession('fs-3p');
    assert.equal(store.freeSessions().count(), 0);
    assert.equal(store.currentFreeSessionId(), null);
  });

  it('4人/3人着順境界・0.1ptスコア正規化・半荘編集・削除時1始まり連番再採番・チップ/換算更新を検証する', () => {
    const { store } = createInitializedStore();
    store.createFreeSession({ id: 'fs-4', date: '2026-04-20', freeRuleId: 'free-rule-4p' });
    store.createFreeSession({ id: 'fs-3', date: '2026-04-20', freeRuleId: 'free-rule-3p' });

    // 4人フリーの着順境界 (1..4) と -0 正規化
    const g1 = store.addFreeGame('fs-4', { id: 'fg-4-1', finishRank: 1, point: 32.5 });
    const g2 = store.addFreeGame('fs-4', { id: 'fg-4-2', finishRank: 4, point: -0 });
    const g3 = store.addFreeGame('fs-4', { id: 'fg-4-3', finishRank: 2, point: -12.3 });
    assert.equal(g1.gameNumber(), 1);
    assert.equal(g2.gameNumber(), 2);
    assert.equal(Object.is(g2.point().value(), 0), true);
    assert.equal(g3.gameNumber(), 3);

    // 4人フリー異常系
    assert.throws(() => store.addFreeGame('fs-4', { id: 'fg-x1', finishRank: 0, point: 0 }), /1〜4の整数/);
    assert.throws(() => store.addFreeGame('fs-4', { id: 'fg-x2', finishRank: 5, point: 0 }), /1〜4の整数/);
    assert.throws(() => store.addFreeGame('fs-4', { id: 'fg-x3', finishRank: 2, point: 1.25 }), /0\.1pt単位/);
    assert.throws(() => store.addFreeGame('fs-4', { id: 'fg-4-1', finishRank: 1, point: 10 }), /重複/);
    // セッション横断の半荘ID重複も拒否
    assert.throws(() => store.addFreeGame('fs-3', { id: 'fg-4-1', finishRank: 1, point: 10 }), /重複/);

    // 3人フリー着順境界 (1..3、4着は拒否)
    store.addFreeGame('fs-3', { id: 'fg-3-1', finishRank: 3, point: -25.5 });
    assert.throws(() => store.addFreeGame('fs-3', { id: 'fg-3-bad', finishRank: 4, point: -30 }), /1〜3の整数/);

    // 半荘編集
    store.updateFreeGame('fs-4', 'fg-4-2', { finishRank: 3, point: -5.5 });
    assert.equal(store.freeSessions().getById('fs-4').gameById('fg-4-2').finishRank(), 3);
    assert.equal(store.freeSessions().getById('fs-4').gameById('fg-4-2').point().value(), -5.5);
    assert.throws(
      () => store.updateFreeGame('fs-4', 'fg-missing', { finishRank: 1, point: 10 }),
      /存在しない/
    );

    // 途中半荘削除後の連番再採番 (#1, #2, #3 -> #2削除 -> #1, #2)
    store.removeFreeGame('fs-4', 'fg-4-2');
    const remaining = [...store.freeSessions().getById('fs-4').gamesIterable()];
    assert.deepEqual(
      remaining.map((g) => ({ id: g.id(), num: g.gameNumber() })),
      [
        { id: 'fg-4-1', num: 1 },
        { id: 'fg-4-3', num: 2 },
      ]
    );
    assert.throws(() => store.removeFreeGame('fs-4', 'fg-missing'), /存在しない/);

    // 換算・チップ単価・チップ増減枚数更新
    store.updateFreeSessionRate('fs-4', 0);
    store.updateFreeSessionChipPrice('fs-4', 0);
    store.updateFreeSessionChipDelta('fs-4', -4);
    const fs4 = store.freeSessions().getById('fs-4');
    assert.equal(fs4.rate(), 0);
    assert.equal(fs4.chipPrice(), 0);
    assert.equal(fs4.chipDelta(), -4);
    assert.throws(() => store.updateFreeSessionRate('fs-4', -50), /0P以上の整数/);
    assert.throws(() => store.updateFreeSessionChipPrice('fs-4', 10.5), /1P単位の整数/);
    assert.throws(() => store.updateFreeSessionChipDelta('fs-4', 1.5), /1枚単位の整数/);
  });
});

describe('フリー対局の個人収支計算・手動ゲーム代上書き・集計テキスト出力 (RULE-FREE-005)', () => {
  it('4人フリー・3人フリーの個人収支、手動ゲーム代上書き（0P含む）・解除、0半荘時「—」、テキスト出力を検算する', () => {
    const { store } = createInitializedStore();

    // 1. 0半荘フリー対局
    store.createFreeSession({ id: 'fs-empty', date: '2026-04-01', freeRuleId: 'free-rule-4p' });
    store.updateFreeSessionChipDelta('fs-empty', 2);
    const emptyRes = store.settleFreeSession('fs-empty');
    assert.equal(emptyRes instanceof FreeSettlementResult, true);
    assert.equal(emptyRes.gameCount(), 0);
    assert.equal(emptyRes.averageRank(), null);
    assert.equal(emptyRes.averageRankText(), '—');
    assert.equal(emptyRes.averageRankTone('unsigned'), 'zero');
    assert.equal(emptyRes.totalPoints().value(), 0);
    assert.equal(emptyRes.scoreAmount().value(), 0);
    assert.equal(emptyRes.chipAmount().value(), 200);
    assert.equal(emptyRes.autoTotalFee().value(), 0);
    assert.equal(emptyRes.appliedTotalFee().value(), 0);
    assert.equal(emptyRes.appliedTotalFeeTone('unsigned'), 'zero');
    assert.equal(emptyRes.netBalance().value(), 200);

    // 2. 4人フリー（換算50, チップ100, ゲーム代400, トップ賞200）
    store.createFreeSession({ id: 'fs-calc', date: '2026-04-15', freeRuleId: 'free-rule-4p' });
    // 3半荘: 1着 +42.3, 2着 +10.2, 4着 -35.0 => 合計 +17.5pt
    // スコア換算 = round(17.5 * 50) = 875P
    // チップ = +3枚 * 100 = +300P
    // 自動ゲーム代 = 400 * 3 + 200 * 1 = 1,400P
    // 純収支 = 875 + 300 - 1,400 = -225P
    // 平均着順 = (1 + 2 + 4) / 3 = 2.333... => 2.33
    store.addFreeGame('fs-calc', { id: 'fc-1', finishRank: 1, point: 42.3 });
    store.addFreeGame('fs-calc', { id: 'fc-2', finishRank: 2, point: 10.2 });
    store.addFreeGame('fs-calc', { id: 'fc-3', finishRank: 4, point: -35.0 });
    store.updateFreeSessionChipDelta('fs-calc', 3);

    const autoRes = store.settleFreeSession('fs-calc');
    assert.equal(autoRes.gameCount(), 3);
    assert.equal(autoRes.rankCounts().first(), 1);
    assert.equal(autoRes.rankCounts().second(), 1);
    assert.equal(autoRes.rankCounts().third(), 0);
    assert.equal(autoRes.rankCounts().fourth(), 1);
    assert.equal(autoRes.averageRank().format(), '2.33');
    assert.equal(autoRes.averageRankTone('unsigned'), 'positive');
    assert.equal(autoRes.totalPoints().value(), 17.5);
    assert.equal(autoRes.scoreAmount().value(), 875);
    assert.equal(autoRes.chipDelta(), 3);
    assert.equal(autoRes.chipAmount().value(), 300);
    assert.equal(autoRes.autoTotalFee().value(), 1400);
    assert.equal(autoRes.manualTotalFee(), null);
    assert.equal(autoRes.appliedTotalFee().value(), 1400);
    assert.equal(autoRes.appliedTotalFeeTone('unsigned'), 'positive');
    assert.equal(autoRes.isManualTotalFeeApplied(), false);
    assert.equal(autoRes.netBalance().value(), -225);

    const shareAuto = autoRes.formatShareText();
    assert.match(shareAuto, /2026-04-15/);
    assert.match(shareAuto, /フリー4人（4人フリー）/);
    assert.match(shareAuto, /3戦/);
    assert.match(shareAuto, /2\.33/);
    assert.match(shareAuto, /1着:1 \/ 2着:1 \/ 3着:0 \/ 4着:1/);
    assert.match(shareAuto, /\+17\.5pt/);
    assert.match(shareAuto, /\+875P/);
    assert.match(shareAuto, /\+3枚（\+300P）/);
    assert.match(shareAuto, /1,400P/);
    assert.match(shareAuto, /-225P/);

    // 手動上書き: 1,000P へ変更 => 純収支 = 875 + 300 - 1,000 = +175P
    store.updateFreeSessionManualTotalFee('fs-calc', 1000);
    const manualRes = store.settleFreeSession('fs-calc');
    assert.equal(manualRes.autoTotalFee().value(), 1400);
    assert.equal(manualRes.manualTotalFee().value(), 1000);
    assert.equal(manualRes.appliedTotalFee().value(), 1000);
    assert.equal(manualRes.isManualTotalFeeApplied(), true);
    assert.equal(manualRes.netBalance().value(), 175);
    assert.match(manualRes.formatShareText(), /1,000P（手動指定）/);
    assert.match(manualRes.formatShareText(), /\+175P/);

    // 手動上書き 0P（無料券等）=> 純収支 = 1,175P
    store.updateFreeSessionManualTotalFee('fs-calc', 0);
    assert.equal(store.settleFreeSession('fs-calc').appliedTotalFee().value(), 0);
    assert.equal(store.settleFreeSession('fs-calc').netBalance().value(), 1175);

    // null で自動計算復帰
    store.updateFreeSessionManualTotalFee('fs-calc', null);
    assert.equal(store.settleFreeSession('fs-calc').isManualTotalFeeApplied(), false);
    assert.equal(store.settleFreeSession('fs-calc').appliedTotalFee().value(), 1400);

    // 異常値拒否
    assert.throws(() => store.updateFreeSessionManualTotalFee('fs-calc', -1), /0P以上の整数/);
    assert.throws(() => store.updateFreeSessionManualTotalFee('fs-calc', 500.5), /1P単位の整数/);
    assert.throws(() => autoRes.appliedTotalFeeTone('signed'), /非損益項目/);

    // 3. 3人フリー検算（換算50, チップ200, ゲーム代300, トップ賞200）
    store.createFreeSession({ id: 'fs-3p-calc', date: '2026-04-18', freeRuleId: 'free-rule-3p' });
    store.addFreeGame('fs-3p-calc', { id: 'f3-1', finishRank: 1, point: 50 });
    store.addFreeGame('fs-3p-calc', { id: 'f3-2', finishRank: 2, point: -10 });
    store.addFreeGame('fs-3p-calc', { id: 'f3-3', finishRank: 1, point: 30 });
    store.updateFreeSessionChipDelta('fs-3p-calc', -1);
    const res3 = store.settleFreeSession('fs-3p-calc');
    // 合計pt = +70pt => スコア換算 = +3,500P, チップ = -200P
    // 自動ゲーム代 = 300 * 3 + 200 * 2 = 1,300P
    // 純収支 = 3,500 - 200 - 1,300 = +2,000P
    // 平均着順 = (1+2+1)/3 = 1.333... => 1.33
    assert.equal(res3.badgeLabel(), '三麻フリー');
    assert.equal(res3.averageRank().format(), '1.33');
    assert.equal(res3.averageRankTone('unsigned'), 'positive');
    assert.equal(res3.autoTotalFee().value(), 1300);
    assert.equal(res3.netBalance().value(), 2000);
    assert.match(res3.formatShareText(), /3人フリー/);
    assert.match(res3.formatShareText(), /1着:2 \/ 2着:1 \/ 3着:0/);
    assert.equal(res3.formatShareText().includes('4着:'), false);

    // 4. 3人フリーで平均着順 > 2.00（2.33）のときは赤文字 negative となること
    store.createFreeSession({ id: 'fs-3p-bad', date: '2026-04-19', freeRuleId: 'free-rule-3p' });
    store.addFreeGame('fs-3p-bad', { id: 'f3b-1', finishRank: 2, point: 0 });
    store.addFreeGame('fs-3p-bad', { id: 'f3b-2', finishRank: 2, point: 0 });
    store.addFreeGame('fs-3p-bad', { id: 'f3b-3', finishRank: 3, point: -20 });
    const res3Bad = store.settleFreeSession('fs-3p-bad');
    assert.equal(res3Bad.averageRank().format(), '2.33');
    assert.equal(res3Bad.averageRankTone('unsigned'), 'negative');
  });
});

describe('対局一覧の混在表示・ソート・フィルター・自分のみ (RULE-FREE-006 / RULE-00500-001/004)', () => {
  it('セットとフリーの混在降順ソート、4択形式フィルター、自分のみ包含、メンバー検索時のフリー非一致、ルール絞り込みを検証する', () => {
    const { store } = createInitializedStore();
    seedPlayersAndSetSession(store); // set-s1: 2026-04-10, 4人セット, p1(自分)参加

    // 同日 2026-04-10 にフリー作成 -> 同日新登録順でフリーが先頭に来る
    store.createFreeSession({ id: 'free-1', date: '2026-04-10', freeRuleId: 'free-rule-4p' });
    // 同日 2026-04-10 に自分不参加の3人セット作成 -> さらに先頭
    store.createSession({
      id: 'set-s2-3p',
      date: '2026-04-10',
      gameFormat: GameFormat.THREE_PLAYER,
      memo: '自分不参加三麻',
      inputMode: 'point',
      ruleId: null,
      playerIds: ['p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 100,
    });
    // より新しい日付 2026-04-20 の3人フリー
    store.createFreeSession({ id: 'free-2', date: '2026-04-20', freeRuleId: 'free-rule-3p' });

    const allMixed = store.listMixedSessions();
    assert.deepEqual(
      allMixed.map((item) => `${item.kind}:${item.session.id()}`),
      ['free:free-2', 'set:set-s2-3p', 'free:free-1', 'set:set-s1']
    );

    // 形式4択フィルター
    assert.deepEqual(
      store.listMixedSessions({ formatFilter: 'FOUR_PLAYER' }).map((i) => i.session.id()),
      ['set-s1']
    );
    assert.deepEqual(
      store.listMixedSessions({ formatFilter: 'THREE_PLAYER' }).map((i) => i.session.id()),
      ['set-s2-3p']
    );
    assert.deepEqual(
      store.listMixedSessions({ formatFilter: 'FREE' }).map((i) => i.session.id()),
      ['free-2', 'free-1']
    );

    // 自分のみ ON: 自分参加セット + フリー対局を含め、自分不参加セットを除外
    assert.deepEqual(
      store.listMixedSessions({ selfOnly: true }).map((i) => i.session.id()),
      ['free-2', 'free-1', 'set-s1']
    );

    // メンバー検索語入力時はフリー対局を非一致とする
    assert.deepEqual(
      store.listMixedSessions({ memberQuery: 'ふじ' }).map((i) => i.session.id()),
      ['set-s2-3p', 'set-s1']
    );

    // ルール絞り込み
    assert.deepEqual(
      store.listMixedSessions({ ruleId: 'free-rule-3p' }).map((i) => i.session.id()),
      ['free-2']
    );
    assert.deepEqual(
      store.listMixedSessions({ ruleId: GameSession.POINT_INPUT_FILTER_ID }).map((i) => i.session.id()),
      ['set-s2-3p']
    );
    assert.deepEqual(
      store.listMixedSessions({ ruleId: 'rule-one-three' }).map((i) => i.session.id()),
      ['set-s1']
    );

    // 期間指定
    assert.deepEqual(
      store
        .listMixedSessions({ period: 'custom', startDate: '2026-04-15', endDate: '2026-04-30' })
        .map((i) => i.session.id()),
      ['free-2']
    );

    // 異常系検証
    assert.throws(() => store.listMixedSessions({ formatFilter: 'INVALID' }), /未定義の対局形式/);
    assert.throws(() => store.listMixedSessions({ ruleId: 'no-such-rule' }), /存在しない/);
    assert.throws(
      () => store.listMixedSessions({ formatFilter: 'FREE', ruleId: 'rule-one-three' }),
      /セット計算ルールは指定できない/
    );
    assert.throws(
      () => store.listMixedSessions({ formatFilter: 'FOUR_PLAYER', ruleId: 'free-rule-4p' }),
      /フリー計算ルールは指定できない/
    );
    assert.throws(
      () => store.listMixedSessions({ period: 'custom', startDate: '2026-04-20', endDate: '2026-04-10' }),
      /開始日が終了日より後/
    );
  });
});

describe('フリー通算成績（4人/3人分離・総ゲーム代・年別/月別純収支推移）(RULE-FREE-007)', () => {
  it('4人フリーと3人フリーを分離集計し、総ゲーム代・連対率・構成比・純収支推移の整合性を検証する', () => {
    const { store } = createInitializedStore();

    // 0件時の4人フリー通算成績
    const emptyDetail = store.freeCareerDetail({ tablePlayerCount: 4 });
    assert.equal(emptyDetail instanceof FreeCareerDetail, true);
    assert.equal(emptyDetail.cardTitle(), '4人フリー成績');
    assert.equal(emptyDetail.sessionsPlayed(), 0);
    assert.equal(emptyDetail.gamesPlayed(), 0);
    assert.equal(emptyDetail.averageRank(), null);
    assert.equal(emptyDetail.averageRankText(), '—');
    assert.equal(emptyDetail.rentaiRate(), null);
    assert.equal(emptyDetail.rentaiRateText(), '—');
    assert.equal(emptyDetail.rankShareTextOf(1), '—');
    assert.equal(emptyDetail.totalGameFee().value(), 0);
    assert.equal(emptyDetail.totalGameFeeTone('unsigned'), 'zero');
    assert.equal(emptyDetail.totalBalance().value(), 0);
    assert.equal(emptyDetail.defaultTrendGranularity(), 'monthly');

    // 4人フリー 2年跨ぎ 2セッション
    // Session A (2025-12-20, プリセットフリー4人: rate50, chip100, fee400, top200)
    //   2戦: 1着 +40pt, 3着 -10pt => 合計 +30pt (+1,500P), チップ +2 (+200P), 自動ゲーム代 = 800 + 200 = 1,000P
    //   純収支 = 1,500 + 200 - 1,000 = +700P
    store.createFreeSession({ id: 'f4-2025', date: '2025-12-20', freeRuleId: 'free-rule-4p' });
    store.addFreeGame('f4-2025', { id: 'g4-1', finishRank: 1, point: 40 });
    store.addFreeGame('f4-2025', { id: 'g4-2', finishRank: 3, point: -10 });
    store.updateFreeSessionChipDelta('f4-2025', 2);

    // Session B (2026-01-10, カスタム4人点ピン: rate100, chip500, fee600, top200, 手動ゲーム代 1,500P)
    //   2戦: 2着 +10pt, 4着 -30pt => 合計 -20pt (-2,000P), チップ -1 (-500P), 適用ゲーム代 = 1,500P
    //   純収支 = -2,000 - 500 - 1,500 = -4,000P
    store.addFreeRule({
      id: 'fr-4p-pin',
      name: 'カスタム4人点ピン',
      tablePlayerCount: 4,
      rate: 100,
      chipPrice: 500,
      gameFee: 600,
      topPrizeFee: 200,
    });
    store.createFreeSession({ id: 'f4-2026', date: '2026-01-10', freeRuleId: 'fr-4p-pin' });
    store.addFreeGame('f4-2026', { id: 'g4-3', finishRank: 2, point: 10 });
    store.addFreeGame('f4-2026', { id: 'g4-4', finishRank: 4, point: -30 });
    store.updateFreeSessionChipDelta('f4-2026', -1);
    store.updateFreeSessionManualTotalFee('f4-2026', 1500);

    // 3人フリー 1セッション（4人集計に混入しないこと）
    // Session C (2026-01-15, プリセットフリー3人: rate50, chip200, fee300, top200)
    //   2戦: 1着 +50pt, 2着 +10pt => 合計 +60pt (+3,000P), チップ +3 (+600P), 自動ゲーム代 = 600 + 200 = 800P
    //   純収支 = 3,000 + 600 - 800 = +2,800P
    store.createFreeSession({ id: 'f3-2026', date: '2026-01-15', freeRuleId: 'free-rule-3p' });
    store.addFreeGame('f3-2026', { id: 'g3-1', finishRank: 1, point: 50 });
    store.addFreeGame('f3-2026', { id: 'g3-2', finishRank: 2, point: 10 });
    store.updateFreeSessionChipDelta('f3-2026', 3);

    // 4人フリー通算検証（平均着順 2.50 ちょうどは標準文字色 positive、2026年は 3.00 のため赤文字 negative）
    const d4 = store.freeCareerDetail({ tablePlayerCount: 4 });
    assert.equal(d4.sessionsPlayed(), 2);
    assert.equal(d4.gamesPlayed(), 4);
    assert.equal(d4.rankCounts().first(), 1);
    assert.equal(d4.rankCounts().second(), 1);
    assert.equal(d4.rankCounts().third(), 1);
    assert.equal(d4.rankCounts().fourth(), 1);
    assert.equal(d4.rankShareTextOf(1), '25.0%');
    assert.equal(d4.rentaiRateText(), '50.0%');
    assert.equal(d4.averageRankText(), '2.50');
    assert.equal(d4.averageRankTone('unsigned'), 'positive');
    assert.equal(d4.totalPoints().value(), 10);
    assert.equal(d4.totalChips(), 1);
    assert.equal(d4.formatTotalChips(), '+1枚');
    assert.equal(d4.totalGameFee().value(), 2500);
    assert.equal(d4.totalGameFeeTone('unsigned'), 'positive');
    assert.equal(d4.totalBalance().value(), -3300);

    // 2年跨ぎのため初期粒度は yearly、年別・月別推移が純収支一致
    assert.equal(d4.defaultTrendGranularity(), 'yearly');
    assert.equal(d4.yearlyStats().count(), 2);
    assert.equal(d4.yearlyStats().findByYear('2025').balance().value(), 700);
    assert.equal(d4.yearlyStats().findByYear('2025').averageRankTone('unsigned'), 'positive');
    assert.equal(d4.yearlyStats().findByYear('2026').balance().value(), -4000);
    assert.equal(d4.yearlyStats().findByYear('2026').averageRankTone('unsigned'), 'negative');
    assert.equal(d4.yearlyStats().findByYear('2026').cumulativeBalance().value(), -3300);
    const m2026 = d4.monthlyStatsForYear('2026');
    assert.equal(m2026.count(), 1);
    assert.equal(m2026.findByYearMonth('2026-01').balance().value(), -4000);
    assert.equal(m2026.findByYearMonth('2026-01').averageRankTone('unsigned'), 'negative');

    // 3人フリー通算検証
    const d3 = store.freeCareerDetail({ tablePlayerCount: 3 });
    assert.equal(d3.cardTitle(), '3人フリー成績');
    assert.equal(d3.sessionsPlayed(), 1);
    assert.equal(d3.gamesPlayed(), 2);
    assert.equal(d3.averageRankText(), '1.50');
    assert.equal(d3.averageRankTone('unsigned'), 'positive');
    assert.equal(d3.rentaiRateText(), '100.0%');
    assert.equal(d3.totalGameFee().value(), 800);
    assert.equal(d3.totalBalance().value(), 2800);
    assert.equal(d3.defaultTrendGranularity(), 'monthly');

    // ルール絞り込み
    const d4Pin = store.freeCareerDetail({ tablePlayerCount: 4, freeRuleId: 'fr-4p-pin' });
    assert.equal(d4Pin.sessionsPlayed(), 1);
    assert.equal(d4Pin.totalBalance().value(), -4000);
    assert.equal(d4Pin.averageRankText(), '3.00');
    assert.equal(d4Pin.averageRankTone('unsigned'), 'negative');

    // 異常系: 未定義卓人数、卓人数不一致ルール、混在セッション直接投入
    assert.throws(() => store.freeCareerDetail({ tablePlayerCount: 2 }), /未定義のフリー卓人数/);
    assert.throws(
      () => store.freeCareerDetail({ tablePlayerCount: 4, freeRuleId: 'free-rule-3p' }),
      /卓人数が一致しない/
    );
    assert.throws(
      () => new FreeCareerDetail({ tablePlayerCount: 4, sessions: store.freeSessions() }),
      /異なる卓人数のセッションが混在/
    );
    assert.throws(() => d4.totalGameFeeTone('signed'), /非損益項目/);
  });
});

describe('単一フリー対局JSON入出力・10ストアバックアップ・複数JSON混在マージ (RULE-FREE-008)', () => {
  it('単一フリー対局JSON出力・種別自動判別・ルール自動紐付け/新規先頭追加・衝突解決（overwrite/duplicate）・半荘ID重複回避を検証する', () => {
    const { store: src } = createInitializedStore();
    src.addFreeRule({
      id: 'fr-local-shop',
      name: '地元フリー雀荘',
      tablePlayerCount: 4,
      rate: 50,
      chipPrice: 300,
      gameFee: 450,
      topPrizeFee: 100,
    });
    src.createFreeSession({
      id: 'fs-export-1',
      date: '2026-04-25',
      freeRuleId: 'fr-local-shop',
      memo: '地元対局',
    });
    src.addFreeGame('fs-export-1', { id: 'fg-exp-1', finishRank: 1, point: 40.5 });
    src.addFreeGame('fs-export-1', { id: 'fg-exp-2', finishRank: 2, point: 12.0 });
    src.updateFreeSessionChipDelta('fs-export-1', 2);
    src.updateFreeSessionManualTotalFee('fs-export-1', 900);

    const exported = src.exportFreeSessionBackup('fs-export-1');
    assert.equal(exported.fileName, 'janbo-auto-free-session-2026-04-25-fs-export-1.json');
    assert.equal(src.detectImportJsonType(exported.content), 'free-session');

    // 1. 未登録ルールを持つ別ストアへ取込 -> ルール新規作成され先頭へ配置
    const { store: dest } = createInitializedStore();
    const dry = dest.importFreeSessionJson(exported.content, { confirmed: false });
    assert.equal(dry.validated, true);
    assert.equal(dry.imported, false);
    assert.equal(dry.plan instanceof FreeSessionImportPlan, true);
    assert.equal(dry.plan.ruleAction(), 'new');
    assert.equal(dry.plan.hasSessionIdConflict(), false);
    assert.equal(dest.freeRules().count(), 2);
    assert.equal(dest.freeSessions().count(), 0);

    const imp1 = dest.importFreeSessionJson(exported.content, { confirmed: true });
    assert.equal(imp1.imported, true);
    assert.equal(imp1.action, 'added');
    assert.equal(dest.freeRules().count(), 3);
    assert.equal(dest.freeRules().first().name(), '地元フリー雀荘');
    assert.equal(dest.freeRules().first().isPreset(), false);
    assert.equal(dest.freeSessions().count(), 1);
    assert.equal(dest.settleFreeSession('fs-export-1').netBalance().value(), src.settleFreeSession('fs-export-1').netBalance().value());

    // 2. 同一フリー対局ID衝突時: conflictMode 未指定/add/不正値は拒否
    assert.throws(
      () => dest.importFreeSessionJson(exported.content, { confirmed: true }),
      /衝突解決方式/
    );
    assert.throws(
      () => dest.importFreeSessionJson(exported.content, { confirmed: true, conflictMode: 'add' }),
      /衝突解決方式/
    );

    // 3. duplicate で別対局として追加 -> 既存ルールに自動紐付け（ルール増加なし）、新セッションID＋新半荘ID採番
    const impDup = dest.importFreeSessionJson(exported.content, {
      confirmed: true,
      conflictMode: 'duplicate',
    });
    assert.equal(impDup.action, 'duplicated');
    assert.notEqual(impDup.sessionId, 'fs-export-1');
    assert.equal(impDup.plan.ruleAction(), 'existing');
    assert.equal(dest.freeRules().count(), 3);
    assert.equal(dest.freeSessions().count(), 2);
    const dupGames = [...dest.freeSessions().getById(impDup.sessionId).gamesIterable()];
    assert.equal(dupGames.every((g) => g.id() !== 'fg-exp-1' && g.id() !== 'fg-exp-2'), true);

    // 4. overwrite で上書き（メモ変更を反映）
    src.updateFreeSessionSettings('fs-export-1', { memo: '更新済みメモ' });
    const updatedJson = src.exportFreeSessionJson('fs-export-1');
    const impOv = dest.importFreeSessionJson(updatedJson, {
      confirmed: true,
      conflictMode: 'overwrite',
    });
    assert.equal(impOv.action, 'overwritten');
    assert.equal(dest.freeSessions().getById('fs-export-1').memo(), '更新済みメモ');

    // 4b. ルール自動紐付け境界: (a) ID異なり名称＋設定一致 -> 既存紐付け、(b) ID同一だが設定不一致 -> 別IDで新規先頭追加
    const diffIdSameNameJson = JSON.parse(exported.content);
    diffIdSameNameJson.freeSession.id = 'fs-match-by-name';
    diffIdSameNameJson.freeSession.freeRuleId = 'fr-other-id-same-name';
    diffIdSameNameJson.freeRule.id = 'fr-other-id-same-name';
    diffIdSameNameJson.freeGames = diffIdSameNameJson.freeGames.map((g, i) => ({
      ...g,
      id: `fg-name-${i}`,
      freeSessionId: 'fs-match-by-name',
    }));
    const impNameMatch = dest.importFreeSessionJson(JSON.stringify(diffIdSameNameJson), { confirmed: true });
    assert.equal(impNameMatch.plan.ruleAction(), 'existing');
    assert.equal(impNameMatch.plan.resolvedRuleId(), 'fr-local-shop');
    assert.equal(dest.freeRules().count(), 3);

    const sameIdDiffSettingsJson = JSON.parse(exported.content);
    sameIdDiffSettingsJson.freeSession.id = 'fs-same-rule-id-diff-settings';
    sameIdDiffSettingsJson.freeSession.gameFee = 550;
    sameIdDiffSettingsJson.freeRule.gameFee = 550;
    sameIdDiffSettingsJson.freeGames = sameIdDiffSettingsJson.freeGames.map((g, i) => ({
      ...g,
      id: `fg-diffset-${i}`,
      freeSessionId: 'fs-same-rule-id-diff-settings',
    }));
    const impDiffSet = dest.importFreeSessionJson(JSON.stringify(sameIdDiffSettingsJson), { confirmed: true });
    assert.equal(impDiffSet.plan.ruleAction(), 'new');
    assert.notEqual(impDiffSet.plan.resolvedRuleId(), 'fr-local-shop');
    assert.equal(dest.freeRules().first().id(), impDiffSet.plan.resolvedRuleId());
    assert.equal(dest.freeRules().count(), 4);

    // 4c. 参照元ルールが別卓人数へ変更済みのフリー対局エクスポートは凍結スナップショット由来ルールを出力する
    src.updateFreeRule('fr-local-shop', {
      name: '地元3人へ変更後',
      tablePlayerCount: 3,
      rate: 50,
      chipPrice: 300,
      gameFee: 450,
      topPrizeFee: 100,
    });
    const snapExport = JSON.parse(src.exportFreeSessionJson('fs-export-1'));
    assert.equal(snapExport.freeRule.tablePlayerCount, 4);
    assert.equal(snapExport.freeRule.name, '地元フリー雀荘');

    // 5. 異常JSONは既存データを変更せず即停止
    const badVersion = JSON.parse(exported.content);
    badVersion.version = 2;
    assert.throws(() => dest.importFreeSessionJson(JSON.stringify(badVersion), { confirmed: true }), /未対応/);

    const badRank = JSON.parse(exported.content);
    badRank.freeSession.tablePlayerCount = 3;
    badRank.freeRule.tablePlayerCount = 3;
    badRank.freeGames[0].finishRank = 4;
    assert.throws(() => dest.importFreeSessionJson(JSON.stringify(badRank), { confirmed: true }), /1〜3の整数/);

    const badGameRef = JSON.parse(exported.content);
    badGameRef.freeGames[0].freeSessionId = 'other-session';
    assert.throws(
      () => dest.importFreeSessionJson(JSON.stringify(badGameRef), { confirmed: true }),
      /フリー対局セッションIDが一致しない/
    );
  });

  it('複数JSONファイル混在（セット対局JSON＋フリー対局JSON＋バックアップJSON）の一括マージと衝突3方式（skip/overwrite/duplicate）を検証する', () => {
    const { store: srcA } = createInitializedStore();
    seedPlayersAndSetSession(srcA); // set-s1
    const setJson = srcA.exportSessionJson('set-s1');

    const { store: srcB } = createInitializedStore();
    srcB.addFreeRule({
      id: 'fr-conflict-only',
      name: '衝突専用雀荘',
      tablePlayerCount: 4,
      rate: 50,
      chipPrice: 100,
      gameFee: 500,
      topPrizeFee: 200,
    });
    srcB.createFreeSession({ id: 'fs-conflict', date: '2026-04-12', freeRuleId: 'fr-conflict-only' });
    srcB.addFreeGame('fs-conflict', { id: 'fg-c1', finishRank: 1, point: 30 });
    const freeConflictJson = srcB.exportFreeSessionJson('fs-conflict');

    const { store: srcC } = createInitializedStore();
    srcC.addFreeRule({
      id: 'fr-new-3p',
      name: '新規三麻店',
      tablePlayerCount: 3,
      rate: 100,
      chipPrice: 500,
      gameFee: 400,
      topPrizeFee: 200,
    });
    srcC.createFreeSession({ id: 'fs-new-3p', date: '2026-04-19', freeRuleId: 'fr-new-3p' });
    srcC.addFreeGame('fs-new-3p', { id: 'fg-n1', finishRank: 2, point: -5.5 });
    const backupFreeOnlyJson = srcC.exportJson();

    // 宛先ストアには fs-conflict のみ既存登録（別ルールで作成）
    const makeDest = () => {
      const { store, storage } = createInitializedStore();
      store.createFreeSession({
        id: 'fs-conflict',
        date: '2026-04-11',
        freeRuleId: 'free-rule-4p',
        memo: '既存フリー',
      });
      store.addFreeGame('fs-conflict', { id: 'fg-c1', finishRank: 4, point: -40 });
      return { store, storage };
    };

    // 1. skip: 衝突した fs-conflict のみスキップされ、スキップ対局専用の fr-conflict-only は追加されない！
    //    セット set-s1 と新規フリー fs-new-3p（＋ fr-new-3p）は1回保存で取り込まれる。
    const { store: destSkip, storage: storageSkip } = makeDest();
    const savesBefore = storageSkip.saveCount;
    const planSkip = destSkip.planBatchSessionImport([setJson, freeConflictJson, backupFreeOnlyJson]);
    assert.equal(planSkip instanceof BatchSessionImportPlan, true);
    assert.equal(planSkip.totalSessionCount(), 3);
    assert.equal(planSkip.setSessionCount(), 1);
    assert.equal(planSkip.freeSessionCount(), 2);
    assert.equal(planSkip.conflictSessionCount(), 1);
    assert.equal(planSkip.canMerge(), true);

    const resSkip = destSkip.importBatchSessions([setJson, freeConflictJson, backupFreeOnlyJson], {
      confirmed: true,
      conflictMode: 'skip',
    });
    assert.equal(resSkip.imported, true);
    assert.equal(storageSkip.saveCount, savesBefore + 1);
    assert.deepEqual(resSkip.importedSessionIds, ['set-s1']);
    assert.deepEqual(resSkip.importedFreeSessionIds, ['fs-new-3p']);
    assert.equal(destSkip.freeRules().has('fr-conflict-only'), false);
    assert.equal(destSkip.freeRules().has('fr-new-3p'), true);
    assert.equal(destSkip.freeSessions().getById('fs-conflict').memo(), '既存フリー');

    // 2. overwrite: 衝突フリー対局も上書き＋ルール追加
    const { store: destOv } = makeDest();
    const resOv = destOv.importBatchSessions([setJson, freeConflictJson, backupFreeOnlyJson], {
      confirmed: true,
      conflictMode: 'overwrite',
    });
    assert.equal(resOv.resolved.overwrittenCount, 1);
    assert.equal(resOv.resolved.addedCount, 2);
    assert.equal(destOv.freeRules().has('fr-conflict-only'), true);
    assert.equal(destOv.freeSessions().getById('fs-conflict').date(), '2026-04-12');
    assert.equal(destOv.freeSessions().count(), 2);
    assert.equal(destOv.sessions().count(), 1);

    // 3. duplicate: 衝突フリー対局を新ID・新半荘IDで追加し既存保持
    const { store: destDup } = makeDest();
    const resDup = destDup.importBatchSessions([freeConflictJson, backupFreeOnlyJson], {
      confirmed: true,
      conflictMode: 'duplicate',
    });
    assert.equal(resDup.resolved.duplicatedCount, 1);
    assert.equal(destDup.freeSessions().count(), 3);
    const dupId = resDup.importedFreeSessionIds[0];
    assert.notEqual(dupId, 'fs-conflict');
    assert.equal(destDup.freeSessions().getById(dupId).hasGameId('fg-c1'), false);

    // 4. 全件スキップ時は既存データ不変・保存なし
    const { store: destAllSkip, storage: storageAllSkip } = makeDest();
    const beforeAllSkipJson = destAllSkip.exportJson();
    const beforeAllSkipSaves = storageAllSkip.saveCount;
    const allSkipRes = destAllSkip.importBatchSessions([freeConflictJson], {
      confirmed: true,
      conflictMode: 'skip',
    });
    assert.equal(allSkipRes.imported, true);
    assert.equal(allSkipRes.resolved.targetSessionCount, 0);
    assert.deepEqual(allSkipRes.importedFreeSessionIds, []);
    assert.equal(storageAllSkip.saveCount, beforeAllSkipSaves);
    assert.equal(destAllSkip.exportJson(), beforeAllSkipJson);

    // 5. 複数ファイル内で同一フリー対局IDが重複している場合はエラー停止
    assert.throws(
      () => destDup.planBatchSessionImport([freeConflictJson, freeConflictJson]),
      /同一のフリー対局セッションIDが重複している/
    );

    // 5. 全10ストアバックアップ往復の完全復元と異常ストア拒否
    const backup10 = destOv.exportJson();
    const roundTrip = new JanboStore({ storage: new MemoryStorage() });
    roundTrip.importJson(backup10, { confirmed: true });
    assert.equal(roundTrip.sessions().count(), 1);
    assert.equal(roundTrip.freeSessions().count(), 2);
    assert.equal(roundTrip.freeRules().count(), destOv.freeRules().count());

    const brokenFreeRules = JSON.parse(backup10);
    brokenFreeRules.freeRules = 'not-an-array';
    assert.throws(
      () => new JanboStore().importJson(JSON.stringify(brokenFreeRules), { confirmed: true }),
      /配列ではない/
    );

    const orphanFreeGame = JSON.parse(backup10);
    orphanFreeGame.freeGames.push({
      id: 'fg-orphan',
      freeSessionId: 'missing-fs',
      gameNumber: 1,
      finishRank: 1,
      point: 10,
    });
    assert.throws(
      () => new JanboStore().importJson(JSON.stringify(orphanFreeGame), { confirmed: true }),
      /フリー対局セッションが存在しない/
    );
  });
});
