import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AppliedYaku,
  AppliedYakuList,
  FuBreakdown,
  HandLocalRule,
  Meld,
  MeldList,
  TileKind,
  TileKindList,
  WinCondition,
  WinningHand,
  YakuKind,
} from '../src/domain/hand/index.js';

describe('38種牌コード・ドラ次位・枚数制約 (RULE-00100-019 / RULE-00100-020)', () => {
  it('TileKind は38種とYakuKind43種を定義し、ドラ表示牌の次位解決と不正コード拒否を行う', () => {
    const allTiles = [...TileKind];
    assert.equal(allTiles.length, 38);
    assert.equal(TileKind.of('0m').baseCode(), '5m');
    assert.equal(TileKind.of('0p').isRedDora(), true);
    assert.equal(TileKind.of('5p').isRedDora(), false);
    assert.equal(TileKind.of('9m').nextDoraBaseTile().code(), '1m');
    assert.equal(TileKind.of('0p').nextDoraBaseTile().code(), '6p');
    assert.equal(TileKind.of('4z').nextDoraBaseTile().code(), '1z');
    assert.equal(TileKind.of('7z').nextDoraBaseTile().code(), '5z');
    assert.throws(() => TileKind.of('back').nextDoraBaseTile());
    assert.throws(() => TileKind.of('unknown'));

    const allYaku = [...YakuKind];
    assert.equal(allYaku.length, 43);
  });

  it('門前枚数過不足・副露5組・面子構成不正・同一牌5枚以上・赤ドラ2枚・立直OFF時裏ドラを拒否する', () => {
    // 門前枚数不足
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['1m', '2m', '3m'],
          winningTile: '4m',
        })
    );
    // 同一牌種5枚以上（表ドラ表示牌合算含む）
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['1m', '1m', '1m', '1m', '2p', '3p', '4p', '5s', '6s', '7s', '8s', '8s', '8s'],
          winningTile: '9s',
          doraIndicators: ['1m'],
        })
    );
    // 赤ドラ2枚以上
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['0m', '0m', '4m', '6m', '2p', '3p', '4p', '5s', '6s', '7s', '8s', '8s', '8s'],
          winningTile: '5m',
        })
    );
    // 立直OFF時の裏ドラ表示牌指定
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['2m', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '6s', '7s', '8s', '9s'],
          winningTile: '9s',
          uraDoraIndicators: ['1m'],
        })
    );
    // 副露構成不正（非連続チー・異牌ポン・3枚暗槓）
    assert.throws(() => new Meld({ type: 'chi', tiles: ['1m', '2m', '4m'] }));
    assert.throws(() => new Meld({ type: 'pon', tiles: ['1m', '1m', '2m'] }));
    assert.throws(() => new Meld({ type: 'ankan', tiles: ['1z', '1z', '1z'] }));
    // 副露5組
    assert.throws(() =>
      new MeldList([
        new Meld({ type: 'pon', tiles: ['1m', '1m', '1m'] }),
        new Meld({ type: 'pon', tiles: ['2m', '2m', '2m'] }),
        new Meld({ type: 'pon', tiles: ['3m', '3m', '3m'] }),
        new Meld({ type: 'pon', tiles: ['4m', '4m', '4m'] }),
        new Meld({ type: 'pon', tiles: ['5m', '5m', '5m'] }),
      ]).assertDeclaredMax4()
    );
    // 副露あり時の門前手牌枚数超過（副露1組時は10枚必須のところ11枚）
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '2p'],
          winningTile: '2p',
          melds: [new Meld({ type: 'pon', tiles: ['5z', '5z', '5z'] })],
        })
    );
    // ドラ表示牌・裏ドラ表示牌の6枚超過拒否
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['2m', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '6s', '7s', '8s', '9s'],
          winningTile: '9s',
          doraIndicators: ['1m', '1p', '1s', '1z', '2z', '3z'],
        })
    );
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['2m', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '6s', '7s', '8s', '9s'],
          winningTile: '9s',
          uraDoraIndicators: ['1m', '1p', '1s', '1z', '2z', '3z'],
          condition: new WinCondition({ situationalFlags: ['riichi'] }),
        })
    );
    // 門前手牌・和了牌・ドラ表示牌への裏牌（back）拒否
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['back', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '6s', '7s', '8s', '9s'],
          winningTile: '9s',
        })
    );
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['2m', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '6s', '7s', '8s', '9s'],
          winningTile: 'back',
        })
    );
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['2m', '3m', '4m', '5m', '6m', '7m', '2p', '3p', '4p', '6s', '7s', '8s', '9s'],
          winningTile: '9s',
          doraIndicators: ['back'],
        })
    );
    // 赤ドラを含む自然整列（4m < 0m < 6m）の検証
    const sorted = new TileKindList(['6m', '0m', '4m']).sortedByNaturalOrder();
    assert.deepEqual(
      [...sorted].map((tile) => tile.code()),
      ['4m', '0m', '6m']
    );
  });
});

describe('対局条件・状況役制約およびローカルルール設定 (RULE-00100-021 / RULE-00100-022)', () => {
  it('親と自風の矛盾、本場・供託範囲外、状況役の排他・前提違反、およびHandLocalRule不正値を拒否する', () => {
    assert.throws(() => new WinCondition({ isDealer: true, seatWind: '2z' }));
    assert.throws(() => new WinCondition({ isDealer: false, seatWind: '1z' }));
    assert.throws(() => new WinCondition({ honbaCount: -1 }));
    assert.throws(() => new WinCondition({ honbaCount: 100 }));
    assert.throws(() => new WinCondition({ kyotakuCount: 100 }));
    assert.throws(() => new WinCondition({ situationalFlags: ['riichi', 'doubleRiichi'] }));
    assert.throws(() => new WinCondition({ situationalFlags: ['ippatsu'] }));
    assert.throws(() => new WinCondition({ winType: 'tsumo', situationalFlags: ['riichi', 'ippatsu', 'rinshan'] }));
    assert.throws(() => new WinCondition({ winType: 'tsumo', situationalFlags: ['haitei', 'rinshan'] }));
    assert.throws(() => new WinCondition({ winType: 'ron', situationalFlags: ['houtei', 'chankan'] }));
    assert.throws(() => new WinCondition({ winType: 'ron', situationalFlags: ['haitei'] }));
    assert.throws(() => new WinCondition({ winType: 'tsumo', situationalFlags: ['houtei'] }));
    assert.throws(() => new WinCondition({ winType: 'tsumo', isDealer: false, situationalFlags: ['tenhou'] }));
    assert.throws(() => new WinCondition({ winType: 'tsumo', isDealer: true, situationalFlags: ['chiihou'] }));
    assert.throws(() => new WinCondition({ winType: 'tsumo', isDealer: true, situationalFlags: ['tenhou', 'haitei'] }));

    // HandLocalRule の未定義型・不正選択肢拒否
    assert.throws(() => new HandLocalRule({ kiriageMangan: /** @type {any} */ ('on') }));
    assert.throws(() => new HandLocalRule({ kuitanEnabled: /** @type {any} */ (1) }));
    assert.throws(() => new HandLocalRule({ doubleWindPairFu: /** @type {any} */ (6) }));

    // 副露に対する状況役制約（鳴き立直・槓子なし嶺上開花・暗槓あり天和）
    const openPon = new MeldList([new Meld({ type: 'pon', tiles: ['5z', '5z', '5z'] })]);
    const ankan = new MeldList([new Meld({ type: 'ankan', tiles: ['5z', '5z', '5z', '5z'] })]);
    assert.throws(() => new WinCondition({ situationalFlags: ['riichi'] }).validateAgainstMelds(openPon));
    assert.throws(() => new WinCondition({ winType: 'tsumo', situationalFlags: ['rinshan'] }).validateAgainstMelds(openPon));
    assert.doesNotThrow(() => new WinCondition({ winType: 'tsumo', situationalFlags: ['rinshan'] }).validateAgainstMelds(ankan));
    assert.throws(() =>
      new WinCondition({ winType: 'tsumo', isDealer: true, situationalFlags: ['tenhou'] }).validateAgainstMelds(ankan)
    );
  });

  it('切り上げ満貫・喰いタン・連風牌雀頭符のローカルルール切替が算出結果へ反映される', () => {
    // 子 30符4飜（立直・平和・赤2 = 4飜30符、9s雀頭で断么九なし）: OFF=7,700 / ON=満貫8,000
    const handBase = {
      closedTiles: ['2m', '3m', '4m', '0m', '6m', '7m', '2p', '3p', '4p', '0s', '6s', '9s', '9s'],
      winningTile: '7s',
      condition: new WinCondition({ winType: 'ron', isDealer: false, situationalFlags: ['riichi'] }),
    };
    const offRes = new WinningHand({ ...handBase, localRule: new HandLocalRule({ kiriageMangan: false }) }).calculateScore();
    assert.equal(offRes.hanTotal(), 4);
    assert.equal(offRes.roundedFu(), 30);
    assert.equal(offRes.tierLabel(), null);
    assert.equal(offRes.ronPayment(), 7700);

    const onRes = new WinningHand({ ...handBase, localRule: new HandLocalRule({ kiriageMangan: true }) }).calculateScore();
    assert.equal(onRes.tierLabel(), '満貫');
    assert.equal(onRes.ronPayment(), 8000);

    // 子 60符3飜（副底20 + 門前ロン10 + 1m暗槓32 = 62 → 70符ではなく、1m明槓16 + 5z暗刻8 + 門前不可なので、
    // 副底20 + ツモ2 + 1m暗槓32 = 54 → 60符、門前清自摸和1 + 立直1 + ドラ1 = 3飜60符）: OFF=7,700 / ON=満貫8,000
    const hand60Fu3Han = {
      closedTiles: ['2m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9p', '9p'],
      winningTile: '9s',
      melds: [new Meld({ type: 'ankan', tiles: ['1m', '1m', '1m', '1m'] })],
      doraIndicators: ['3p'], // ドラ4p × 1枚
      condition: new WinCondition({ winType: 'tsumo', isDealer: false, situationalFlags: ['riichi'] }),
    };
    const off60 = new WinningHand({ ...hand60Fu3Han, localRule: new HandLocalRule({ kiriageMangan: false }) }).calculateScore();
    assert.equal(off60.hanTotal(), 3);
    assert.equal(off60.roundedFu(), 60);
    assert.equal(off60.tierLabel(), null);
    assert.equal(off60.tsumoNonDealerPayment(), 2000);
    assert.equal(off60.tsumoDealerPayment(), 3900);

    const on60 = new WinningHand({ ...hand60Fu3Han, localRule: new HandLocalRule({ kiriageMangan: true }) }).calculateScore();
    assert.equal(on60.tierLabel(), '満貫');
    assert.equal(on60.tsumoNonDealerPayment(), 2000);
    assert.equal(on60.tsumoDealerPayment(), 4000);

    // 喰いタン ON=成立(1,000点) / OFF=役なしエラー
    const kuitanInput = {
      closedTiles: ['2m', '3m', '4m', '4p', '5p', '6p', '6s', '7s', '2s', '2s'],
      winningTile: '8s',
      melds: [new Meld({ type: 'chi', tiles: ['3s', '4s', '5s'] })],
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    };
    const kuitanOn = new WinningHand({ ...kuitanInput, localRule: new HandLocalRule({ kuitanEnabled: true }) }).calculateScore();
    assert.equal(kuitanOn.yakuList().hasCode('tanyao'), true);
    assert.equal(kuitanOn.roundedFu(), 30); // 喰い平和形ロン30符切り上げ
    assert.equal(kuitanOn.ronPayment(), 1000);

    assert.throws(
      () => new WinningHand({ ...kuitanInput, localRule: new HandLocalRule({ kuitanEnabled: false }) }).calculateScore(),
      /役なし/
    );

    // 連風牌雀頭符（東場東家 1z 1z 雀頭・副露あり・2m 3m 4m チー・5p 6p 7p 順子・5z 5z 5z ポン・6s 8s の 7s 嵌張ロン）
    // 副底20 + 么九明刻4 + 嵌張2 + 連風牌雀頭(2 or 4) = 28→30符 vs 30→30符 の境界ではなく、
    // 副底20 + 中張明刻2(4pポン) + 嵌張2 + 門前ロン10 = 34 + 連風牌(2 or 4) = 36→40 vs 38→40 でもない、
    // 20 + 10(門前ロン) + 8(么九暗刻1s) + 2(嵌張) = 40 + 連風牌(2=42→50符 vs 4=44→50符) ではなく、
    // 副底20 + 門前ロン10 + 中張明刻なし + 連風牌(2=32→40符) vs 副底20 + ツモ2 + 么九暗刻8 + 連風牌(2=32→40 vs 4=34→40) ではなく、
    // 境界ちょうどの30 vs 32 を作る: 副底20 + 中張暗刻4 + 么九明刻4(白ポン) + 両面0 + 連風牌(2=30→30符 vs 4=32→40符)!
    const doubleWindInput = {
      closedTiles: ['3m', '3m', '3m', '2p', '3p', '4p', '5s', '6s', '1z', '1z'],
      winningTile: '7s',
      melds: [new Meld({ type: 'pon', tiles: ['5z', '5z', '5z'] })],
      condition: new WinCondition({ winType: 'ron', isDealer: true, roundWind: '1z', seatWind: '1z' }),
    };
    const dw2 = new WinningHand({ ...doubleWindInput, localRule: new HandLocalRule({ doubleWindPairFu: 2 }) }).calculateScore();
    assert.equal(dw2.fuBreakdown()?.pairFu(), 2);
    assert.equal(dw2.fuBreakdown()?.rawTotalFu(), 30);
    assert.equal(dw2.roundedFu(), 30);
    assert.equal(dw2.ronPayment(), 1500);

    const dw4 = new WinningHand({ ...doubleWindInput, localRule: new HandLocalRule({ doubleWindPairFu: 4 }) }).calculateScore();
    assert.equal(dw4.fuBreakdown()?.pairFu(), 4);
    assert.equal(dw4.fuBreakdown()?.rawTotalFu(), 32);
    assert.equal(dw4.roundedFu(), 40);
    assert.equal(dw4.ronPayment(), 2000);
  });
});

describe('符計算例外・通常役・喰い下がり・上位包含・ドラ計上 (RULE-00100-024 / RULE-00100-025)', () => {
  it('平和ツモ20符・平和ロン30符・七対子25符固定（4枚使い不可）を正確に算出する', () => {
    // 平和ツモ（子 20符2飜 = 400/700）
    const pinfuTsumo = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '4p', '5p', '6p', '6s', '7s', '8s', '9p', '9p', '2s', '3s'],
      winningTile: '4s',
      condition: new WinCondition({ winType: 'tsumo', isDealer: false }),
    }).calculateScore();
    assert.equal(pinfuTsumo.yakuList().hasCode('pinfu'), true);
    assert.equal(pinfuTsumo.yakuList().hasCode('menzenTsumo'), true);
    assert.equal(pinfuTsumo.roundedFu(), 20);
    assert.equal(pinfuTsumo.fuBreakdown()?.isFixedSpecial(), true);
    assert.equal(pinfuTsumo.tsumoNonDealerPayment(), 400);
    assert.equal(pinfuTsumo.tsumoDealerPayment(), 700);

    // 平和ロン（子 30符1飜 = 1,000）
    const pinfuRon = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '4p', '5p', '6p', '6s', '7s', '8s', '9p', '9p', '2s', '3s'],
      winningTile: '4s',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(pinfuRon.roundedFu(), 30);
    assert.equal(pinfuRon.ronPayment(), 1000);

    // 七対子＋赤ドラ1（子 25符3飜ロン = 3,200、雀頭・対子内赤ドラを正しく計上）
    const chiitoi = new WinningHand({
      closedTiles: ['1m', '1m', '0m', '5m', '2p', '2p', '8p', '8p', '4s', '4s', '1z', '1z', '6z'],
      winningTile: '6z',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(chiitoi.yakuList().hasCode('chiitoitsu'), true);
    assert.equal(chiitoi.yakuList().hasCode('redDora'), true);
    assert.equal(chiitoi.hanTotal(), 3);
    assert.equal(chiitoi.roundedFu(), 25);
    assert.equal(chiitoi.ronPayment(), 3200);

    // 七対子の4枚使いは不成立（和了形不成立エラー）
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['1m', '1m', '1m', '1m', '3p', '3p', '5p', '5p', '7s', '7s', '9s', '9s', '1z'],
          winningTile: '1z',
        }).calculateScore(),
      /和了形不成立/
    );
  });

  it('ドラ・赤ドラのみの手牌を「役なし」で拒否する', () => {
    assert.throws(
      () =>
        new WinningHand({
          closedTiles: ['1m', '2m', '3m', '0p', '6p', '7p', '7s', '8s', '9s', '9m', '9m', '1s', '2s'],
          winningTile: '3s', // 辺張待ちのため平和不成立、赤ドラ1・表ドラありでも役なし
          doraIndicators: ['8m'],
          condition: new WinCondition({ winType: 'ron', isDealer: false }),
        }).calculateScore(),
      /役なし/
    );
  });

  it('喰い下がり・上位包含・本場・供託・小三元・混老頭・清一色を正確に算出する', () => {
    // 副露あり清一色(5飜)＋一気通貫(鳴1飜)＋表ドラ1＋赤ドラ1 = 8飜倍満（混一色は非加算）
    // 親ロン 24,000 + 2本場(600) + 供託3本(3,000) = 総獲得27,600
    const chinitsuOpen = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '4m', '0m', '6m', '2m', '3m', '9m', '9m'],
      winningTile: '4m',
      melds: [new Meld({ type: 'chi', tiles: ['7m', '8m', '9m'] })],
      doraIndicators: ['8m'], // ドラ9m × 3枚 = 3飜 → 合計10飜倍満
      condition: new WinCondition({
        winType: 'ron',
        isDealer: true,
        honbaCount: 2,
        kyotakuCount: 3,
      }),
    }).calculateScore();
    assert.equal(chinitsuOpen.yakuList().hasCode('chinitsu'), true);
    assert.equal(chinitsuOpen.yakuList().hasCode('honitsu'), false);
    assert.equal(chinitsuOpen.yakuList().hasCode('ittsu'), true);
    assert.equal(chinitsuOpen.hanTotal(), 10);
    assert.equal(chinitsuOpen.tierLabel(), '倍満');
    assert.equal(chinitsuOpen.ronPayment(), 24000);
    assert.equal(chinitsuOpen.honbaBonusPerPayer(), 600);
    assert.equal(chinitsuOpen.kyotakuBonus(), 3000);
    assert.equal(chinitsuOpen.totalReceivedPoints(), 27600);

    // 混老頭＋対々和＋小三元＋白＋發（混全帯么九は非加算）
    const shousangenHonroutou = new WinningHand({
      closedTiles: ['1m', '1m', '1m', '9s', '9s', '9s', '7z'],
      winningTile: '7z',
      melds: [
        new Meld({ type: 'pon', tiles: ['5z', '5z', '5z'] }),
        new Meld({ type: 'pon', tiles: ['6z', '6z', '6z'] }),
      ],
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(shousangenHonroutou.yakuList().hasCode('honroutou'), true);
    assert.equal(shousangenHonroutou.yakuList().hasCode('chanta'), false);
    assert.equal(shousangenHonroutou.yakuList().hasCode('toitoi'), true);
    assert.equal(shousangenHonroutou.yakuList().hasCode('shousangen'), true);
    assert.equal(shousangenHonroutou.yakuList().hasCode('yakuhaiHaku'), true);
    assert.equal(shousangenHonroutou.yakuList().hasCode('yakuhaiHatsu'), true);
    assert.equal(shousangenHonroutou.hanTotal(), 8);
    assert.equal(shousangenHonroutou.tierLabel(), '倍満');
  });

  it('ロン完成の門前刻子を明刻扱いとし、暗刻数と符数に反映する', () => {
    // 門前 1m1m1m 2p2p2p 3s3s 4s4s4s 9m9m の 3s ロン → 3s刻子は明刻（ron_minko）、暗刻は3組なので三暗刻・対々和（四暗刻にならない）
    const shanponRon = new WinningHand({
      closedTiles: ['1m', '1m', '1m', '2p', '2p', '2p', '3s', '3s', '4s', '4s', '4s', '9m', '9m'],
      winningTile: '3s',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(shanponRon.yakuList().hasCode('suuankou'), false);
    assert.equal(shanponRon.yakuList().hasCode('sanankou'), true);
    assert.equal(shanponRon.yakuList().hasCode('toitoi'), true);
    // 副底20 + 門前ロン10 + 1m暗刻8 + 2p暗刻4 + 3sロン明刻2 + 4s暗刻4 = 48 → 50符
    assert.equal(shanponRon.fuBreakdown()?.rawTotalFu(), 48);
    assert.equal(shanponRon.roundedFu(), 50);

    // 同じ形でツモ和了すると四暗刻（固有役満）
    const shanponTsumo = new WinningHand({
      closedTiles: ['1m', '1m', '1m', '2p', '2p', '2p', '3s', '3s', '4s', '4s', '4s', '9m', '9m'],
      winningTile: '3s',
      condition: new WinCondition({ winType: 'tsumo', isDealer: false }),
    }).calculateScore();
    assert.equal(shanponTsumo.yakuList().hasCode('suuankou'), true);
    assert.equal(shanponTsumo.yakumanMultiplier(), 1);
    assert.equal(shanponTsumo.fuBreakdown(), null);
    assert.equal(shanponTsumo.tsumoNonDealerPayment(), 8000);
    assert.equal(shanponTsumo.tsumoDealerPayment(), 16000);
  });
});

describe('固有役満12種・複合役満・数え役満・高点法エッジケース (RULE-00100-023〜026)', () => {
  it('国士無双・九蓮宝燈（暗槓不可）・字一色（七対子形含む）・緑一色（發なし含む）・複合役満を判定する', () => {
    // 国士無双
    const kokushi = new WinningHand({
      closedTiles: ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4z', '5z', '6z', '7z'],
      winningTile: '1m',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(kokushi.yakuList().hasCode('kokushi'), true);
    assert.equal(kokushi.ronPayment(), 32000);

    // 九蓮宝燈（副露0組成立）
    const chuuren = new WinningHand({
      closedTiles: ['1m', '1m', '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '9m', '9m'],
      winningTile: '5m',
      condition: new WinCondition({ winType: 'ron', isDealer: true }),
    }).calculateScore();
    assert.equal(chuuren.yakuList().hasCode('chuurenpoutou'), true);
    assert.equal(chuuren.ronPayment(), 48000);

    // 暗槓を含む清一色は九蓮宝燈にならない（暗槓不可ルール）
    const ankanNotChuuren = new WinningHand({
      closedTiles: ['2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '9m', '9m'],
      winningTile: '5m',
      melds: [new Meld({ type: 'ankan', tiles: ['1m', '1m', '1m', '1m'] })],
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(ankanNotChuuren.yakuList().hasCode('chuurenpoutou'), false);
    assert.equal(ankanNotChuuren.yakuList().hasCode('chinitsu'), true);

    // 字一色（七対子形）
    const tsuuiisouChiitoi = new WinningHand({
      closedTiles: ['1z', '1z', '2z', '2z', '3z', '3z', '4z', '4z', '5z', '5z', '6z', '6z', '7z'],
      winningTile: '7z',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(tsuuiisouChiitoi.yakuList().hasCode('tsuuiisou'), true);
    assert.equal(tsuuiisouChiitoi.yakumanMultiplier(), 1);

    // 緑一色（發なしも成立）
    const ryuuiisouNoHatsu = new WinningHand({
      closedTiles: ['2s', '3s', '4s', '2s', '3s', '4s', '6s', '6s', '6s', '8s', '8s', '8s', '2s'],
      winningTile: '2s',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(ryuuiisouNoHatsu.yakuList().hasCode('ryuuiisou'), true);

    // 複合役満（大四喜＋字一色＋四槓子 = 3倍役満、子ロン 96,000点）
    const tripleYakuman = new WinningHand({
      closedTiles: ['5z'],
      winningTile: '5z',
      melds: [
        new Meld({ type: 'minkan', tiles: ['1z', '1z', '1z', '1z'] }),
        new Meld({ type: 'minkan', tiles: ['2z', '2z', '2z', '2z'] }),
        new Meld({ type: 'minkan', tiles: ['3z', '3z', '3z', '3z'] }),
        new Meld({ type: 'minkan', tiles: ['4z', '4z', '4z', '4z'] }),
      ],
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(tripleYakuman.yakuList().hasCode('daisuushii'), true);
    assert.equal(tripleYakuman.yakuList().hasCode('tsuuiisou'), true);
    assert.equal(tripleYakuman.yakuList().hasCode('suukantsu'), true);
    assert.equal(tripleYakuman.yakumanMultiplier(), 3);
    assert.equal(tripleYakuman.tierLabel(), '3倍役満');
    assert.equal(tripleYakuman.ronPayment(), 96000);
  });

  it('高点法: 一部解釈のみ役ありの和了を誤拒否せず有効解釈を選定する', () => {
    // 門前 12345m 567p 678s 99s の 3m ロン（立直なし）:
    // 123m辺張解釈は平和不成立（役なし）だが、345m両面解釈は平和成立（30符1飜 1,000点）
    const res = new WinningHand({
      closedTiles: ['1m', '2m', '4m', '5m', '5p', '6p', '7p', '6s', '7s', '8s', '9s', '9s', '3m'],
      winningTile: '3m',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(res.yakuList().hasCode('pinfu'), true);
    assert.equal(res.decomposition().waitType(), 'ryanmen');
    assert.equal(res.ronPayment(), 1000);
  });

  it('高点法: 二盃口解釈と七対子解釈の並立時に高得点の二盃口解釈を選定する', () => {
    const res = new WinningHand({
      closedTiles: ['2p', '2p', '3p', '3p', '4p', '4p', '5s', '5s', '6s', '6s', '7s', '7s', '8m'],
      winningTile: '8m',
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(res.yakuList().hasCode('ryanpeikou'), true);
    assert.equal(res.yakuList().hasCode('ipeikou'), false);
    assert.equal(res.yakuList().hasCode('chiitoitsu'), false);
    assert.equal(res.yakuList().hasCode('tanyao'), true);
    assert.equal(res.hanTotal(), 4);
    assert.equal(res.roundedFu(), 40); // 20 + 10(門前ロン) + 2(単騎) = 32 → 40符4飜満貫
    assert.equal(res.tierLabel(), '満貫');
    assert.equal(res.ronPayment(), 8000);
  });

  it('高点法: 固有役満(四暗刻)解釈と数え役満(13飜以上)解釈が同点並立時に固有役満を優先する', () => {
    // 門前 222333444555m 6m の 6m 単騎ロン（立直・一発・ドラ大量）
    // 刻子4組解釈 = 四暗刻（固有役満1倍・基本点8,000）
    // 順子3組＋刻子1組解釈 = 清一色6 + 断么九1 + 一盃口1 + 立直1 + 一発1 + ドラ7 = 17飜数え役満（基本点8,000）
    const start = performance.now();
    const res = new WinningHand({
      closedTiles: ['2m', '2m', '2m', '3m', '3m', '3m', '4m', '4m', '4m', '0m', '5m', '5m', '6m'],
      winningTile: '6m',
      doraIndicators: ['1m', '2m'], // ドラ2m×3 + ドラ3m×3 = 6飜 + 赤1 = 7飜
      condition: new WinCondition({
        winType: 'ron',
        isDealer: false,
        situationalFlags: ['riichi', 'ippatsu'],
      }),
    }).calculateScore();
    const elapsedMs = performance.now() - start;

    assert.equal(res.yakuList().hasCode('suuankou'), true);
    assert.equal(res.yakumanMultiplier(), 1);
    assert.equal(res.tierLabel(), '役満');
    assert.equal(res.ronPayment(), 32000);
    assert.ok(elapsedMs < 100, `算出時間が100msを超過した: ${elapsedMs}ms`);
  });

  it('数え役満（13飜以上）を基本点8,000・yakumanMultiplier=0として算出する', () => {
    // 門前 2233445566778m の 8m ロン: 高点法で 22m雀頭・345m×2・678m×2 の両面待ち解釈が選ばれ、
    // 清一色(6) + 二盃口(3) + 平和(1) + 断么九(1) + 立直(1) + 一発(1) + ドラ2(8m×2) = 15飜の数え役満
    const kazoe = new WinningHand({
      closedTiles: ['2m', '2m', '3m', '3m', '4m', '4m', '5m', '5m', '6m', '6m', '7m', '7m', '8m'],
      winningTile: '8m',
      doraIndicators: ['7m'],
      condition: new WinCondition({
        winType: 'ron',
        isDealer: false,
        situationalFlags: ['riichi', 'ippatsu'],
      }),
    }).calculateScore();
    assert.equal(kazoe.yakumanMultiplier(), 0);
    assert.equal(kazoe.yakuList().hasCode('pinfu'), true);
    assert.equal(kazoe.hanTotal(), 15);
    assert.equal(kazoe.tierLabel(), '数え役満');
    assert.equal(kazoe.ronPayment(), 32000);
  });

  it('FuBreakdown と AppliedYaku / AppliedYakuList の異常値整合性チェックを検証する', () => {
    assert.throws(
      () =>
        new FuBreakdown({
          baseFu: 10,
          winFu: 0,
          meldFu: 0,
          pairFu: 0,
          waitFu: 0,
          rawTotalFu: 10,
          roundedFu: 10,
          isFixedSpecial: false,
        })
    );
    assert.throws(
      () =>
        new AppliedYaku({
          code: 'dora',
          name: 'ドラ',
          han: 1,
          yakumanMultiplier: 1,
          isDora: true,
        })
    );
    const doraOnly = new AppliedYakuList([
      new AppliedYaku({ code: 'dora', name: 'ドラ', han: 2, isDora: true }),
    ]);
    assert.equal(doraOnly.hasValidYaku(), false);
    assert.equal(doraOnly.isKazoeYakuman(), false);
  });

  it('残余の通常役・状況役・固有役満（三色同順・純全帯・混全帯・三色同刻・三槓子・大三元・小四喜・清老頭・天和・地和等）を網羅検証する', () => {
    // 門前 三色同順(2) + 純全帯么九(3) + 一盃口(1) + ダブル立直(2) + 一発(1) + 河底撈魚(1) + 裏ドラ1 = 11飜三倍満
    // (混全帯么九・立直は上位包含で非加算)
    const sanshokuJunchan = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '1m', '2m', '3m', '1p', '2p', '3p', '1s', '2s', '9s', '9s'],
      winningTile: '3s',
      uraDoraIndicators: ['8s'], // 裏ドラ9s × 2枚 = 2飜 → 合計12飜三倍満
      condition: new WinCondition({
        winType: 'ron',
        isDealer: false,
        situationalFlags: ['doubleRiichi', 'ippatsu', 'houtei'],
      }),
    }).calculateScore();
    assert.equal(sanshokuJunchan.yakuList().hasCode('doubleRiichi'), true);
    assert.equal(sanshokuJunchan.yakuList().hasCode('riichi'), false);
    assert.equal(sanshokuJunchan.yakuList().hasCode('sanshokuDoujun'), true);
    assert.equal(sanshokuJunchan.yakuList().hasCode('junchan'), true);
    assert.equal(sanshokuJunchan.yakuList().hasCode('chanta'), false);
    assert.equal(sanshokuJunchan.yakuList().hasCode('ipeikou'), true);
    assert.equal(sanshokuJunchan.yakuList().hasCode('houtei'), true);
    assert.equal(sanshokuJunchan.yakuList().hasCode('uraDora'), true);
    assert.equal(sanshokuJunchan.hanTotal(), 12);
    assert.equal(sanshokuJunchan.tierLabel(), '三倍満');

    // 副露 混全帯么九(鳴1) + 混一色(鳴2) + 役牌：中(1) + 槍槓(1) = 5飜満貫
    const chantaHonitsu = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '7m', '8m', '9m', '1z', '1z', '7z', '7z'],
      winningTile: '7z',
      melds: [new Meld({ type: 'chi', tiles: ['1m', '2m', '3m'] })],
      condition: new WinCondition({ winType: 'ron', isDealer: false, situationalFlags: ['chankan'] }),
    }).calculateScore();
    assert.equal(chantaHonitsu.yakuList().hasCode('chanta'), true);
    assert.equal(chantaHonitsu.yakuList().hasCode('honitsu'), true);
    assert.equal(chantaHonitsu.yakuList().hasCode('yakuhaiChun'), true);
    assert.equal(chantaHonitsu.yakuList().hasCode('chankan'), true);
    assert.equal(chantaHonitsu.hanTotal(), 5);
    assert.equal(chantaHonitsu.tierLabel(), '満貫');

    // 三色同刻(2) + 三槓子(2) + 対々和(2) + 嶺上開花(1) + 白(1) = 8飜倍満
    const sankantsuDoukou = new WinningHand({
      closedTiles: ['5z', '5z', '5z', '9m'],
      winningTile: '9m',
      melds: [
        new Meld({ type: 'minkan', tiles: ['2m', '2m', '2m', '2m'] }),
        new Meld({ type: 'minkan', tiles: ['2p', '2p', '2p', '2p'] }),
        new Meld({ type: 'minkan', tiles: ['2s', '2s', '2s', '2s'] }),
      ],
      condition: new WinCondition({ winType: 'tsumo', isDealer: false, situationalFlags: ['rinshan'] }),
    }).calculateScore();
    assert.equal(sankantsuDoukou.yakuList().hasCode('sanshokuDoukou'), true);
    assert.equal(sankantsuDoukou.yakuList().hasCode('sankantsu'), true);
    assert.equal(sankantsuDoukou.yakuList().hasCode('toitoi'), true);
    assert.equal(sankantsuDoukou.yakuList().hasCode('rinshan'), true);
    assert.equal(sankantsuDoukou.yakuList().hasCode('yakuhaiHaku'), true);
    assert.equal(sankantsuDoukou.hanTotal(), 8);
    assert.equal(sankantsuDoukou.tierLabel(), '倍満');

    // 役牌：場風・自風（連風牌東刻子2飜複合）＋混一色(鳴2)＋赤ドラ1＋ドラ1 = 6飜跳満（親ツモ 6,000オール + 2本場各自200 + 供託1本1,000 = 総獲得19,600）
    const doubleWindHaneman = new WinningHand({
      closedTiles: ['2m', '3m', '4m', '0m', '6m', '7m', '9m', '9m', '1z', '1z'],
      winningTile: '1z',
      melds: [new Meld({ type: 'chi', tiles: ['1m', '2m', '3m'] })],
      doraIndicators: ['3m'], // ドラ4m × 1枚 = 1飜
      condition: new WinCondition({
        winType: 'tsumo',
        isDealer: true,
        roundWind: '1z',
        seatWind: '1z',
        honbaCount: 2,
        kyotakuCount: 1,
      }),
    }).calculateScore();
    assert.equal(doubleWindHaneman.yakuList().hasCode('yakuhaiRoundWind'), true);
    assert.equal(doubleWindHaneman.yakuList().hasCode('yakuhaiSeatWind'), true);
    assert.equal(doubleWindHaneman.yakuList().hasCode('honitsu'), true);
    assert.equal(doubleWindHaneman.hanTotal(), 6);
    assert.equal(doubleWindHaneman.tierLabel(), '跳満');
    assert.equal(doubleWindHaneman.basePoints(), 3000);
    assert.equal(doubleWindHaneman.tsumoNonDealerPayment(), 6000);
    assert.equal(doubleWindHaneman.honbaBonusPerPayer(), 200);
    assert.equal(doubleWindHaneman.kyotakuBonus(), 1000);
    assert.equal(doubleWindHaneman.totalReceivedPoints(), 19600);

    // 子ツモ時の本場・供託加算（場風東＋自風南の別個成立2飜＋立直1＋ツモ1＋ドラ2 = 6飜跳満、子3,000/親6,000 + 3本場各自300 + 供託2本2,000 = 総獲得14,900）
    const childTsumoHaneman = new WinningHand({
      closedTiles: ['1z', '1z', '1z', '2z', '2z', '2z', '2m', '3m', '4m', '6p', '7p', '9s', '9s'],
      winningTile: '8p',
      doraIndicators: ['8s'], // ドラ9s × 2枚
      condition: new WinCondition({
        winType: 'tsumo',
        isDealer: false,
        roundWind: '1z',
        seatWind: '2z',
        honbaCount: 3,
        kyotakuCount: 2,
        situationalFlags: ['riichi'],
      }),
    }).calculateScore();
    assert.equal(childTsumoHaneman.yakuList().hasCode('yakuhaiRoundWind'), true);
    assert.equal(childTsumoHaneman.yakuList().hasCode('yakuhaiSeatWind'), true);
    assert.equal(childTsumoHaneman.hanTotal(), 6);
    assert.equal(childTsumoHaneman.tierLabel(), '跳満');
    assert.equal(childTsumoHaneman.tsumoNonDealerPayment(), 3000);
    assert.equal(childTsumoHaneman.tsumoDealerPayment(), 6000);
    assert.equal(childTsumoHaneman.honbaBonusPerPayer(), 300);
    assert.equal(childTsumoHaneman.kyotakuBonus(), 2000);
    assert.equal(childTsumoHaneman.totalReceivedPoints(), 14900);

    // 海底摸月
    const haitei = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s'],
      winningTile: '2s',
      melds: [new Meld({ type: 'chi', tiles: ['4m', '5m', '6m'] })],
      condition: new WinCondition({ winType: 'tsumo', isDealer: false, situationalFlags: ['haitei'] }),
    }).calculateScore();
    assert.equal(haitei.yakuList().hasCode('haitei'), true);

    // 大三元・小四喜・清老頭・天和・地和
    const daisangen = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '9p'],
      winningTile: '9p',
      melds: [
        new Meld({ type: 'pon', tiles: ['5z', '5z', '5z'] }),
        new Meld({ type: 'pon', tiles: ['6z', '6z', '6z'] }),
        new Meld({ type: 'pon', tiles: ['7z', '7z', '7z'] }),
      ],
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(daisangen.yakuList().hasCode('daisangen'), true);

    const shousuushii = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '4z'],
      winningTile: '4z',
      melds: [
        new Meld({ type: 'pon', tiles: ['1z', '1z', '1z'] }),
        new Meld({ type: 'pon', tiles: ['2z', '2z', '2z'] }),
        new Meld({ type: 'pon', tiles: ['3z', '3z', '3z'] }),
      ],
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(shousuushii.yakuList().hasCode('shousuushii'), true);

    const chinroutou = new WinningHand({
      closedTiles: ['1m', '1m', '1m', '9s'],
      winningTile: '9s',
      melds: [
        new Meld({ type: 'pon', tiles: ['9m', '9m', '9m'] }),
        new Meld({ type: 'pon', tiles: ['1p', '1p', '1p'] }),
        new Meld({ type: 'pon', tiles: ['9p', '9p', '9p'] }),
      ],
      condition: new WinCondition({ winType: 'ron', isDealer: false }),
    }).calculateScore();
    assert.equal(chinroutou.yakuList().hasCode('chinroutou'), true);

    const tenhou = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '4s', '9p'],
      winningTile: '9p',
      condition: new WinCondition({ winType: 'tsumo', isDealer: true, situationalFlags: ['tenhou'] }),
    }).calculateScore();
    assert.equal(tenhou.yakuList().hasCode('tenhou'), true);
    assert.equal(tenhou.tsumoNonDealerPayment(), 16000);

    const chiihou = new WinningHand({
      closedTiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '4s', '9p'],
      winningTile: '9p',
      condition: new WinCondition({ winType: 'tsumo', isDealer: false, situationalFlags: ['chiihou'] }),
    }).calculateScore();
    assert.equal(chiihou.yakuList().hasCode('chiihou'), true);
    assert.equal(chiihou.tsumoDealerPayment(), 16000);
    assert.equal(chiihou.tsumoNonDealerPayment(), 8000);
  });
});
