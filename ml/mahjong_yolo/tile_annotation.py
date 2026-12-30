"""YOLO形式の1牌アノテーション（矩形座標と牌種）を表す不変データ構造モジュール。"""

from __future__ import annotations

import math
from dataclasses import dataclass

from mahjong_yolo.tile_class import TileClass


@dataclass(frozen=True)
class TileAnnotation:
    """画像内の1枚の麻雀牌の位置と種類を表す不変データ構造クラス。

    目的:
        YOLO正規化座標の値域検証と標準フォーマット出力を1箇所に集約し、
        不正座標のデータセット混入を防ぐ。
    """

    tile_class: TileClass
    center_x: float
    center_y: float
    width: float
    height: float

    def __post_init__(self) -> None:
        if not isinstance(self.tile_class, TileClass):
            raise ValueError(f"tile_classはTileClassである必要がある: {self.tile_class!r}")
        for name, value in (
            ("center_x", self.center_x),
            ("center_y", self.center_y),
            ("width", self.width),
            ("height", self.height),
        ):
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"{name}は有限数値である必要がある: {value!r}")
        if not (0.0 <= self.center_x <= 1.0):
            raise ValueError(f"center_xは0.0以上1.0以下である必要がある: {self.center_x}")
        if not (0.0 <= self.center_y <= 1.0):
            raise ValueError(f"center_yは0.0以上1.0以下である必要がある: {self.center_y}")
        if not (0.0 < self.width <= 1.0):
            raise ValueError(f"widthは0.0より大きく1.0以下である必要がある: {self.width}")
        if not (0.0 < self.height <= 1.0):
            raise ValueError(f"heightは0.0より大きく1.0以下である必要がある: {self.height}")

    def to_yolo_line(self) -> str:
        """統一38クラスIDを用いたYOLOラベル1行文字列へ変換する。"""
        return (
            f"{self.tile_class.class_id()} "
            f"{self.center_x:.6f} {self.center_y:.6f} "
            f"{self.width:.6f} {self.height:.6f}"
        )
