"""1枚の画像に含まれる麻雀牌アノテーション群を管理する一覧クラスモジュール。"""

from __future__ import annotations

from collections.abc import Iterable, Iterator

from mahjong_yolo.tile_annotation import TileAnnotation
from mahjong_yolo.tile_class import TileClass


class TileAnnotationList:
    """1枚の学習画像に紐づくTileAnnotation列を保持・集計する不変一覧クラス。

    目的:
        複数牌のYOLOラベル文字列生成とクラス別枚数集計をコレクション保持クラス内部へ集約する。
    """

    def __init__(self, items: Iterable[TileAnnotation]) -> None:
        validated: list[TileAnnotation] = []
        for item in items:
            if not isinstance(item, TileAnnotation):
                raise ValueError(f"要素はTileAnnotationである必要がある: {item!r}")
            validated.append(item)
        self._items: tuple[TileAnnotation, ...] = tuple(validated)

    def __iter__(self) -> Iterator[TileAnnotation]:
        return iter(self._items)

    def __len__(self) -> int:
        return len(self._items)

    def is_empty(self) -> bool:
        """アノテーションが0件であるかを判定する。"""
        return len(self._items) == 0

    def count_for(self, tile_class: TileClass) -> int:
        """指定した牌クラスが当該画像内に何件含まれるかを返す。"""
        return sum(1 for item in self._items if item.tile_class is tile_class)

    def to_yolo_text(self) -> str:
        """YOLOラベルファイルへ書き込む改行区切り文字列を生成する。"""
        if not self._items:
            return ""
        return "\n".join(item.to_yolo_line() for item in self._items) + "\n"
