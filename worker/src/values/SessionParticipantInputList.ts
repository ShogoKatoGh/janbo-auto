import type { GameFormat } from '../../../src/domain/GameFormat.js';
import { ApiError } from '../errors/ApiError.js';
import { JsonRequestBody } from '../http/JsonRequestBody.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import type { GameSessionSnapshot, SessionParticipantItem } from './GameSessionSnapshot.js';
import type { GuestPlayerItem } from './GuestPlayerRecord.js';
import { ParticipantSlotNo } from './ParticipantSlotNo.js';

/**
 * リクエスト内の参加者1件の解析済み入力構造。
 */
export interface ParsedParticipantInput {
  readonly participantType: 'USER' | 'GUEST' | 'WITHDRAWN';
  readonly userId: string | null;
  readonly ownerUserId: string | null;
  readonly guestPlayerId: string | null;
  readonly slotNo: number | null;
}

/**
 * 新規登録または追加対象として解決済みの参加者情報。
 */
export interface ResolvedParticipantAllocation {
  readonly slotNo: number;
  readonly participantType: 'USER' | 'GUEST';
  readonly userId: string | null;
  readonly ownerUserId: string | null;
  readonly guestPlayerId: string | null;
  readonly displayName: string;
}

/**
 * 新規対局作成時の参加者解決結果。
 */
export interface CreateParticipantResolution {
  readonly participants: readonly ResolvedParticipantAllocation[];
  readonly shareScopeType: 'PRIVATE' | 'SHARED';
}

/**
 * UPDATE_SETTINGS 時の参加者差分解決結果。
 */
export interface UpdateParticipantResolution {
  readonly nextParticipants: readonly SessionParticipantItem[];
  readonly removedSlotNos: readonly number[];
  readonly addedParticipants: readonly ResolvedParticipantAllocation[];
  readonly shareScopeType: 'PRIVATE' | 'SHARED';
}

/**
 * 対局作成・設定変更時の参加者配列（4人セット: 4〜6人 / 3人セット: 3〜5人）を検証・解決する一覧クラス。
 */
export class SessionParticipantInputList implements Iterable<ParsedParticipantInput> {
  private readonly items: readonly ParsedParticipantInput[];

  /**
   * JsonRequestBody の participants 配列を対局形式の人数範囲に基づき検証して一覧クラスを生成する。
   *
   * @param body 入力 JsonRequestBody
   * @param allowWithdrawn 既存 WITHDRAWN 枠の維持指定を許可するか（UPDATE_SETTINGS 時のみ true）
   * @param gameFormat 対象対局の対局形式区分
   */
  constructor(body: JsonRequestBody, allowWithdrawn: boolean, gameFormat: GameFormat) {
    const items = body.requireMappedArray('participants', (rawItem) => {
      const itemBody = new JsonRequestBody(rawItem);
      const participantType = itemBody.requireString('participantType');
      if (participantType === 'USER') {
        if (itemBody.hasNonNull('guestPlayerId') || itemBody.hasNonNull('ownerUserId')) {
          throw new ApiError(
            400,
            'INVALID_PARTICIPANTS',
            'USER 参加者にゲスト ID または所有ユーザー ID は指定できません。',
          );
        }
        return {
          participantType: 'USER' as const,
          userId: itemBody.requireString('userId'),
          ownerUserId: null,
          guestPlayerId: null,
          slotNo: null,
        };
      }
      if (participantType === 'GUEST') {
        if (itemBody.hasNonNull('userId')) {
          throw new ApiError(
            400,
            'INVALID_PARTICIPANTS',
            'GUEST 参加者にユーザー ID は指定できません。',
          );
        }
        return {
          participantType: 'GUEST' as const,
          userId: null,
          ownerUserId: itemBody.optionalString('ownerUserId'),
          guestPlayerId: itemBody.requireString('guestPlayerId'),
          slotNo: null,
        };
      }
      if (participantType === 'WITHDRAWN' && allowWithdrawn) {
        if (
          itemBody.hasNonNull('userId') ||
          itemBody.hasNonNull('guestPlayerId') ||
          itemBody.hasNonNull('ownerUserId')
        ) {
          throw new ApiError(
            400,
            'INVALID_PARTICIPANTS',
            'WITHDRAWN 参加者にユーザー ID またはゲスト ID は指定できません。',
          );
        }
        const slotNo = itemBody.requireInteger('slotNo', ParticipantSlotNo.MIN_SLOT_NO);
        if (slotNo > ParticipantSlotNo.MAX_SLOT_NO) {
          throw new ApiError(
            400,
            'INVALID_PARTICIPANTS',
            `参加枠番号は ${ParticipantSlotNo.MIN_SLOT_NO}〜${ParticipantSlotNo.MAX_SLOT_NO} で指定してください。`,
          );
        }
        return {
          participantType: 'WITHDRAWN' as const,
          userId: null,
          ownerUserId: null,
          guestPlayerId: null,
          slotNo,
        };
      }
      throw new ApiError(
        400,
        'INVALID_PARTICIPANTS',
        `未定義または許可されない参加者種別です: ${participantType}`,
      );
    });

    if (
      items.length < gameFormat.minParticipants() ||
      items.length > gameFormat.maxParticipants()
    ) {
      throw new ApiError(
        400,
        'INVALID_PARTICIPANTS',
        `${gameFormat.label()}の対局参加者は${gameFormat.minParticipants()}人以上${gameFormat.maxParticipants()}人以下で指定してください。`,
      );
    }

    this.items = items;
  }

  /**
   * 公開反復プロトコルを提供する。
   */
  [Symbol.iterator](): Iterator<ParsedParticipantInput> {
    return this.items[Symbol.iterator]();
  }

  /**
   * 参加者人数（4人セット: 4〜6 / 3人セット: 3〜5）を返す。
   *
   * @returns 参加者人数
   */
  count(): number {
    return this.items.length;
  }

  /**
   * 新規対局作成用に対局形式に応じた参加者を検証・解決し、枠番号1..Nと共有範囲区分（USER 2名以上で SHARED）を確定する。
   *
   * @param authenticatedUser 作成ユーザー
   * @param acceptedFriends 作成ユーザーの ACCEPTED フレンドユーザーマップ
   * @param ownedGuests 作成ユーザー所有のゲスト台帳マップ
   * @returns 解決済み参加者一覧および共有範囲区分
   */
  resolveForCreate(
    authenticatedUser: UserRecord,
    acceptedFriends: ReadonlyMap<string, UserRecord>,
    ownedGuests: ReadonlyMap<string, GuestPlayerItem>,
  ): CreateParticipantResolution {
    const seenUserIds = new Set<string>();
    const seenGuestIds = new Set<string>();
    const resolved: ResolvedParticipantAllocation[] = [];
    let userCount = 0;
    let hasCreator = false;
    let hasOtherUser = false;

    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i]!;
      const slotNo = i + 1;
      if (item.participantType === 'USER') {
        const targetUserId = item.userId!;
        if (seenUserIds.has(targetUserId)) {
          throw new ApiError(
            400,
            'DUPLICATE_PARTICIPANT',
            `同一対局にユーザーが重複しています: ${targetUserId}`,
          );
        }
        seenUserIds.add(targetUserId);

        let displayName: string;
        if (targetUserId === authenticatedUser.userId) {
          hasCreator = true;
          displayName = authenticatedUser.displayName;
        } else {
          const friend = acceptedFriends.get(targetUserId);
          if (friend === undefined) {
            throw new ApiError(
              403,
              'PARTICIPANT_NOT_FRIEND',
              'フレンド承認済みのユーザーのみ対局へ参加させることができます。',
            );
          }
          hasOtherUser = true;
          displayName = friend.displayName;
        }
        userCount += 1;
        resolved.push({
          slotNo,
          participantType: 'USER',
          userId: targetUserId,
          ownerUserId: null,
          guestPlayerId: null,
          displayName,
        });
        continue;
      }

      if (item.ownerUserId !== null && item.ownerUserId !== authenticatedUser.userId) {
        throw new ApiError(
          403,
          'FOREIGN_GUEST_FORBIDDEN',
          '他ユーザーが所有するゲストは新規対局へ参加させることができません。',
        );
      }
      const guestPlayerId = item.guestPlayerId!;
      if (seenGuestIds.has(guestPlayerId)) {
        throw new ApiError(
          400,
          'DUPLICATE_PARTICIPANT',
          `同一対局にゲストが重複しています: ${guestPlayerId}`,
        );
      }
      seenGuestIds.add(guestPlayerId);

      const guest = ownedGuests.get(guestPlayerId);
      if (guest === undefined) {
        throw new ApiError(
          400,
          'GUEST_NOT_FOUND',
          `指定されたゲストが台帳に存在しません: ${guestPlayerId}`,
        );
      }
      resolved.push({
        slotNo,
        participantType: 'GUEST',
        userId: null,
        ownerUserId: authenticatedUser.userId,
        guestPlayerId: guest.guestPlayerId,
        displayName: guest.playerName,
      });
    }

    if (hasOtherUser && !hasCreator) {
      throw new ApiError(
        400,
        'CREATOR_PARTICIPATION_REQUIRED',
        'フレンドを参加させる場合は作成者本人も参加メンバーに含めてください。',
      );
    }

    return {
      participants: resolved,
      shareScopeType: userCount >= 2 ? 'SHARED' : 'PRIVATE',
    };
  }

  /**
   * UPDATE_SETTINGS 用に既存スロット番号維持・実績保持メンバー除外禁止・新規参加者検証・SHARED 再判定を実行する。
   *
   * @param current 更新前の対局スナップショット
   * @param authenticatedUser 操作実行ユーザー
   * @param acceptedFriends 操作実行ユーザーの ACCEPTED フレンドユーザーマップ
   * @param ownedGuests 操作実行ユーザー所有のゲスト台帳マップ
   * @returns 更新後参加者一覧・削除枠・追加枠・共有範囲区分
   */
  resolveForUpdate(
    current: GameSessionSnapshot,
    authenticatedUser: UserRecord,
    acceptedFriends: ReadonlyMap<string, UserRecord>,
    ownedGuests: ReadonlyMap<string, GuestPlayerItem>,
  ): UpdateParticipantResolution {
    const seenUserIds = new Set<string>();
    const seenGuestKeys = new Set<string>();
    const seenWithdrawnSlots = new Set<number>();
    const retainedSlotNos = new Set<number>();
    const retainedParticipants: SessionParticipantItem[] = [];
    const pendingAdditions: Array<{
      readonly participantType: 'USER' | 'GUEST';
      readonly userId: string | null;
      readonly ownerUserId: string | null;
      readonly guestPlayerId: string | null;
      readonly displayName: string;
    }> = [];

    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i]!;
      if (item.participantType === 'USER') {
        const targetUserId = item.userId!;
        if (seenUserIds.has(targetUserId)) {
          throw new ApiError(
            400,
            'DUPLICATE_PARTICIPANT',
            `同一対局にユーザーが重複しています: ${targetUserId}`,
          );
        }
        seenUserIds.add(targetUserId);

        const existing = current.findParticipantByUserId(targetUserId);
        if (existing !== null) {
          retainedSlotNos.add(existing.slotNo);
          retainedParticipants.push(existing);
          continue;
        }

        let displayName: string;
        if (targetUserId === authenticatedUser.userId) {
          displayName = authenticatedUser.displayName;
        } else {
          const friend = acceptedFriends.get(targetUserId);
          if (friend === undefined) {
            throw new ApiError(
              403,
              'PARTICIPANT_NOT_FRIEND',
              'フレンド承認済みのユーザーのみ対局へ追加できます。',
            );
          }
          displayName = friend.displayName;
        }
        pendingAdditions.push({
          participantType: 'USER',
          userId: targetUserId,
          ownerUserId: null,
          guestPlayerId: null,
          displayName,
        });
        continue;
      }

      if (item.participantType === 'GUEST') {
        const resolvedOwnerUserId = item.ownerUserId ?? authenticatedUser.userId;
        const guestPlayerId = item.guestPlayerId!;
        const guestKey = `${resolvedOwnerUserId}:${guestPlayerId}`;
        if (seenGuestKeys.has(guestKey)) {
          throw new ApiError(
            400,
            'DUPLICATE_PARTICIPANT',
            `同一対局にゲストが重複しています: ${guestPlayerId}`,
          );
        }
        seenGuestKeys.add(guestKey);

        const existing = current.findParticipantByGuest(resolvedOwnerUserId, guestPlayerId);
        if (existing !== null) {
          retainedSlotNos.add(existing.slotNo);
          retainedParticipants.push(existing);
          continue;
        }

        if (resolvedOwnerUserId !== authenticatedUser.userId) {
          throw new ApiError(
            403,
            'FOREIGN_GUEST_FORBIDDEN',
            '他ユーザーが所有する新規ゲストは対局へ追加できません。',
          );
        }
        const guest = ownedGuests.get(guestPlayerId);
        if (guest === undefined) {
          throw new ApiError(
            400,
            'GUEST_NOT_FOUND',
            `指定されたゲストが台帳に存在しません: ${guestPlayerId}`,
          );
        }
        pendingAdditions.push({
          participantType: 'GUEST',
          userId: null,
          ownerUserId: authenticatedUser.userId,
          guestPlayerId: guest.guestPlayerId,
          displayName: guest.playerName,
        });
        continue;
      }

      const withdrawnSlotNo = item.slotNo!;
      if (seenWithdrawnSlots.has(withdrawnSlotNo)) {
        throw new ApiError(
          400,
          'DUPLICATE_PARTICIPANT',
          `同一対局に退会済み枠が重複しています: ${withdrawnSlotNo}`,
        );
      }
      seenWithdrawnSlots.add(withdrawnSlotNo);
      const existing = current.findParticipantBySlot(withdrawnSlotNo);
      if (existing === null || existing.participantType !== 'WITHDRAWN') {
        throw new ApiError(
          400,
          'INVALID_PARTICIPANTS',
          `指定された枠番号に退会済み参加者は存在しません: ${withdrawnSlotNo}`,
        );
      }
      retainedSlotNos.add(existing.slotNo);
      retainedParticipants.push(existing);
    }

    const removedSlotNos: number[] = [];
    for (let i = 0; i < current.participants.length; i += 1) {
      const existing = current.participants[i]!;
      if (!retainedSlotNos.has(existing.slotNo)) {
        if (current.hasParticipantActivity(existing.slotNo)) {
          throw new ApiError(
            400,
            'PARTICIPANT_HAS_ACTIVITY',
            '半荘参加または集計実績があるメンバーは除外できません。',
          );
        }
        removedSlotNos.push(existing.slotNo);
      }
    }

    const freeSlotNos: number[] = [];
    for (
      let slot = ParticipantSlotNo.MIN_SLOT_NO;
      slot <= ParticipantSlotNo.MAX_SLOT_NO;
      slot += 1
    ) {
      if (!retainedSlotNos.has(slot)) {
        freeSlotNos.push(slot);
      }
    }

    const addedParticipants: ResolvedParticipantAllocation[] = [];
    const nextParticipants: SessionParticipantItem[] = [...retainedParticipants];
    for (let i = 0; i < pendingAdditions.length; i += 1) {
      const addition = pendingAdditions[i]!;
      const allocatedSlotNo = freeSlotNos[i];
      if (allocatedSlotNo === undefined) {
        throw new ApiError(
          400,
          'INVALID_PARTICIPANTS',
          `対局参加枠の上限（${ParticipantSlotNo.MAX_SLOT_NO}枠）を超えています。`,
        );
      }
      addedParticipants.push({
        slotNo: allocatedSlotNo,
        participantType: addition.participantType,
        userId: addition.userId,
        ownerUserId: addition.ownerUserId,
        guestPlayerId: addition.guestPlayerId,
        displayName: addition.displayName,
      });
      nextParticipants.push({
        slotNo: allocatedSlotNo,
        participantType: addition.participantType,
        userId: addition.userId,
        ownerUserId: addition.ownerUserId,
        guestPlayerId: addition.guestPlayerId,
        displayName: addition.displayName,
        chipDeltaCount: 0,
        tableFeePaidAmount: 0,
        manualTableFeeAmount: 0,
      });
    }

    nextParticipants.sort((a, b) => a.slotNo - b.slotNo);
    let userCount = 0;
    let hasCreator = false;
    let hasNonCreatorUser = false;
    let hasNonCreatorGuest = false;
    let hasWithdrawn = false;
    for (let i = 0; i < nextParticipants.length; i += 1) {
      const p = nextParticipants[i]!;
      if (p.participantType === 'USER') {
        userCount += 1;
        if (p.userId === current.createdUserId) {
          hasCreator = true;
        } else {
          hasNonCreatorUser = true;
        }
      } else if (p.participantType === 'GUEST') {
        if (p.ownerUserId !== current.createdUserId) {
          hasNonCreatorGuest = true;
        }
      } else if (p.participantType === 'WITHDRAWN') {
        hasWithdrawn = true;
      }
    }

    const shareScopeType: 'PRIVATE' | 'SHARED' =
      userCount >= 2 || hasNonCreatorUser || hasNonCreatorGuest || hasWithdrawn
        ? 'SHARED'
        : 'PRIVATE';

    if ((current.shareScopeType === 'SHARED' || shareScopeType === 'SHARED') && userCount === 0) {
      throw new ApiError(
        400,
        'SHARED_SESSION_REQUIRES_USER',
        '共有対局ではログイン参加者を1名以上含める必要があります。',
      );
    }

    const currentHasCreatorUser = current.findParticipantByUserId(current.createdUserId) !== null;
    const creatorAlreadyWithdrawn =
      !currentHasCreatorUser &&
      current.participants.some((p) => p.participantType === 'WITHDRAWN');
    if (hasNonCreatorUser && !hasCreator && userCount === 1 && !creatorAlreadyWithdrawn) {
      throw new ApiError(
        400,
        'CREATOR_PARTICIPATION_REQUIRED',
        '作成者が不在のまま他ユーザー1名のみの構成には変更できません。',
      );
    }

    return {
      nextParticipants,
      removedSlotNos,
      addedParticipants,
      shareScopeType,
    };
  }
}
