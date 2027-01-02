declare module '*src/domain/GameFormat.js' {
  export type GameFormatCode = 'FOUR_PLAYER' | 'THREE_PLAYER';

  export class GameFormat {
    static readonly FOUR_PLAYER: GameFormat;
    static readonly THREE_PLAYER: GameFormat;
    static [Symbol.iterator](): Iterator<GameFormat>;
    static of(value: GameFormat | string): GameFormat;
    static resolveCompatibleFrom(record: object): GameFormat;
    code(): GameFormatCode;
    isFourPlayer(): boolean;
    isThreePlayer(): boolean;
    tableSize(): number;
    minParticipants(): number;
    maxParticipants(): number;
    maxSeatOrder(): number;
    maxRank(): number;
    ranksIterable(): Iterator<number>;
    expectedEffectiveRankSum(): number;
    expectedEffectiveRankHalves(): number;
    maxAverageRankHundredths(): number;
    averageRankMidpointHundredths(): number;
    defaultFeeSplitMode(participantCount: number): 'equal' | 'games';
    validateParticipantCount(count: number): void;
    validateTableEntryCount(count: number): void;
    validateSeatOrder(seatOrder: number): void;
    validateRank(rank: number): void;
    validateRankRange(startRank: number, endRank: number): void;
    validateUmaIndex(rankIndex: number): void;
    validateUmaRange(startIndex: number, endIndex: number): void;
    isValidYakitoriActiveCount(yakitoriCount: number): boolean;
    label(): string;
    ruleTabLabel(): string;
    careerCardTitle(): string;
    badgeLabel(): string | null;
    equals(other: unknown): boolean;
    toString(): GameFormatCode;
  }
}

declare module '*src/domain/PointValue.js' {
  export class PointValue {
    constructor(value: number | string, options?: { readonly unit?: 'point' | 'tenths' | 'input' });
    value(): number;
    tenths(): number;
    isZero(): boolean;
    isPositive(): boolean;
    isNegative(): boolean;
    format(options?: { readonly signed?: boolean }): string;
    displayTone(kind?: 'signed' | 'unsigned'): 'positive' | 'zero' | 'negative';
  }
}

declare module '*src/domain/PointAmount.js' {
  export class PointAmount {
    constructor(
      amount: number,
      options?: {
        readonly nonNegative?: boolean;
        readonly positive?: boolean;
        readonly label?: string;
      },
    );
    value(): number;
    isZero(): boolean;
    isPositive(): boolean;
    isNegative(): boolean;
    format(options?: { readonly signed?: boolean; readonly withUnit?: boolean }): string;
    displayTone(kind?: 'signed' | 'unsigned'): 'positive' | 'zero' | 'negative';
  }
}

declare module '*src/domain/AverageRank.js' {
  import type { GameFormat, GameFormatCode } from '*src/domain/GameFormat.js';

  export class AverageRank {
    constructor(
      value: number,
      options?: {
        readonly unit?: 'rank' | 'hundredths';
        readonly gameFormat?: GameFormat | GameFormatCode;
      },
    );
    gameFormat(): GameFormat;
    value(): number;
    hundredths(): number;
    format(): string;
    displayTone(kind?: 'unsigned'): 'positive' | 'negative';
  }
}

declare module '*src/domain/ScoringRule.js' {
  import type { GameFormat, GameFormatCode } from '*src/domain/GameFormat.js';

  export interface DomainScoringRuleParams {
    readonly id: string;
    readonly name: string;
    readonly gameFormat?: GameFormat | GameFormatCode;
    readonly isPreset?: boolean;
    readonly startPoints: number;
    readonly returnPoints: number;
    readonly uma: readonly (number | null)[];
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
    gameFormat(): GameFormat;
    gameFormatCode(): GameFormatCode;
    tobiEnabled(): boolean;
  }
}

declare module '*src/domain/TransferItem.js' {
  import type { PointAmount } from '*src/domain/PointAmount.js';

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
    pointAmount(): PointAmount;
    isSettled(): boolean;
    pairKey(): string;
    matches(other: TransferItem): boolean;
  }
}

declare module '*src/domain/SettlementResult.js' {
  import type { AverageRank } from '*src/domain/AverageRank.js';
  import type { PointAmount } from '*src/domain/PointAmount.js';
  import type { PointValue } from '*src/domain/PointValue.js';
  import type { TransferItem } from '*src/domain/TransferItem.js';

  export interface DomainMemberStat {
    readonly playerId: string;
    readonly orderIndex: number;
    readonly gamesPlayed: number;
    readonly averageRank: AverageRank | null;
    readonly averageRankText: string;
    readonly totalPoints: PointValue;
    readonly chips: number;
    readonly pointAmount: number;
    readonly chipAmount: number;
    readonly gameBalance: number;
    readonly feePaid: number;
    readonly feeShare: number;
    readonly settlementNet: number;
    readonly gameBalanceAmount: PointAmount;
    readonly feePaidAmount: PointAmount;
    readonly feeShareAmount: PointAmount;
    readonly settlementNetAmount: PointAmount;
  }

  export interface DomainHalfGameEntryResult {
    readonly playerId: string;
    readonly seatOrder: number;
    readonly rank: number;
    readonly totalPoint: PointValue;
    readonly isBusted: boolean;
    readonly yakitori: boolean;
  }

  export interface DomainHalfGameCalculation extends Iterable<DomainHalfGameEntryResult> {
    readonly gameId: string;
    readonly gameNumber: number;
    entryResultFor(playerId: string): DomainHalfGameEntryResult | null;
    [Symbol.iterator](): Iterator<DomainHalfGameEntryResult>;
  }

  export class SettlementResult implements Iterable<TransferItem> {
    [Symbol.iterator](): Iterator<TransferItem>;
    totalFee(): number;
    totalFeeAmount(): PointAmount;
    feeShareSum(): number;
    chipSum(): number;
    isTransferSuppressed(): boolean;
    warningMessage(): string | null;
    transferCount(): number;
    findTransfer(fromPlayerId: string, toPlayerId: string): TransferItem | null;
    hasMatchingTransfer(savedTransfer: TransferItem): boolean;
    memberStat(playerId: string): DomainMemberStat;
    gameCalculation(gameId: string): DomainHalfGameCalculation;
  }
}

declare module '*src/domain/GameSession.js' {
  import type { GameFormat, GameFormatCode } from '*src/domain/GameFormat.js';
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
    readonly gameFormat?: GameFormat | GameFormatCode;
    readonly entries: readonly DomainHalfGameEntryInput[];
  }

  export interface DomainGameSessionParams {
    readonly id: string;
    readonly date: string;
    readonly gameFormat?: GameFormat | GameFormatCode;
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
    gameFormat(): GameFormat;
    settle(rule?: ScoringRule | null): SettlementResult;
  }
}

declare module '*src/domain/FreeRule.js' {
  import type { GameFormat } from '*src/domain/GameFormat.js';
  import type { PointAmount } from '*src/domain/PointAmount.js';

  export interface DomainFreeRuleParams {
    readonly id: string;
    readonly name: string;
    readonly tablePlayerCount: 3 | 4;
    readonly isPreset?: boolean;
    readonly rate: number | PointAmount;
    readonly chipPrice: number | PointAmount;
    readonly gameFee: number | PointAmount;
    readonly topPrizeFee: number | PointAmount;
  }

  export class FreeRule {
    constructor(params: DomainFreeRuleParams);
    id(): string;
    name(): string;
    tablePlayerCount(): 3 | 4;
    gameFormat(): GameFormat;
    isPreset(): boolean;
    rate(): number;
    chipPrice(): number;
    gameFee(): number;
    topPrizeFee(): number;
  }
}

declare module '*src/domain/FreeGame.js' {
  import type { PointValue } from '*src/domain/PointValue.js';

  export interface DomainFreeGameParams {
    readonly id: string;
    readonly gameNumber: number;
    readonly tablePlayerCount: 3 | 4;
    readonly finishRank: number;
    readonly point: number | PointValue;
  }

  export class FreeGame {
    constructor(params: DomainFreeGameParams);
    id(): string;
    gameNumber(): number;
    tablePlayerCount(): 3 | 4;
    finishRank(): number;
    point(): PointValue;
  }
}

declare module '*src/domain/FreeSettlementResult.js' {
  import type { AverageRank } from '*src/domain/AverageRank.js';
  import type { PointAmount } from '*src/domain/PointAmount.js';
  import type { PointValue } from '*src/domain/PointValue.js';

  export class FreeSettlementResult {
    gameCount(): number;
    averageRank(): AverageRank | null;
    totalPoints(): PointValue;
    scoreAmount(): PointAmount;
    chipAmount(): PointAmount;
    autoTotalFee(): PointAmount;
    appliedTotalFee(): PointAmount;
    netBalance(): PointAmount;
  }
}

declare module '*src/domain/FreeSession.js' {
  import type { FreeGame, DomainFreeGameParams } from '*src/domain/FreeGame.js';
  import type { FreeSettlementResult } from '*src/domain/FreeSettlementResult.js';

  export interface DomainFreeSessionParams {
    readonly id: string;
    readonly date: string;
    readonly freeRuleId: string;
    readonly appliedRuleName: string;
    readonly tablePlayerCount: 3 | 4;
    readonly rate: number;
    readonly chipPrice: number;
    readonly gameFee: number;
    readonly topPrizeFee: number;
    readonly chipDelta?: number;
    readonly manualTotalFee?: number | null;
    readonly memo?: string;
    readonly games?: readonly (FreeGame | DomainFreeGameParams)[];
  }

  export class FreeSession {
    constructor(params: DomainFreeSessionParams);
    id(): string;
    date(): string;
    tablePlayerCount(): 3 | 4;
    settle(): FreeSettlementResult;
  }
}
