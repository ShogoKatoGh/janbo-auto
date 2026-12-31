import type { Clock } from '../clock/Clock.js';
import { ApiError } from '../errors/ApiError.js';
import type { GuestPlayerRepository } from '../repositories/GuestPlayerRepository.js';
import type { UserRecord } from '../repositories/UserRepository.js';
import { DisplayName } from '../values/DisplayName.js';
import type { GuestPlayerItem } from '../values/GuestPlayerRecord.js';

/**
 * DELETE /api/v1/guests/:guestPlayerId の応答データ構造。
 */
export interface GuestDeletionOutcome {
  readonly deleted: true;
  readonly guestPlayerId: string;
}

/**
 * ゲストプレイヤー台帳 CRUD（一覧・登録・楽観ロック改名・参照整合性検査付き削除）を担うプログラムクラス。
 */
export class GuestPlayerService {
  private readonly guestPlayerRepository: GuestPlayerRepository;
  private readonly clock: Clock;

  /**
   * ゲスト台帳リポジトリと時計を保持するサービスを生成する。
   *
   * @param dependencies 依存リポジトリおよび時計
   */
  constructor(dependencies: {
    readonly guestPlayerRepository: GuestPlayerRepository;
    readonly clock: Clock;
  }) {
    this.guestPlayerRepository = dependencies.guestPlayerRepository;
    this.clock = dependencies.clock;
  }

  /**
   * ログイン本人が所有するゲスト台帳一覧を返す。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @returns ゲスト台帳一覧
   */
  async listGuests(
    authenticatedUser: UserRecord,
  ): Promise<{ readonly guests: readonly GuestPlayerItem[] }> {
    const guests = await this.guestPlayerRepository.listByOwner(authenticatedUser.userId);
    return { guests };
  }

  /**
   * ログイン本人のゲスト台帳へ新規ゲストを1件登録する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param rawGuestPlayerId 任意のゲスト識別子（未指定時は UUID 採番）
   * @param rawPlayerName プレイヤー名（1〜16文字）
   * @returns 作成されたゲスト
   */
  async createGuest(
    authenticatedUser: UserRecord,
    rawGuestPlayerId: string | null,
    rawPlayerName: string,
  ): Promise<{ readonly guest: GuestPlayerItem }> {
    const validatedName = new DisplayName(rawPlayerName);
    const guestPlayerId = rawGuestPlayerId ?? crypto.randomUUID();
    const guest = await this.guestPlayerRepository.create(
      authenticatedUser.userId,
      guestPlayerId,
      validatedName,
      this.clock.now(),
    );
    return { guest };
  }

  /**
   * M_GUEST_PLAYER.LOCK_VERSION 楽観ロックでゲスト名を更新する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param guestPlayerId 更新対象ゲスト ID
   * @param rawPlayerName 更新後のプレイヤー名（1〜16文字）
   * @param baseVersion クライアント保持の楽観ロックバージョン
   * @returns 更新後ゲスト
   */
  async updateGuest(
    authenticatedUser: UserRecord,
    guestPlayerId: string,
    rawPlayerName: string,
    baseVersion: number,
  ): Promise<{ readonly guest: GuestPlayerItem }> {
    const validatedName = new DisplayName(rawPlayerName);
    const updated = await this.guestPlayerRepository.updateNameWithLock(
      authenticatedUser.userId,
      guestPlayerId,
      validatedName,
      baseVersion,
      this.clock.now(),
    );
    const latest = await this.guestPlayerRepository.findById(
      authenticatedUser.userId,
      guestPlayerId,
    );
    if (latest === null) {
      throw new ApiError(404, 'GUEST_NOT_FOUND', '指定されたゲストが見つかりません。');
    }
    if (!updated) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'ゲスト情報が他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: latest.lockVersion,
          guest: latest,
        },
      );
    }
    return { guest: latest };
  }

  /**
   * 任意 baseVersion 突合と対局・引き継ぎ申請参照検査を経てゲストを物理削除する。
   *
   * @param authenticatedUser Bearer 認証済みユーザー
   * @param guestPlayerId 削除対象ゲスト ID
   * @param baseVersion 任意の楽観ロックバージョン
   * @returns 削除確定結果
   */
  async deleteGuest(
    authenticatedUser: UserRecord,
    guestPlayerId: string,
    baseVersion: number | null,
  ): Promise<GuestDeletionOutcome> {
    const existing = await this.guestPlayerRepository.findById(
      authenticatedUser.userId,
      guestPlayerId,
    );
    if (existing === null) {
      throw new ApiError(404, 'GUEST_NOT_FOUND', '指定されたゲストが見つかりません。');
    }
    if (baseVersion !== null && existing.lockVersion !== baseVersion) {
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'ゲスト情報が他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: existing.lockVersion,
          guest: existing,
        },
      );
    }

    const referenceStatus = await this.guestPlayerRepository.findReferenceStatus(
      authenticatedUser.userId,
      guestPlayerId,
    );
    if (referenceStatus.referencedByParticipant || referenceStatus.referencedByClaimRequest) {
      throw new ApiError(
        409,
        'GUEST_IN_USE',
        '対局または引き継ぎ申請から参照されているゲストは削除できません。',
        referenceStatus,
      );
    }

    const deleted = await this.guestPlayerRepository.deleteWithLock(
      authenticatedUser.userId,
      guestPlayerId,
      existing.lockVersion,
    );
    if (!deleted) {
      const latest = await this.guestPlayerRepository.findById(
        authenticatedUser.userId,
        guestPlayerId,
      );
      if (latest === null) {
        throw new ApiError(404, 'GUEST_NOT_FOUND', '指定されたゲストが見つかりません。');
      }
      throw new ApiError(
        409,
        'VERSION_CONFLICT',
        'ゲスト情報が他の端末で更新されています。最新状態を確認してください。',
        {
          currentVersion: latest.lockVersion,
          guest: latest,
        },
      );
    }

    return {
      deleted: true,
      guestPlayerId,
    };
  }
}
