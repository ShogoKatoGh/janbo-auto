import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AverageRank,
  CategorySettlement,
  EffectiveRank,
  GameDate,
  GameSession,
  GameSessionList,
  HalfGame,
  HalfGameEntry,
  JanboStore,
  Player,
  PlayerList,
  PointValue,
  RankCounts,
  RawScore,
  ScoringRule,
  ScoringRuleList,
  SettlementCategory,
  SettlementResult,
  TransferItem,
  YenAmount,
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

describe('横断共通・データ整合性ルール (RULE-CMN-001〜003)', () => {
  it('RULE-CMN-001: 初回起動時はプリセット5種と初期サンプルデータを生成し、既存データ読込と破損データ停止を検証する', () => {
    const storage = new MemoryStorage();
    const store = new JanboStore({ storage });
    const firstLoad = store.load(new Date(2026, 3, 15));

    assert.equal(firstLoad.initialized, true);
    assert.equal(store.rules().count(), 5);
    assert.equal(store.players().count(), 5);
    assert.equal(store.selfPlayerId(), 'p1');
    assert.equal(store.selfPlayer().name(), '祥吾');
    assert.equal(store.sessions().count(), 1);
    assert.equal(store.currentSessionId(), 'sess-sample-1');
    assert.equal('title' in GameSession.prototype, false);
    assert.equal('title' in JSON.parse(store.exportJson()).sessions[0], false);

    // 再起動読込（初期化されない・「自分」指定も維持される）
    const store2 = new JanboStore({ storage });
    const secondLoad = store2.load(new Date(2026, 3, 16));
    assert.equal(secondLoad.initialized, false);
    assert.equal(store2.selfPlayerId(), 'p1');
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

    // 未定義の精算区分値が保存データに含まれる場合も初期データで暗黙上書きせず即エラー停止する
    const brokenCatExported = JSON.parse(store2.exportJson());
    brokenCatExported.settledTransfers = [
      { sessionId: 'sess-sample-1', category: 'unknown', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
    ];
    const invalidCatRaw = JSON.stringify(brokenCatExported);
    storage.setItem('janbo_auto_state_v1', invalidCatRaw);
    const invalidCatStore = new JanboStore({ storage });
    assert.throws(() => invalidCatStore.load(), /未定義の精算区分値/);
    assert.equal(storage.getItem('janbo_auto_state_v1'), invalidCatRaw);

    // 旧形式の送金精算レコード（category 項目不在）は total として互換読込する
    const legacyTransferExported = JSON.parse(store2.exportJson());
    const sampleTotalTr = store2.settleSession('sess-sample-1').categorySettlement('total').transferAt(0);
    legacyTransferExported.settledTransfers = [
      {
        sessionId: 'sess-sample-1',
        fromPlayerId: sampleTotalTr.fromPlayerId(),
        toPlayerId: sampleTotalTr.toPlayerId(),
        amount: sampleTotalTr.amount(),
      },
    ];
    storage.setItem('janbo_auto_state_v1', JSON.stringify(legacyTransferExported));
    const legacyTransferStore = new JanboStore({ storage });
    assert.equal(legacyTransferStore.load().initialized, false);
    assert.equal(
      legacyTransferStore.settleSession('sess-sample-1').categorySettlement('total').transferAt(0).isSettled(),
      true
    );
    assert.equal(
      JSON.parse(storage.getItem('janbo_auto_state_v1')).settledTransfers[0].category,
      'total'
    );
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

  it('RULE-CMN-003: 数値符号・文字色トーン・未知区分値エラー・ルール連動入力欄表示判定・GameDateとYenAmountを検証する', () => {
    assert.equal(new PointValue(10).displayTone('signed'), 'positive');
    assert.equal(new PointValue(0).displayTone('signed'), 'zero');
    assert.equal(new PointValue(-0.1).displayTone('signed'), 'negative');
    assert.equal(new PointValue(10).format({ signed: true }), '+10');
    assert.equal(new PointValue(10).format({ signed: false }), '10');
    assert.throws(() => new PointValue(10).displayTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => new RawScore(1000).displayTone('unknown'), /未定義の表示区分値/);

    // YenAmount: 金額1円単位検証・加減乗算・書式・RULE-CMN-003 表示トーンと未知区分値エラー
    const plusYen = new YenAmount(1200);
    const zeroYen = new YenAmount(-0);
    const minusYen = new YenAmount(-500);
    assert.equal(plusYen.displayTone('signed'), 'positive');
    assert.equal(zeroYen.displayTone('signed'), 'zero');
    assert.equal(minusYen.displayTone('signed'), 'negative');
    assert.equal(Object.is(zeroYen.value(), -0), false);
    assert.equal(plusYen.format({ signed: true, withUnit: true }), '+1,200円');
    assert.equal(plusYen.format({ signed: false, withUnit: true }), '1,200円');
    assert.equal(zeroYen.format({ signed: true, withUnit: true }), '0円');
    assert.equal(minusYen.format({ signed: true, withUnit: true }), '-500円');
    assert.equal(plusYen.add(minusYen).value(), 700);
    assert.equal(plusYen.subtract(minusYen).value(), 1700);
    assert.equal(minusYen.negate().value(), 500);
    assert.equal(new YenAmount(200, { nonNegative: true }).multiply(-3).value(), -600);
    assert.throws(() => new YenAmount(100).displayTone('unknown'), /未定義の表示区分値/);
    assert.throws(() => new YenAmount(10.5), /1円単位の整数/);
    assert.throws(() => new YenAmount(-1, { nonNegative: true }), /0円以上の整数/);
    assert.throws(() => new YenAmount(0, { positive: true }), /1円以上の正の整数/);

    // GameDate: 日付検証・書式・比較・バックアップファイル名・未参照旧メソッド撤去
    const d1 = new GameDate('2026-04-05');
    const d2 = new GameDate(new Date(2026, 3, 20));
    assert.equal(d1.toIsoString(), '2026-04-05');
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
  it('RULE-00100-001 & 002: 対局セッション作成・初期値・参加人数制約・実績メンバー除外拒否・持ち点変更拒否を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });

    // 初期値確認（4人・対局タイトルなし）
    const draft = store.createDefaultSessionDraft(new Date(2026, 8, 5));
    assert.equal('title' in draft, false);
    assert.deepEqual(draft, {
      date: '2026-09-05',
      memo: '',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'equal',
    });

    // プレイヤー4人未満のとき初期値生成を拒否
    store.removePlayer('p5');
    store.removePlayer('p4');
    assert.throws(() => store.createDefaultSessionDraft(), /4人以上/);
    store.addPlayer({ id: 'p4', name: '恵一' });
    store.addPlayer({ id: 'p5', name: '黒瀬' });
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
      memo: '',
      ruleId: 'rule-one-three',
      rate: 50,
      chipPrice: 200,
      feeSplitMode: 'games',
    });
    assert.equal(session.feeSplitMode(), 'games');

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
      /0円以上の整数/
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
    store.resetToSample({ confirmed: true, referenceDate: new Date(2026, 3, 10) });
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

    // 完了チェックを合計・点数区分の両方でONにする
    const beforeSettle = store.settleSession('s1').categorySettlement('total');
    assert.ok(beforeSettle.transferCount() >= 2);
    const firstTransfer = beforeSettle.transferAt(0);
    const secondTransfer = beforeSettle.transferAt(1);
    store.toggleTransferSettled('s1', 'total', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId());
    store.toggleTransferSettled('s1', 'total', secondTransfer.fromPlayerId(), secondTransfer.toPlayerId());
    store.toggleTransferSettled('s1', 'score', firstTransfer.fromPlayerId(), firstTransfer.toPlayerId());

    // 半荘g3（全員25000、全員同点折半0pt）を削除 → 送金金額が変わらないため区分別の完了状態が保持され、連番が1,2になる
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
    assert.equal(afterSameSettle.categorySettlement('total').transferAt(0).isSettled(), true);
    assert.equal(afterSameSettle.categorySettlement('total').transferAt(1).isSettled(), true);
    assert.equal(afterSameSettle.categorySettlement('score').transferAt(0).isSettled(), true);

    // g1を削除 → g2が1番へ再採番され、送金金額が変化した完了状態は各区分とも消去される
    store.removeHalfGame('s1', 'g1');
    const gamesAfterRemove1 = [...store.sessions().getById('s1').gamesIterable()];
    assert.deepEqual(
      gamesAfterRemove1.map((g) => [g.id(), g.gameNumber()]),
      [['g2', 1]]
    );
    const afterChangedSettle = store.settleSession('s1');
    for (const catRes of afterChangedSettle) {
      for (const tr of catRes) {
        assert.equal(tr.isSettled(), false);
      }
    }

    // 不在半荘・不在セッション・未定義精算区分の指定はエラー
    assert.throws(() => store.removeHalfGame('s1', 'missing-g'), /存在しない/);
    assert.throws(() => store.toggleTransferSettled('missing-s', 'total', 'p4', 'p1'), /存在しない/);
    assert.throws(() => store.toggleTransferSettled('s1', 'unknown', 'p4', 'p1'), /未定義の精算区分値/);
    assert.throws(() => store.toggleTransferSettled('s1', undefined, 'p4', 'p1'), /未定義の精算区分値/);

    // セッション削除連動（関連データ一式削除＋選択中セッション更新）
    store.removeSession('s1');
    assert.equal(store.sessions().count(), 0);
    assert.equal(store.currentSessionId(), null);
    assert.throws(() => store.removeSession('s1'), /存在しない/);
  });
});

describe('対局精算・場代配分・最小送金ルール (RULE-00200-001〜006)', () => {
  it('RULE-00200-001 & 002 & 005: ポイント収支端数調整・チップ0枚調整・不一致時の非停止と送金抑止を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });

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
    assert.equal(res.memberStat('p1').pointMoney, 1);
    assert.equal(res.memberStat('p2').pointMoney, 1);
    assert.equal(res.memberStat('p3').pointMoney, 0);
    assert.equal(res.memberStat('p4').pointMoney, -2);
    assert.equal(res.settlementSum(), 0);

    // チップ合計不一致時: score と total を抑止し、整合中の fee は算出し、精算テキスト出力は抑止する
    store.updateSessionFeePayment('s-round', 'p1', 4000);
    store.updateSessionChips('s-round', { p1: 3, p2: 0, p3: 0, p4: 0 });
    const mismatchRes = store.settleSession('s-round');
    assert.equal(mismatchRes.hasChipMismatch(), true);
    assert.equal(mismatchRes.isShareTextSuppressed(), true);
    assert.equal(mismatchRes.categorySettlement('total').isSuppressed(), true);
    assert.equal(mismatchRes.categorySettlement('total').transferCount(), 0);
    assert.equal(mismatchRes.categorySettlement('score').isSuppressed(), true);
    assert.equal(mismatchRes.categorySettlement('score').transferCount(), 0);
    assert.equal(mismatchRes.categorySettlement('fee').isSuppressed(), false);
    assert.equal(mismatchRes.categorySettlement('fee').transferCount(), 3);
    assert.ok(mismatchRes.warningMessage().includes('チップ合計'));
    assert.throws(() => mismatchRes.formatShareText(store.players()), /不一致が未解消/);
    assert.throws(() => store.toggleTransferSettled('s-round', 'total', 'p4', 'p1'), /不一致が未解消/);
    assert.throws(() => store.toggleTransferSettled('s-round', 'score', 'p4', 'p1'), /不一致が未解消/);
    // 整合中の場代の精算（fee）はチップ不一致中でも完了チェックを記録できる
    assert.equal(store.toggleTransferSettled('s-round', 'fee', 'p2', 'p1'), true);
    assert.equal(store.settleSession('s-round').categorySettlement('fee').findTransfer('p2', 'p1').isSettled(), true);

    // 一括更新で合計0枚へ整合復帰（場代の完了チェックはそのまま保持される）
    store.updateSessionChips('s-round', { p1: 3, p2: -3, p3: 0, p4: 0 });
    const fixedRes = store.settleSession('s-round');
    assert.equal(fixedRes.hasChipMismatch(), false);
    assert.equal(fixedRes.isShareTextSuppressed(), false);
    assert.equal(fixedRes.categorySettlement('total').isSuppressed(), false);
    assert.equal(fixedRes.categorySettlement('score').isSuppressed(), false);
    assert.equal(fixedRes.categorySettlement('fee').findTransfer('p2', 'p1').isSettled(), true);
    assert.equal(fixedRes.chipSum(), 0);
    assert.equal(fixedRes.gameBalanceSum(), 0);
    assert.equal(fixedRes.feeSettlementSum(), 0);
    assert.equal(fixedRes.settlementSum(), 0);
    assert.equal(fixedRes.formatShareText(store.players()).split('\n')[0], '【雀簿Auto 精算】2026-04-10');

    // 旧単一精算メソッドおよび廃止メソッドが撤去されていること
    assert.equal('isTransferSuppressed' in SettlementResult.prototype, false);
    assert.equal('transferCount' in SettlementResult.prototype, false);
    assert.equal('transferAt' in SettlementResult.prototype, false);
    assert.equal('findTransfer' in SettlementResult.prototype, false);
    assert.equal('updateChip' in GameSession.prototype, false);
    assert.equal('adjustChipToZero' in GameSession.prototype, false);
    assert.equal('updateSessionChip' in JanboStore.prototype, false);
    assert.equal('adjustSessionChipToZero' in JanboStore.prototype, false);
    assert.equal('aggregateStats' in JanboStore.prototype, false);
    assert.equal('aggregateStats' in GameSessionList.prototype, false);

    // 負の単価・非整数は拒否
    assert.throws(() => store.updateSessionRate('s-round', -1), /0円以上の整数/);
    assert.throws(() => store.updateSessionChipPrice('s-round', -100), /0円以上の整数/);
    assert.throws(() => store.updateSessionChipPrice('s-round', 1.5), /1円単位の整数/);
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

    const beforeTransfers = store.settleSession('s-chip-bulk').categorySettlement('score');
    const tr0 = beforeTransfers.transferAt(0); // p4 -> p1: 600円
    const tr1 = beforeTransfers.transferAt(1); // p2 -> p1: 400円
    store.toggleTransferSettled('s-chip-bulk', 'score', tr0.fromPlayerId(), tr0.toPlayerId());
    store.toggleTransferSettled('s-chip-bulk', 'score', tr1.fromPlayerId(), tr1.toPlayerId());
    assert.equal(store.settleSession('s-chip-bulk').categorySettlement('score').transferAt(0).isSettled(), true);
    assert.equal(store.settleSession('s-chip-bulk').categorySettlement('score').transferAt(1).isSettled(), true);

    // 一括更新で送金額が変わったペア（p2->p1: 400->200）のみ完了状態がクリアされ、同一金額ペア（p4->p1: 600）は維持される
    store.updateSessionChips('s-chip-bulk', { p1: 4, p2: -1, p3: 0, p4: -3 });
    const afterBulk = store.settleSession('s-chip-bulk').categorySettlement('score');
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
    store.resetToSample({ confirmed: true, referenceDate: new Date(2026, 3, 10) });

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

    // 手動指定: 不一致時は fee と total を抑止し、整合中の score は算出し、一致時は全解除
    store.updateSessionRate('s-fee', 50);
    store.updateSessionFeeSplitMode('s-fee', 'manual');
    store.updateSessionManualFeeShare('s-fee', 'p1', 4000);
    const manualMismatch = store.settleSession('s-fee');
    assert.equal(manualMismatch.hasManualFeeMismatch(), true);
    assert.equal(manualMismatch.isShareTextSuppressed(), true);
    assert.equal(manualMismatch.categorySettlement('total').isSuppressed(), true);
    assert.equal(manualMismatch.categorySettlement('total').transferCount(), 0);
    assert.equal(manualMismatch.categorySettlement('fee').isSuppressed(), true);
    assert.equal(manualMismatch.categorySettlement('fee').transferCount(), 0);
    assert.equal(manualMismatch.categorySettlement('score').isSuppressed(), false);
    assert.ok(manualMismatch.categorySettlement('score').transferCount() > 0);
    assert.ok(manualMismatch.warningMessage().includes('手動場代'));
    assert.throws(() => store.toggleTransferSettled('s-fee', 'fee', 'p2', 'p1'), /不一致が未解消/);
    assert.throws(() => store.toggleTransferSettled('s-fee', 'total', 'p2', 'p1'), /不一致が未解消/);
    const scoreTr = manualMismatch.categorySettlement('score').transferAt(0);
    assert.equal(
      store.toggleTransferSettled('s-fee', 'score', scoreTr.fromPlayerId(), scoreTr.toPlayerId()),
      true
    );

    store.updateSessionManualFeeShare('s-fee', 'p2', 6000);
    const manualOk = store.settleSession('s-fee');
    assert.equal(manualOk.hasManualFeeMismatch(), false);
    assert.equal(manualOk.isShareTextSuppressed(), false);
    assert.equal(manualOk.categorySettlement('total').isSuppressed(), false);
    assert.equal(manualOk.categorySettlement('fee').isSuppressed(), false);
    assert.equal(manualOk.categorySettlement('score').transferAt(0).isSettled(), true);
    assert.equal(manualOk.feeSettlementSum(), 0);
    assert.equal(manualOk.settlementSum(), 0);

    // 場代総額0円でも手動負担額が非ゼロなら fee・total の不一致を検知して抑止し、score 完了状態は維持する
    store.updateSessionFeePayment('s-fee', 'p1', 0);
    const zeroFeeManualMismatch = store.settleSession('s-fee');
    assert.equal(zeroFeeManualMismatch.hasManualFeeMismatch(), true);
    assert.equal(zeroFeeManualMismatch.isShareTextSuppressed(), true);
    assert.equal(zeroFeeManualMismatch.categorySettlement('fee').isSuppressed(), true);
    assert.equal(zeroFeeManualMismatch.categorySettlement('total').isSuppressed(), true);
    assert.equal(zeroFeeManualMismatch.categorySettlement('score').isSuppressed(), false);
    assert.equal(zeroFeeManualMismatch.categorySettlement('score').transferAt(0).isSettled(), true);

    // 負の立替場代・負の手動負担額・未定義方式の拒否
    assert.throws(() => store.updateSessionFeePayment('s-fee', 'p1', -100), /0円以上の整数/);
    assert.throws(() => store.updateSessionManualFeeShare('s-fee', 'p1', -100), /0円以上の整数/);
    assert.throws(() => store.updateSessionFeeSplitMode('s-fee', 'unknown'), /未定義の場代割り勘方式/);
    assert.equal(s.id(), 's-fee');
  });

  it('RULE-00200-006: 部分集合相殺を含む厳密な最小送金回数と同件数時タイブレーク一意決定を検証する', () => {
    const rules = new ScoringRuleList();
    rules.loadPresets();
    const rule = rules.getById('rule-one-three');

    // 5人ケース: 債権者 p1(+700), p2(+600) / 債務者 p3(-600), p4(-400), p5(-300)
    // 貪欲法は p3(600)->p1(700) を選んで4回になるが、部分集合相殺 {p2(+600), p3(-600)} + {p1(+700), p4(-400), p5(-300)} は厳密3回！
    const session = new GameSession({
      id: 's-opt',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      rate: 0,
      chipPrice: 100,
      chips: { p1: 7, p2: 6, p3: -6, p4: -4, p5: -3 },
    });
    const settled = session.settle(rule).categorySettlement('total');
    assert.equal(settled.transferCount(), 3);
    const items = [...settled].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]);
    assert.deepEqual(items, [
      ['p3', 'p2', 600],
      ['p4', 'p1', 400],
      ['p5', 'p1', 300],
    ]);

    // 6人ケース: 3組ペア完全相殺（貪欲法が4回以上になるパターンでも厳密3回）
    const session6 = new GameSession({
      id: 's-opt6',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
      rate: 0,
      chipPrice: 100,
      chips: { p1: 9, p2: 5, p3: 4, p4: -6, p5: -5, p6: -7 },
    });
    // {p2(+5), p5(-5)} が1回、{p1(+9), p3(+4), p4(-6), p6(-7)} が3回 → 合計4回（貪欲法は p6(7)->p1(9)[+2], p4(6)->p2(5)[-1], p5(5)->p3(4)[-1]... で5回になるケース）
    const settled6 = session6.settle(rule).categorySettlement('score');
    assert.equal(settled6.transferCount(), 4);

    // 同件数解のタイブレーク: p1(+1000), p2(+1000), p3(-1000), p4(-1000)
    // 解A: [p3->p1:1000, p4->p2:1000] vs 解B: [p3->p2:1000, p4->p1:1000]
    // 最大送金額同値(1000)、支払者p3同値、受取者は登録順昇順で p1 < p2 のため解Aが一意選択される
    const tieSession = new GameSession({
      id: 's-tie-tr',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 0,
      chipPrice: 1000,
      chips: { p1: 1, p2: 1, p3: -1, p4: -1 },
    });
    const tieSettled = tieSession.settle(rule).categorySettlement('total');
    assert.deepEqual(
      [...tieSettled].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]),
      [
        ['p3', 'p1', 1000],
        ['p4', 'p2', 1000],
      ]
    );
  });

  it('RULE-00200-005 & 006 & RULE-00100-015: 3区分同時算出・場代精算差額・区分別完了保持とクリア・3区分共有テキスト出力・区分モデル不変性を検証する', () => {
    // SettlementCategory / CategorySettlement / TransferItem の不変性と生配列非露出を検証
    assert.equal(Object.isFrozen(SettlementCategory), true);
    assert.equal(Object.isFrozen(SettlementCategory.TOTAL), true);
    assert.equal('values' in SettlementCategory, false);
    assert.equal('toArray' in CategorySettlement.prototype, false);
    assert.throws(() => new SettlementCategory({ code: 'total' }), /SettlementCategory\.of/);
    assert.throws(() => SettlementCategory.of('invalid'), /未定義の精算区分値/);
    assert.throws(() => SettlementCategory.of(''), /未定義の精算区分値/);
    assert.throws(() => SettlementCategory.of(null), /未定義の精算区分値/);
    assert.equal(SettlementCategory.fromSettledRecord({ fromPlayerId: 'p2', toPlayerId: 'p1', amount: 500 }), SettlementCategory.TOTAL);
    assert.throws(
      () => SettlementCategory.fromSettledRecord({ category: 'bad', fromPlayerId: 'p2', toPlayerId: 'p1', amount: 500 }),
      /未定義の精算区分値/
    );
    assert.throws(
      () => SettlementCategory.fromSettledRecord({ category: null, fromPlayerId: 'p2', toPlayerId: 'p1', amount: 500 }),
      /未定義の精算区分値/
    );
    assert.throws(
      () => new TransferItem({ fromPlayerId: 'p2', toPlayerId: 'p1', amount: 500 }),
      /未定義の精算区分値/
    );

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    store.createSession({
      id: 's-3cat',
      date: '2026-05-20',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    // 半荘1戦（ワンスリー・持ち25000・返し30000・オカ+20）: p1=40000(+60pt=+3000円), p2=30000(+10pt=+500円), p3=20000(-20pt=-1000円), p4=10000(-50pt=-2500円)
    store.addHalfGame('s-3cat', {
      id: 'g1',
      entries: [
        { playerId: 'p1', seatOrder: 0, rawScore: 40000 },
        { playerId: 'p2', seatOrder: 1, rawScore: 30000 },
        { playerId: 'p3', seatOrder: 2, rawScore: 20000 },
        { playerId: 'p4', seatOrder: 3, rawScore: 10000 },
      ],
    });
    // チップ: p1=+2(+400円), p2=+2(+400円), p3=-2(-400円), p4=-2(-400円)
    // -> 点棒+チップ(score): p1=+3400, p2=+900, p3=-1400, p4=-2900
    store.updateSessionChips('s-3cat', { p1: 2, p2: 2, p3: -2, p4: -2 });
    // 立替場代: p2が8000円立替、全員均等割り（各自2000円負担）
    // -> 場代精算(fee): p1=-2000, p2=+6000, p3=-2000, p4=-2000
    // -> 実質収支: p1=+1400, p2=-1100, p3=-3400, p4=-4900
    // -> 合計精算(total): p1=+1400, p2=+6900, p3=-3400, p4=-4900
    store.updateSessionFeePayment('s-3cat', 'p2', 8000);

    const res = store.settleSession('s-3cat');
    assert.deepEqual(
      [...res].map((c) => [c.category(), c.title()]),
      [
        ['total', '合計の精算'],
        ['score', '点数の精算（点棒＋チップ）'],
        ['fee', '場代の精算'],
      ]
    );

    assert.equal(res.memberStat('p1').gameBalance, 3400);
    assert.equal(res.memberStat('p1').feeSettlement, -2000);
    assert.equal(res.memberStat('p1').netProfit, 1400);
    assert.equal(res.memberStat('p1').settlementNet, 1400);
    assert.equal(res.memberStat('p2').feeSettlement, 6000);
    assert.equal(res.memberStat('p2').feeSettlementAmount.format({ signed: true, withUnit: true }), '+6,000円');
    assert.equal(res.memberStat('p1').feeSettlementAmount.format({ signed: true, withUnit: true }), '-2,000円');

    assert.deepEqual(
      [...res.categorySettlement('total')].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]),
      [
        ['p4', 'p2', 4900],
        ['p3', 'p2', 2000],
        ['p3', 'p1', 1400],
      ]
    );
    assert.deepEqual(
      [...res.categorySettlement('score')].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]),
      [
        ['p4', 'p1', 2900],
        ['p3', 'p2', 900],
        ['p3', 'p1', 500],
      ]
    );
    assert.deepEqual(
      [...res.categorySettlement('fee')].map((t) => [t.fromPlayerId(), t.toPlayerId(), t.amount()]),
      [
        ['p1', 'p2', 2000],
        ['p3', 'p2', 2000],
        ['p4', 'p2', 2000],
      ]
    );

    // 同一ペア・同一金額（p3->p2: 2000円）が total と fee の両方に存在しても区分別に独立記録される
    store.toggleTransferSettled('s-3cat', 'total', 'p3', 'p2');
    assert.equal(store.settleSession('s-3cat').categorySettlement('total').findTransfer('p3', 'p2').isSettled(), true);
    assert.equal(store.settleSession('s-3cat').categorySettlement('fee').findTransfer('p3', 'p2').isSettled(), false);
    store.toggleTransferSettled('s-3cat', 'score', 'p4', 'p1');
    store.toggleTransferSettled('s-3cat', 'fee', 'p3', 'p2');

    const settledText = store.settleSession('s-3cat').formatShareText(store.players());
    assert.equal(
      settledText,
      [
        '【雀簿Auto 精算】2026-05-20',
        '■ 合計の精算',
        '・恵一 → ふじ: 4,900円',
        '・亀井 → ふじ: 2,000円 [済]',
        '・亀井 → 祥吾: 1,400円',
        '■ 点数の精算（点棒＋チップ）',
        '・恵一 → 祥吾: 2,900円 [済]',
        '・亀井 → ふじ: 900円',
        '・亀井 → 祥吾: 500円',
        '■ 場代の精算',
        '・祥吾 → ふじ: 2,000円',
        '・亀井 → ふじ: 2,000円 [済]',
        '・恵一 → ふじ: 2,000円',
        '■ メンバー収支',
        '・祥吾: 平均着順 1.00 / +60pt / 実質 +1,400円',
        '・ふじ: 平均着順 2.00 / +10pt / 実質 -1,100円',
        '・亀井: 平均着順 3.00 / -20pt / 実質 -3,400円',
        '・恵一: 平均着順 4.00 / -50pt / 実質 -4,900円',
      ].join('\n')
    );

    // 場代立替額を変更（8000 -> 12000）: total と fee の金額変化分は完了クリアされ、無関係な score の p4->p1 完了は保持される
    store.updateSessionFeePayment('s-3cat', 'p2', 12000);
    const afterFeeChange = store.settleSession('s-3cat');
    assert.equal(afterFeeChange.categorySettlement('total').findTransfer('p3', 'p2')?.isSettled() ?? false, false);
    assert.equal(afterFeeChange.categorySettlement('fee').findTransfer('p3', 'p2').isSettled(), false);
    assert.equal(afterFeeChange.categorySettlement('score').findTransfer('p4', 'p1').isSettled(), true);

    // fee を再度チェックONにした後、チップ不一致を発生させると score・total の完了は消去され fee の完了は保持される
    store.toggleTransferSettled('s-3cat', 'fee', 'p1', 'p2');
    store.updateSessionChips('s-3cat', { p1: 3, p2: 2, p3: -2, p4: -2 });
    const duringChipMismatch = store.settleSession('s-3cat');
    assert.equal(duringChipMismatch.categorySettlement('fee').findTransfer('p1', 'p2').isSettled(), true);
    store.updateSessionChips('s-3cat', { p1: 2, p2: 2, p3: -2, p4: -2 });
    const afterChipRecovered = store.settleSession('s-3cat');
    assert.equal(afterChipRecovered.categorySettlement('score').findTransfer('p4', 'p1').isSettled(), false);
    assert.equal(afterChipRecovered.categorySettlement('fee').findTransfer('p1', 'p2').isSettled(), true);
  });
});

describe('台帳管理・バックアップ保全ルール (RULE-00400-001〜007)', () => {
  it('RULE-00400-001: プレイヤー台帳の文字数・重複・識別色廃止・自分設定と連動解除・参照中削除拒否・名前検索絞り込みを検証する', () => {
    const store = new JanboStore();
    store.resetToSample({ confirmed: true });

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

  it('RULE-00400-002〜004: プリセット5種初期値・プリセット編集削除禁止・複製・カスタム制約・参照中削除と持ち点変更拒否を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });

    // プリセット5種検証
    assert.equal(store.rules().count(), 5);
    const r13 = store.rules().getById('rule-one-three');
    const r12 = store.rules().getById('rule-one-two');
    const r510 = store.rules().getById('rule-gotto');
    const rM = store.rules().getById('rule-mleague');
    const rY = store.rules().getById('rule-yakitori-set');

    assert.equal(r13.name(), '定番ワンスリー (10-30)');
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

    // プリセットの編集・削除拒否
    assert.throws(
      () => store.updateRule('rule-one-three', { ...r13.toRecord(), name: '改変' }),
      /プリセット計算ルールは編集できない/
    );
    assert.throws(() => store.removeRule('rule-one-three'), /プリセット計算ルールは削除できない/);

    // プリセット複製はカスタムルールとして成功
    const dup = store.duplicateRule('rule-one-three', 'rule-custom-1', 'カスタム1');
    assert.equal(dup.isPreset(), false);
    assert.equal(dup.name(), 'カスタム1');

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

    // カスタムルール参照中セッションがある場合は削除拒否、半荘登録後は持ち点変更拒否（ウマ変更は許可＋完了状態同期）
    store.createSession({
      id: 's-custom',
      date: '2026-04-10',
      ruleId: 'rule-custom-1',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 0,
    });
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
    const tr0 = store.settleSession('s-custom').categorySettlement('total').transferAt(0);
    store.toggleTransferSettled('s-custom', 'total', tr0.fromPlayerId(), tr0.toPlayerId());

    assert.throws(
      () => store.updateRule('rule-custom-1', { ...dup.toRecord(), startPoints: 30000, returnPoints: 30000 }),
      /持ち点は変更できない/
    );

    // 持ち点を維持したウマ変更は成功し、送金金額変化により完了状態がクリアされる
    store.updateRule('rule-custom-1', { ...dup.toRecord(), uma: [40, 10, -10, -40] });
    for (const tr of store.settleSession('s-custom').categorySettlement('total')) {
      assert.equal(tr.isSettled(), false);
    }
  });

  it('RULE-00400-005〜007: JSON出力・一括検証復元・不正JSON遮断・サンプル復元・全データ初期化を検証する', () => {
    const storage = new MemoryStorage();
    const store = new JanboStore({ storage });
    store.resetToSample({ confirmed: true, referenceDate: new Date(2026, 3, 15) });

    // ファイル名形式と7論理データストアおよび自分プレイヤー指定の出力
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
    assert.ok(Array.isArray(parsed.settledTransfers));

    // 確認未承認時は検証のみ行い既存データを上書きしない
    const targetStore = new JanboStore({ storage: new MemoryStorage() });
    targetStore.initializeEmpty({ confirmed: true });
    assert.equal(targetStore.selfPlayerId(), 'p1');
    targetStore.setSelfPlayer(null);
    assert.equal(targetStore.sessions().count(), 0);
    const dryRes = targetStore.importJson(jsonText, { confirmed: false });
    assert.deepEqual(dryRes, { validated: true, restored: false });
    assert.equal(targetStore.sessions().count(), 0);

    // 不正JSON（素点合計不一致・ストア欠落・isPreset欠落・memo欠落・settledTransfers重複ペア）は既存データを一切変更せずエラー中止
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

    const dupSettledPayload = JSON.parse(jsonText);
    dupSettledPayload.settledTransfers = [
      { sessionId: 'sess-sample-1', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
      { sessionId: 'sess-sample-1', fromPlayerId: 'p4', toPlayerId: 'p1', amount: 2000 },
    ];
    assert.throws(
      () => targetStore.importJson(JSON.stringify(dupSettledPayload), { confirmed: true }),
      /送金ペアが重複している/
    );

    // 未定義の精算区分値（文字列・空文字・null・数値）は既存データを一切変更せずエラー中止
    for (const badCategory of ['invalid', '', null, 123]) {
      const badCatPayload = JSON.parse(jsonText);
      badCatPayload.settledTransfers = [
        { sessionId: 'sess-sample-1', category: badCategory, fromPlayerId: 'p4', toPlayerId: 'p1', amount: 1000 },
      ];
      assert.throws(
        () => targetStore.importJson(JSON.stringify(badCatPayload), { confirmed: true }),
        /未定義の精算区分値/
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
    assert.equal(targetStore.players().count(), 5);
    assert.equal(targetStore.selfPlayerId(), 'p1');
    assert.equal(targetStore.currentSession().gameCount(), 3);

    // 旧保存JSONに sessions[].title・tieRuleOverride・colorIdx が残り、selfPlayerId と settledTransfers[].category が不在の場合は互換読込し次回保存で正規化される
    const legacyPayload = JSON.parse(jsonText);
    legacyPayload.sessions[0].title = '旧週末5人回しセット';
    legacyPayload.halfGames[0].tieRuleOverride = 'split';
    legacyPayload.players[0].colorIdx = 3;
    delete legacyPayload.selfPlayerId;
    const sampleTotalItem = store.settleSession('sess-sample-1').categorySettlement('total').transferAt(0);
    legacyPayload.settledTransfers = [
      {
        sessionId: 'sess-sample-1',
        fromPlayerId: sampleTotalItem.fromPlayerId(),
        toPlayerId: sampleTotalItem.toPlayerId(),
        amount: sampleTotalItem.amount(),
      },
    ];
    const legacyStorage = new MemoryStorage();
    legacyStorage.setItem('janbo_auto_state_v1', JSON.stringify(legacyPayload));
    const legacyStore = new JanboStore({ storage: legacyStorage });
    const legacyLoadRes = legacyStore.load(new Date(2026, 3, 15));
    assert.equal(legacyLoadRes.initialized, false);
    assert.equal(legacyStore.selfPlayerId(), null);
    assert.equal(legacyStore.currentSession().date(), '2026-04-15');
    assert.equal(
      legacyStore.settleSession('sess-sample-1').categorySettlement('total').transferAt(0).isSettled(),
      true
    );
    assert.equal(
      legacyStore.settleSession('sess-sample-1').categorySettlement('score').transferAt(0).isSettled(),
      false
    );
    const normalizedAfterSave = JSON.parse(legacyStorage.getItem('janbo_auto_state_v1'));
    assert.equal('title' in normalizedAfterSave.sessions[0], false);
    assert.equal('tieRuleOverride' in normalizedAfterSave.halfGames[0], false);
    assert.equal('colorIdx' in normalizedAfterSave.players[0], false);
    assert.equal(normalizedAfterSave.selfPlayerId, null);
    assert.deepEqual(normalizedAfterSave.settledTransfers, [
      {
        sessionId: 'sess-sample-1',
        category: 'total',
        fromPlayerId: sampleTotalItem.fromPlayerId(),
        toPlayerId: sampleTotalItem.toPlayerId(),
        amount: sampleTotalItem.amount(),
      },
    ]);

    // キャンセル時はサンプル復元も全データ初期化も既存データを変更しない
    assert.equal(targetStore.initializeEmpty({ confirmed: false }), false);
    assert.equal(targetStore.sessions().count(), 1);
    assert.equal(targetStore.selfPlayerId(), 'p1');
    assert.equal(targetStore.resetToSample({ confirmed: false }), false);

    // 承認時の全データ初期化（プリセット5種＋初期メンバー5人＋自分: 祥吾 p1＋対局0件）
    assert.equal(targetStore.initializeEmpty({ confirmed: true }), true);
    assert.equal(targetStore.rules().count(), 5);
    assert.deepEqual(
      [...targetStore.players()].map((p) => p.name()),
      ['祥吾', 'ふじ', '亀井', '恵一', '黒瀬']
    );
    assert.equal(targetStore.selfPlayerId(), 'p1');
    assert.equal(targetStore.selfPlayer().name(), '祥吾');
    assert.equal(targetStore.sessions().count(), 0);
    assert.equal(targetStore.currentSessionId(), null);

    // 承認時のサンプルデータ復元（プリセット5種＋初期メンバー5人＋自分: 祥吾 p1＋サンプル対局1件）
    assert.equal(targetStore.resetToSample({ confirmed: true, referenceDate: new Date(2026, 3, 20) }), true);
    assert.equal(targetStore.rules().count(), 5);
    assert.equal(targetStore.players().count(), 5);
    assert.equal(targetStore.selfPlayerId(), 'p1');
    assert.equal(targetStore.selfPlayer().name(), '祥吾');
    assert.equal(targetStore.sessions().count(), 1);
    assert.equal(targetStore.currentSession().date(), '2026-04-20');
  });
});

describe('対局一覧・入力順固定・同点優先選択ルール (RULE-00500-001, RULE-00100-003/007/008)', () => {
  it('RULE-00500-001: 旧同日グループ化メソッドを廃止し、対局一覧を日付降順・同日新しい登録順の一覧クラスとして整列できることを検証する', () => {
    assert.equal('groupByDateDesc' in GameSessionList.prototype, false);
    const emptyList = new GameSessionList();
    const sortedEmpty = emptyList.sortByDateDesc();
    assert.equal(sortedEmpty instanceof GameSessionList, true);
    assert.equal(Array.isArray(sortedEmpty), false);
    assert.equal(sortedEmpty.count(), 0);

    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });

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
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.createSession({
      id: 's-day2-second',
      date: '2026-04-10',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });
    store.createSession({
      id: 's-latest',
      date: '2026-04-20',
      ruleId: 'rule-one-three',
      playerIds: ['p1', 'p2', 'p3', 'p4'],
      rate: 50,
      chipPrice: 200,
    });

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
    store.resetToSample({ confirmed: true, referenceDate: new Date(2026, 3, 15) });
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
  it('RULE-CMN-002 & 003: AverageRank・EffectiveRank の0.01単位/0.5単位精度・小数第2位固定表記・標準文字色・範囲整合検証を検証する', () => {
    const minRank = new AverageRank(1);
    const midRank = new AverageRank(2.5);
    const centRank = new AverageRank(203, { unit: 'hundredths' });
    const maxRank = new AverageRank(4);

    assert.equal(minRank.value(), 1);
    assert.equal(minRank.hundredths(), 100);
    assert.equal(minRank.format(), '1.00');
    assert.equal(midRank.format(), '2.50');
    assert.equal(centRank.format(), '2.03');
    assert.equal(maxRank.format(), '4.00');
    assert.equal(midRank.displayTone(), 'positive');
    assert.equal(midRank.displayTone('unsigned'), 'positive');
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
    store.resetToSample({ confirmed: true, referenceDate: new Date(2026, 3, 15) });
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

    // 精算コピー用テキストの先頭見出しが対局日に統一され、小数第2位固定・符号なし、および0戦の「—」が出力されること
    const shareText = settled.formatShareText(store.players());
    assert.equal(shareText.split('\n')[0], '【雀簿Auto 精算】2026-04-15');
    assert.ok(shareText.includes('・祥吾: 平均着順 1.83 / '));
    assert.ok(shareText.includes('・ふじ: 平均着順 2.17 / '));
    assert.ok(shareText.includes('・亀井: 平均着順 2.33 / '));
    assert.ok(shareText.includes('・恵一: 平均着順 4.00 / '));
    assert.ok(shareText.includes('・黒瀬: 平均着順 3.00 / '));
    assert.ok(shareText.includes('・伊藤: 平均着順 — / 0pt / 実質 0円'));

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
          rate: new YenAmount(50),
          chipPrice: new YenAmount(0),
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
    assert.equal(counts.formatOf(2), '0');
    assert.equal(RankCounts.prototype.formatOf.length, 1);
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

  it('RULE-00500-002: 旧通算平均着順メソッド撤去と参加対局別「自分」成績算出（未設定・不参加・1戦以上・0戦抜け番）を検証する', () => {
    const store = new JanboStore();
    store.initializeEmpty({ confirmed: true });
    store.setSelfPlayer(null);

    // 旧「全対局通算平均着順」メソッドおよび重複旧初期台帳メソッドが撤去されていること
    assert.equal('playerAverageRanks' in JanboStore.prototype, false);
    assert.equal('loadSampleDefaults' in PlayerList.prototype, false);
    assert.equal('loadEmptyDefaults' in PlayerList.prototype, false);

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

    // セッション3: p1 参加メンバーだが半荘0戦（全員均等割りの場代のみ発生）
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
    // 第1戦(同点折半): p1=35000(1着・実効1.5位, base=+15/2? 非1位: p3=-10, p4=-20 => pool=+30 => +15, uma=(30+10)/2=+20 => +35pt)
    // 第2戦: p1=20000(3着・実効3位, base=-10, uma=-10 => -20pt)
    // 通算: 2戦, 実効着順合計=4.5 -> 平均着順 2.25, 1着1回・2着0回・3着1回・4着0回
    // 収支: pt=+15pt*50=+750円, chip=+2*200=+400円 -> 麻雀収支=+1150円, 場代按分(延べ8戦中2戦)=1000円 -> 実質収支=+150円
    const joinedStat = store.selfSessionStat('s-joined');
    assert.ok(joinedStat);
    assert.equal(joinedStat.gamesPlayed, 2);
    assert.equal(joinedStat.averageRankText, '2.25');
    assert.equal(joinedStat.averageRank.displayTone('unsigned'), 'positive');
    assert.equal(joinedStat.netProfitAmount.value(), 150);
    assert.equal(joinedStat.netProfitAmount.format({ signed: true, withUnit: true }), '+150円');
    assert.equal(
      joinedStat.rankCounts.equals(new RankCounts({ first: 1, second: 0, third: 1, fourth: 0, gamesPlayed: 2 })),
      true
    );

    // p1 不参加セッションは null を返す
    assert.equal(store.selfSessionStat('s-not-joined'), null);

    // p1 参加・0戦セッションは平均着順「—」(null)、実質収支 -2,000円、1着〜4着すべて0回を返す
    const zeroStat = store.selfSessionStat('s-zero-games');
    assert.ok(zeroStat);
    assert.equal(zeroStat.gamesPlayed, 0);
    assert.equal(zeroStat.averageRank, null);
    assert.equal(zeroStat.averageRankText, '—');
    assert.equal(zeroStat.netProfitAmount.format({ signed: true, withUnit: true }), '-2,000円');
    assert.equal(zeroStat.netProfitAmount.displayTone('signed'), 'negative');
    assert.equal(zeroStat.rankCounts.equals(new RankCounts({ gamesPlayed: 0 })), true);
  });
});
