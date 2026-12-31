const FALLBACK_CLIENT_IP = 'direct';

/**
 * HTTP リクエストヘッダ（CF-Connecting-IP / X-Forwarded-For）からレート制限用のクライアント IP 識別子を解決して保持する不変小粒クラス。
 */
export class ClientIp {
  private readonly value: string;

  /**
   * 受信 HTTP リクエストからクライアント IP 識別子を解決して生成する。
   *
   * @param request 受信 HTTP リクエスト
   */
  constructor(request: Request) {
    const cfIp = request.headers.get('CF-Connecting-IP');
    if (cfIp !== null && cfIp.trim().length > 0) {
      this.value = cfIp.trim();
      return;
    }

    const forwardedFor = request.headers.get('X-Forwarded-For');
    if (forwardedFor !== null) {
      const firstIp = forwardedFor.split(',')[0]?.trim() ?? '';
      if (firstIp.length > 0) {
        this.value = firstIp;
        return;
      }
    }

    this.value = FALLBACK_CLIENT_IP;
  }

  /**
   * 解決済みのクライアント IP 識別子文字列を返す。
   *
   * @returns クライアント IP 識別子
   */
  toString(): string {
    return this.value;
  }
}
