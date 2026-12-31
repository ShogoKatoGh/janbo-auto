import { GameFormat, type GameFormatCode } from '../../../src/domain/GameFormat.js';
import {
  type DomainHalfGameInput,
  GameSession as DomainGameSession,
} from '../../../src/domain/GameSession.js';
import { ScoringRule as DomainScoringRule } from '../../../src/domain/ScoringRule.js';
import type { SettlementResult as DomainSettlementResult } from '../../../src/domain/SettlementResult.js';
import { TransferItem as DomainTransferItem } from '../../../src/domain/TransferItem.js';
import { ApiError } from '../errors/ApiError.js';
import type {
  AppliedRuleItem,
  SessionHalfGameItem,
  SessionParticipantItem,
  SettledTransferItem,
} from '../values/GameSessionSnapshot.js';

/**
 * ポイント移動完了レコードの複合主キー（移動元枠・移動先枠）。
 */
export interface SettledTransferKey {
  readonly fromSlotNo: number;
  readonly toSlotNo: number;
}

/**
 * 移動完了チェック切替の判定結果構造。
 */
export interface ToggleTransferDecision {
  readonly action: 'SET' | 'UNSET';
  readonly transferAmount: number;
}

/**
 * CloudSessionDomainModel 構築パラメータ。
 */
export interface CloudSessionDomainState {
  readonly gameSessionId: string;
  readonly gameDate: string;
  readonly gameFormatType: GameFormatCode;
  readonly memoText: string;
  readonly inputModeType: 'raw' | 'point';
  readonly scoringRuleId: string | null;
  readonly appliedRule: AppliedRuleItem | null;
  readonly pointRateAmount: number;
  readonly chipRateAmount: number;
  readonly tableFeeSplitType: 'equal' | 'games' | 'last' | 'top' | 'manual';
  readonly participants: readonly SessionParticipantItem[];
  readonly halfGames: readonly SessionHalfGameItem[];
  readonly settledTransfers: readonly SettledTransferItem[];
}

/**
 * クラウド対局1件の状態を共有ドメイン層（src/domain/）へ橋渡しし、半荘検証・精算計算・RULE-00100-015 の移動完了維持判定を担う結果クラス。
 */
export class CloudSessionDomainModel {
  private readonly state: CloudSessionDomainState;

  /**
   * クラウド対局状態を保持するドメイン連携モデルを生成する。
   *
   * @param state クラウド対局の現在または更新後状態
   */
  constructor(state: CloudSessionDomainState) {
    this.state = state;
  }

  /**
   * 素点入力時の凍結適用ルールから src/domain/ScoringRule を生成する。ポイント入力時は null を返す。
   *
   * @returns 共有ドメインの計算ルールまたは null
   */
  toDomainRule(): DomainScoringRule | null {
    if (this.state.inputModeType === 'point') {
      return null;
    }
    const rule = this.state.appliedRule;
    if (rule === null) {
      throw new ApiError(400, 'INVALID_RULES', '素点入力対局の適用計算ルールが設定されていません。');
    }
    try {
      const gameFormat = GameFormat.of(this.state.gameFormatType);
      return new DomainScoringRule({
        id: this.state.scoringRuleId ?? '__applied__',
        name: rule.ruleName,
        gameFormat,
        isPreset: false,
        startPoints: rule.startScoreAmount,
        returnPoints: rule.returnScoreAmount,
        uma: [
          rule.uma1stTenth / 10,
          rule.uma2ndTenth / 10,
          rule.uma3rdTenth / 10,
          rule.uma4thTenth === null ? null : rule.uma4thTenth / 10,
        ],
        roundingUnit: rule.roundingUnitAmount,
        roundingMethod: rule.roundingMethodType as 'none' | 'goshya' | 'round' | 'floor' | 'ceil',
        tieRule: rule.tieRuleType as 'split' | 'seat',
        tobiEnabled: rule.tobiEnabled,
        tobiBonus: rule.tobiBonusTenth / 10,
        hakoshita: rule.hakoshita,
        yakitoriEnabled: rule.yakitoriEnabled,
        yakitoriPenalty: rule.yakitoriPenaltyTenth / 10,
        yakitoriMode: rule.yakitoriModeType as 'top' | 'split',
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : '計算ルール設定が不正です。';
      throw new ApiError(400, 'DOMAIN_VALIDATION_ERROR', detail);
    }
  }

  /**
   * クラウド対局状態からスロット番号キーの src/domain/GameSession を生成する。
   *
   * @returns 共有ドメインの対局セッション
   */
  toDomainSession(): DomainGameSession {
    const sortedParticipants = [...this.state.participants].sort((a, b) => a.slotNo - b.slotNo);
    const playerIds: string[] = [];
    const chips: Record<string, number> = {};
    const feePayments: Record<string, number> = {};
    const manualFeeShares: Record<string, number> = {};
    const activeSlotSet = new Set<number>();

    for (let i = 0; i < sortedParticipants.length; i += 1) {
      const participant = sortedParticipants[i]!;
      const slotKey = String(participant.slotNo);
      activeSlotSet.add(participant.slotNo);
      playerIds.push(slotKey);
      chips[slotKey] = participant.chipDeltaCount;
      feePayments[slotKey] = participant.tableFeePaidAmount;
      manualFeeShares[slotKey] = participant.manualTableFeeAmount;
    }

    const sortedHalfGames = [...this.state.halfGames].sort((a, b) => a.halfGameNo - b.halfGameNo);
    const games: DomainHalfGameInput[] = [];
    for (let i = 0; i < sortedHalfGames.length; i += 1) {
      const hg = sortedHalfGames[i]!;
      games.push({
        id: hg.halfGameId,
        gameNumber: hg.halfGameNo,
        entries: hg.entries.map((entry) => ({
          playerId: String(entry.slotNo),
          seatOrder: entry.tiePriorityOrder,
          rawScore: entry.rawScoreAmount,
          directPoint: entry.directPointTenth === null ? null : entry.directPointTenth / 10,
          bustedBy: entry.tobiTargetSlotNo === null ? null : String(entry.tobiTargetSlotNo),
          yakitori: entry.yakitori,
        })),
      });
    }

    const validSettledTransfers: Array<{
      readonly fromPlayerId: string;
      readonly toPlayerId: string;
      readonly amount: number;
    }> = [];
    for (let i = 0; i < this.state.settledTransfers.length; i += 1) {
      const transfer = this.state.settledTransfers[i]!;
      if (activeSlotSet.has(transfer.fromSlotNo) && activeSlotSet.has(transfer.toSlotNo)) {
        validSettledTransfers.push({
          fromPlayerId: String(transfer.fromSlotNo),
          toPlayerId: String(transfer.toSlotNo),
          amount: transfer.transferAmount,
        });
      }
    }

    try {
      const gameFormat = GameFormat.of(this.state.gameFormatType);
      return new DomainGameSession({
        id: this.state.gameSessionId,
        date: this.state.gameDate,
        gameFormat,
        memo: this.state.memoText,
        inputMode: this.state.inputModeType,
        ruleId:
          this.state.inputModeType === 'raw' ? (this.state.scoringRuleId ?? '__applied__') : null,
        ruleAdjustment: null,
        playerIds,
        rate: this.state.pointRateAmount,
        chipPrice: this.state.chipRateAmount,
        chips,
        feePayments,
        feeSplitMode: this.state.tableFeeSplitType,
        manualFeeShares,
        games,
        settledTransfers: validSettledTransfers,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : '対局データの業務制約に違反しています。';
      throw new ApiError(400, 'DOMAIN_VALIDATION_ERROR', detail);
    }
  }

  /**
   * 共有ドメイン層（src/domain/GameSession.settle）で全半荘計算および最小移動明細を算出する。
   *
   * @returns 共有ドメインの集計結果
   */
  settle(): DomainSettlementResult {
    const domainRule = this.toDomainRule();
    const domainSession = this.toDomainSession();
    try {
      return domainSession.settle(domainRule);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '対局集計の検証に失敗しました。';
      throw new ApiError(400, 'DOMAIN_VALIDATION_ERROR', detail);
    }
  }

  /**
   * RULE-00100-015 に従い再算出した移動明細と既存完了レコードを突合し、削除すべき完了ペア一覧を返す。
   * 同一 (fromSlotNo, toSlotNo) かつ同一金額の完了レコードのみ維持し、不一致抑止中・金額変化・ペア消滅・除外メンバー参照のレコードを削除対象とする。
   *
   * @returns 削除対象の移動完了キー一覧
   */
  findObsoleteSettledTransfers(): readonly SettledTransferKey[] {
    const settlement = this.settle();
    const obsolete: SettledTransferKey[] = [];
    for (let i = 0; i < this.state.settledTransfers.length; i += 1) {
      const saved = this.state.settledTransfers[i]!;
      const savedItem = new DomainTransferItem({
        fromPlayerId: String(saved.fromSlotNo),
        toPlayerId: String(saved.toSlotNo),
        amount: saved.transferAmount,
        settled: true,
      });
      if (!settlement.hasMatchingTransfer(savedItem)) {
        obsolete.push({
          fromSlotNo: saved.fromSlotNo,
          toSlotNo: saved.toSlotNo,
        });
      }
    }
    return obsolete;
  }

  /**
   * 指定された移動ペア（fromSlotNo -> toSlotNo）の完了チェック切替可否と切替先操作・移動ポイントを判定する。
   *
   * @param fromSlotNo 移動元参加枠番号
   * @param toSlotNo 移動先参加枠番号
   * @returns 完了設定または解除の判定結果
   */
  resolveToggleTransfer(fromSlotNo: number, toSlotNo: number): ToggleTransferDecision {
    const settlement = this.settle();
    if (settlement.isTransferSuppressed()) {
      throw new ApiError(
        400,
        'TRANSFER_SUPPRESSED',
        settlement.warningMessage() ?? '不一致が未解消のため完了チェックを更新できません。',
      );
    }
    const matched = settlement.findTransfer(String(fromSlotNo), String(toSlotNo));
    if (matched === null) {
      throw new ApiError(
        400,
        'TRANSFER_NOT_FOUND',
        `対象の移動明細が現在の集計結果に存在しません: ${fromSlotNo} -> ${toSlotNo}`,
      );
    }
    const amount = matched.amount();
    const alreadySettled = this.state.settledTransfers.some(
      (saved) =>
        saved.fromSlotNo === fromSlotNo &&
        saved.toSlotNo === toSlotNo &&
        saved.transferAmount === amount,
    );
    return {
      action: alreadySettled ? 'UNSET' : 'SET',
      transferAmount: amount,
    };
  }
}
