"""麻雀牌ラベル表記の正規化規則を1箇所に集約する不変小粒クラスモジュール。"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class TileLabel:
    """外部データセットやCLI引数で与えられる麻雀牌ラベル表記を表す不変小粒クラス。

    目的:
        前後空白除去・小文字化・区切り記号統一の正規化規則を1箇所に集約し、
        TileClass解決・除外ラベル照合・上書き設定の差異による不整合を防ぐ。
    """

    raw: str

    def __post_init__(self) -> None:
        if not isinstance(self.raw, str) or not self.raw.strip():
            raise ValueError(f"ラベル表記は非空文字列である必要がある: {self.raw!r}")

    def normalized(self) -> str:
        """大文字小文字およびハイフン・空白の差異を吸収した正規化キー文字列を返す。"""
        return self.raw.strip().lower().replace("-", "_").replace(" ", "_")
