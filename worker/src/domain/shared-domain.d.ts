declare module '*src/domain/ScoringRule.js' {
  export interface DomainScoringRuleParams {
    readonly id: string;
    readonly name: string;
    readonly isPreset?: boolean;
    readonly startPoints: number;
    readonly returnPoints: number;
    readonly uma: readonly number[];
    readonly roundingUnit: number;
    readonly roundingMethod: 'none' | 'goshya' | 'round' | 'floor' | 'ceil';
    readonly tieRule: 'split' | 'seat';
    readonly tobiEnabled: boolean;
    readonly tobiBonus: number;
    readonly hakoshita: boolean;
    readonly yakitoriEnabled: boolean;
    readonly yakitoriPenalty: number;
    readonly yakitoriMode: 'top' | 'split';
  }

  export class ScoringRule {
    constructor(params: DomainScoringRuleParams);
    id(): string;
    name(): string;
    tobiEnabled(): boolean;
  }
}

declare module '*src/domain/TransferItem.js' {
  export interface DomainTransferItemParams {
    readonly fromPlayerId: string;
    readonly toPlayerId: string;
    readonly amount: number;
    readonly settled?: boolean;
  }

  export class TransferItem {
    constructor(params: DomainTransferItemParams);
    fromPlayerId(): string;
    toPlayerId(): string;
    amount(): number;
    isSettled(): boolean;
    pairKey(): string;
    matches(other: TransferItem): boolean;
  }
}

declare module '*src/domain/SettlementResult.js' {
  import type { TransferItem } from '*src/domain/TransferItem.js';

  export class SettlementResult implements Iterable<TransferItem> {
    [Symbol.iterator](): Iterator<TransferItem>;
    isTransferSuppressed(): boolean;
    warningMessage(): string | null;
    transferCount(): number;
    findTransfer(fromPlayerId: string, toPlayerId: string): TransferItem | null;
    hasMatchingTransfer(savedTransfer: TransferItem): boolean;
  }
}

declare module '*src/domain/GameSession.js' {
  import type { ScoringRule } from '*src/domain/ScoringRule.js';
  import type { SettlementResult } from '*src/domain/SettlementResult.js';
  import type { TransferItem } from '*src/domain/TransferItem.js';

  export interface DomainHalfGameEntryInput {
    readonly playerId: string;
    readonly seatOrder: number;
    readonly rawScore?: number | null;
    readonly directPoint?: number | null;
    readonly bustedBy?: string | null;
    readonly yakitori?: boolean;
  }

  export interface DomainHalfGameInput {
    readonly id: string;
    readonly gameNumber: number;
    readonly entries: readonly DomainHalfGameEntryInput[];
  }

  export interface DomainGameSessionParams {
    readonly id: string;
    readonly date: string;
    readonly memo?: string;
    readonly inputMode: 'raw' | 'point';
    readonly ruleId?: string | null;
    readonly ruleAdjustment?: null;
    readonly playerIds: readonly string[];
    readonly rate: number;
    readonly chipPrice: number;
    readonly chips?: Record<string, number>;
    readonly feePayments?: Record<string, number>;
    readonly feeSplitMode?: 'equal' | 'games' | 'last' | 'top' | 'manual';
    readonly manualFeeShares?: Record<string, number>;
    readonly games?: readonly DomainHalfGameInput[];
    readonly settledTransfers?: readonly (
      | TransferItem
      | {
          readonly fromPlayerId: string;
          readonly toPlayerId: string;
          readonly amount: number;
        }
    )[];
  }

  export class GameSession {
    constructor(params: DomainGameSessionParams);
    settle(rule?: ScoringRule | null): SettlementResult;
  }
}
