import type { SettlementResult as DomainSettlementResult } from '../../../src/domain/SettlementResult.js';
import { ApiError } from '../errors/ApiError.js';
import type { GameSessionSnapshot } from './GameSessionSnapshot.js';
import { HtmlEscapedText } from './HtmlEscapedText.js';

const PUBLIC_SHARE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const PAGE_STYLES = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 16px;
  font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif;
  background: #f5f6f8;
  color: #1f2937;
  line-height: 1.5;
}
.container {
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}
.header-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  align-items: baseline;
  margin-top: 4px;
  font-size: 14px;
  color: #4b5563;
}
h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
h2 {
  margin: 0 0 12px 0;
  font-size: 16px;
  font-weight: 700;
}
.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: #eef2ff;
  color: #3730a3;
}
.badge-settled {
  background: #dcfce7;
  color: #166534;
}
.badge-pending {
  background: #f3f4f6;
  color: #4b5563;
}
.table-wrap {
  width: 100%;
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  white-space: nowrap;
}
th, td {
  padding: 8px 10px;
  border-bottom: 1px solid #e5e7eb;
  text-align: right;
}
th:first-child, td:first-child {
  text-align: left;
}
thead th {
  background: #f9fafb;
  font-weight: 600;
  color: #374151;
}
tfoot tr {
  background: #f9fafb;
  font-weight: 600;
}
.tone-positive { color: #1f2937; }
.tone-zero { color: #6b7280; }
.tone-negative { color: #dc2626; }
.transfer-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.transfer-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fafafa;
  font-size: 14px;
}
.transfer-amount {
  font-weight: 700;
  margin-right: 8px;
}
.warning-box {
  padding: 12px;
  border-radius: 8px;
  border: 1px solid #fca5a5;
  background: #fef2f2;
  color: #991b1b;
  font-size: 14px;
}
.empty-note {
  margin: 0;
  font-size: 14px;
  color: #6b7280;
}
.readonly-footer {
  text-align: center;
  font-size: 12px;
  color: #6b7280;
}
`.trim();

/**
 * 対局閲覧共有画面 00900（GET /s/:publicToken）の軽量閲覧専用 HTML（200 OK）および非公開案内 HTML（404 Not Found）を表す結果クラス。
 */
export class PublicSharePageHtml {
  private readonly snapshot: GameSessionSnapshot | null;
  private readonly settlement: DomainSettlementResult | null;

  /**
   * 閲覧対象の有効対局スナップショット（非公開・不在時は null）から HTML 結果オブジェクトを生成する。
   *
   * @param snapshot 公開閲覧対象の ACTIVE 対局スナップショット（404 非公開案内時は null）
   */
  constructor(snapshot: GameSessionSnapshot | null) {
    this.snapshot = snapshot;
    this.settlement = snapshot === null ? null : snapshot.toDomainModel().settle();
  }

  /**
   * 本ページが返す HTTP ステータスコード（200 または 404）を返す。
   *
   * @returns HTTP ステータスコード
   */
  statusCode(): 200 | 404 {
    return this.snapshot === null ? 404 : 200;
  }

  /**
   * 画面 00900 の閲覧専用スコア帳テーブル HTML を構築して返す。
   *
   * @returns スコア帳セクション HTML
   */
  renderScoreTableSection(): string {
    if (this.snapshot === null || this.settlement === null) {
      return '';
    }
    const participants = this.snapshot.participants;
    const headerCells: string[] = ['<th>半荘</th>'];
    for (let i = 0; i < participants.length; i += 1) {
      const name = new HtmlEscapedText(participants[i]!.displayName).toString();
      headerCells.push(`<th>${name}</th>`);
    }

    const bodyRows: string[] = [];
    if (this.snapshot.halfGames.length === 0) {
      bodyRows.push(
        `<tr><td colspan="${participants.length + 1}" class="tone-zero">半荘の記録はまだありません</td></tr>`,
      );
    } else {
      for (let g = 0; g < this.snapshot.halfGames.length; g += 1) {
        const hg = this.snapshot.halfGames[g]!;
        const calc = this.settlement.gameCalculation(hg.halfGameId);
        const cells: string[] = [`<td>#${hg.halfGameNo}</td>`];
        for (let p = 0; p < participants.length; p += 1) {
          const slotKey = String(participants[p]!.slotNo);
          const entry = calc.entryResultFor(slotKey);
          if (entry === null) {
            cells.push('<td class="tone-zero">—</td>');
          } else {
            const tone = entry.totalPoint.displayTone('signed');
            const formatted = new HtmlEscapedText(
              entry.totalPoint.format({ signed: true }),
            ).toString();
            cells.push(`<td class="tone-${tone}">${formatted}</td>`);
          }
        }
        bodyRows.push(`<tr>${cells.join('')}</tr>`);
      }
    }

    const totalPtCells: string[] = ['<td>合計pt</td>'];
    const chipCells: string[] = ['<td>チップ</td>'];
    const gameBalanceCells: string[] = ['<td>合計P</td>'];

    for (let p = 0; p < participants.length; p += 1) {
      const slotKey = String(participants[p]!.slotNo);
      const stat = this.settlement.memberStat(slotKey);

      const ptTone = stat.totalPoints.displayTone('signed');
      const ptText = new HtmlEscapedText(
        `${stat.totalPoints.format({ signed: true })}pt`,
      ).toString();
      totalPtCells.push(`<td class="tone-${ptTone}">${ptText}</td>`);

      const chipTone = stat.chips > 0 ? 'positive' : stat.chips < 0 ? 'negative' : 'zero';
      const chipText = new HtmlEscapedText(
        `${stat.chips > 0 ? '+' : ''}${stat.chips}枚`,
      ).toString();
      chipCells.push(`<td class="tone-${chipTone}">${chipText}</td>`);

      const balanceTone = stat.gameBalanceAmount.displayTone('signed');
      const balanceText = new HtmlEscapedText(
        stat.gameBalanceAmount.format({ signed: true, withUnit: true }),
      ).toString();
      gameBalanceCells.push(`<td class="tone-${balanceTone}">${balanceText}</td>`);
    }

    return `<section class="card" aria-label="スコア帳">
<h2>スコア帳</h2>
<div class="table-wrap">
<table>
<thead><tr>${headerCells.join('')}</tr></thead>
<tbody>${bodyRows.join('')}</tbody>
<tfoot>
<tr>${totalPtCells.join('')}</tr>
<tr>${chipCells.join('')}</tr>
<tr>${gameBalanceCells.join('')}</tr>
</tfoot>
</table>
</div>
</section>`;
  }

  /**
   * 画面 00900 のポイント移動リスト HTML（完了状態・不一致抑止時警告を含む）を構築して返す。
   *
   * @returns ポイント移動リストセクション HTML
   */
  renderTransferListSection(): string {
    if (this.snapshot === null || this.settlement === null) {
      return '';
    }
    if (this.settlement.isTransferSuppressed()) {
      const rawWarning = this.settlement.warningMessage();
      if (rawWarning === null) {
        throw new ApiError(
          500,
          'INTERNAL_SERVER_ERROR',
          '不一致抑止状態の警告メッセージが取得できません。',
        );
      }
      const warning = new HtmlEscapedText(rawWarning).toString();
      return `<section class="card" aria-label="ポイント移動リスト">
<h2>ポイント移動リスト</h2>
<div class="warning-box" role="alert">${warning}</div>
</section>`;
    }

    if (this.settlement.transferCount() === 0) {
      return `<section class="card" aria-label="ポイント移動リスト">
<h2>ポイント移動リスト</h2>
<p class="empty-note">移動はありません（全員の差引が0Pです）。</p>
</section>`;
    }

    const nameBySlotKey = new Map<string, string>();
    for (let i = 0; i < this.snapshot.participants.length; i += 1) {
      const participant = this.snapshot.participants[i]!;
      nameBySlotKey.set(String(participant.slotNo), participant.displayName);
    }

    const items: string[] = [];
    for (const transfer of this.settlement) {
      const rawFromName = nameBySlotKey.get(transfer.fromPlayerId());
      const rawToName = nameBySlotKey.get(transfer.toPlayerId());
      if (rawFromName === undefined || rawToName === undefined) {
        throw new ApiError(
          500,
          'INTERNAL_SERVER_ERROR',
          '移動明細の参照先メンバーが対局参加者に存在しません。',
        );
      }
      const fromName = new HtmlEscapedText(rawFromName).toString();
      const toName = new HtmlEscapedText(rawToName).toString();
      const amountText = new HtmlEscapedText(
        transfer.pointAmount().format({ withUnit: true }),
      ).toString();
      const statusHtml = transfer.isSettled()
        ? '<span class="badge badge-settled">完了</span>'
        : '<span class="badge badge-pending">未完了</span>';
      items.push(
        `<li class="transfer-item"><span>${fromName} → ${toName}</span><span><span class="transfer-amount">${amountText}</span>${statusHtml}</span></li>`,
      );
    }

    return `<section class="card" aria-label="ポイント移動リスト">
<h2>ポイント移動リスト</h2>
<ul class="transfer-list">${items.join('')}</ul>
</section>`;
  }

  /**
   * 画面 00900 のメンバー別集計内訳テーブル HTML を構築して返す。
   *
   * @returns メンバー別集計内訳セクション HTML
   */
  renderMemberBreakdownSection(): string {
    if (this.snapshot === null || this.settlement === null) {
      return '';
    }
    const rows: string[] = [];
    for (let i = 0; i < this.snapshot.participants.length; i += 1) {
      const participant = this.snapshot.participants[i]!;
      const stat = this.settlement.memberStat(String(participant.slotNo));
      const name = new HtmlEscapedText(participant.displayName).toString();
      const gamesTone = stat.gamesPlayed > 0 ? 'positive' : 'zero';
      const gamesText = new HtmlEscapedText(`${stat.gamesPlayed}戦`).toString();
      const avgRankTone =
        stat.averageRank !== null ? stat.averageRank.displayTone('unsigned') : 'zero';
      const avgRankText = new HtmlEscapedText(stat.averageRankText).toString();
      const totalPtTone = stat.totalPoints.displayTone('signed');
      const totalPtText = new HtmlEscapedText(
        `${stat.totalPoints.format({ signed: true })}pt`,
      ).toString();
      const balanceTone = stat.gameBalanceAmount.displayTone('signed');
      const balanceText = new HtmlEscapedText(
        stat.gameBalanceAmount.format({ signed: true, withUnit: true }),
      ).toString();
      const feeShareTone = stat.feeShareAmount.displayTone('unsigned');
      const feeShareText = new HtmlEscapedText(
        stat.feeShareAmount.format({ signed: false, withUnit: true }),
      ).toString();
      const feePaidTone = stat.feePaidAmount.displayTone('unsigned');
      const feePaidText = new HtmlEscapedText(
        stat.feePaidAmount.format({ signed: false, withUnit: true }),
      ).toString();
      const netTone = stat.settlementNetAmount.displayTone('signed');
      const netText = new HtmlEscapedText(
        stat.settlementNetAmount.format({ signed: true, withUnit: true }),
      ).toString();

      rows.push(
        `<tr><td>${name}</td><td class="tone-${gamesTone}">${gamesText}</td><td class="tone-${avgRankTone}">${avgRankText}</td><td class="tone-${totalPtTone}">${totalPtText}</td><td class="tone-${balanceTone}">${balanceText}</td><td class="tone-${feeShareTone}">${feeShareText}</td><td class="tone-${feePaidTone}">${feePaidText}</td><td class="tone-${netTone}">${netText}</td></tr>`,
      );
    }

    return `<section class="card" aria-label="メンバー別集計内訳">
<h2>メンバー別集計内訳</h2>
<div class="table-wrap">
<table>
<thead>
<tr><th>メンバー</th><th>参加半荘数</th><th>平均着順</th><th>合計pt</th><th>合計P</th><th>場代負担</th><th>場代立替</th><th>差引</th></tr>
</thead>
<tbody>${rows.join('')}</tbody>
</table>
</div>
</section>`;
  }

  /**
   * 完全な HTML 文書文字列を生成して返す。
   * 対象スナップショットが null の場合は非公開・無効トークン向けの 404 非公開案内 HTML を返す。
   *
   * @returns HTML 文字列
   */
  toHtml(): string {
    if (this.snapshot === null || this.settlement === null) {
      return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>閲覧できません | 雀卓</title>
<style>${PAGE_STYLES}</style>
</head>
<body>
<main class="container">
<section class="card">
<h1>この対局は閲覧できません</h1>
<p class="empty-note">公開がオフになっているか、URL が再発行・期限切れ・削除済み、または存在しないため表示できません。</p>
</section>
</main>
</body>
</html>`;
    }

    const gameDate = new HtmlEscapedText(this.snapshot.gameDate).toString();
    const formatBadgeLabel = this.snapshot.gameFormat.badgeLabel();
    const formatBadgeHtml =
      formatBadgeLabel === null
        ? ''
        : ` <span class="badge">${new HtmlEscapedText(formatBadgeLabel).toString()}</span>`;
    const ruleLabel = new HtmlEscapedText(
      this.snapshot.inputModeType === 'raw' && this.snapshot.appliedRule !== null
        ? this.snapshot.appliedRule.ruleName
        : 'ポイント入力',
    ).toString();
    const pointRateText = new HtmlEscapedText(`${this.snapshot.pointRateAmount}P/pt`).toString();
    const chipRateText = new HtmlEscapedText(`${this.snapshot.chipRateAmount}P/枚`).toString();
    const totalFeeTone = this.settlement.totalFeeAmount().displayTone('unsigned');
    const totalFeeText = new HtmlEscapedText(
      this.settlement.totalFeeAmount().format({ signed: false, withUnit: true }),
    ).toString();

    return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>雀卓 対局結果（${gameDate}）</title>
<style>${PAGE_STYLES}</style>
</head>
<body>
<main class="container">
<header class="card">
<h1>雀卓 対局結果 <span class="badge">閲覧専用</span>${formatBadgeHtml}</h1>
<div class="header-meta">
<span>対局日: ${gameDate}</span>
<span>ルール: ${ruleLabel}</span>
<span>換算: ${pointRateText}</span>
<span>チップ: ${chipRateText}</span>
<span>場代総額: <span class="tone-${totalFeeTone}">${totalFeeText}</span></span>
</div>
</header>
${this.renderScoreTableSection()}
${this.renderTransferListSection()}
${this.renderMemberBreakdownSection()}
<footer class="readonly-footer">閲覧共有ページ（編集・他対局参照はできません）</footer>
</main>
</body>
</html>`;
  }

  /**
   * 必須セキュリティヘッダ・CSP・検索除外ヘッダを付与した HTML HTTP レスポンスを生成して返す。
   *
   * @param baseHeaders 共通セキュリティヘッダおよび CORS ヘッダ
   * @returns HTTP レスポンス
   */
  toResponse(baseHeaders: Headers): Response {
    const headers = new Headers(baseHeaders);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('Content-Security-Policy', PUBLIC_SHARE_CSP);
    return new Response(this.toHtml(), {
      status: this.statusCode(),
      headers,
    });
  }
}
