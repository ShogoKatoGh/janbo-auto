"""1枚の画像に対応するYOLO形式ラベル物理ファイルを表すモジュール。"""

from __future__ import annotations

from pathlib import Path

from mahjong_yolo.source_class_map import SourceClassMap
from mahjong_yolo.tile_annotation import TileAnnotation
from mahjong_yolo.tile_annotation_list import TileAnnotationList


class YoloLabelFile:
    """YOLO形式の矩形ラベルテキストファイル（.txt）を表す物理ファイルクラス。

    目的:
        1枚分のラベルファイル読込、5列書式検証、およびSourceClassMap経由の
        統一38クラス変換を1箇所に集約する。
    """

    def __init__(self, path: Path) -> None:
        if not isinstance(path, Path):
            raise ValueError(f"pathはPathである必要がある: {path!r}")
        if not path.is_file():
            raise FileNotFoundError(f"YOLOラベルファイルが存在しない: {path}")
        self._path = path

    def path(self) -> Path:
        """対象ラベルファイルのパスを返す。"""
        return self._path

    def read_annotations(self, class_map: SourceClassMap) -> TileAnnotationList:
        """ラベルファイルを読み込み、統一38クラスへ正規化したTileAnnotationListを返す。"""
        if not isinstance(class_map, SourceClassMap):
            raise ValueError(f"class_mapはSourceClassMapである必要がある: {class_map!r}")

        annotations: list[TileAnnotation] = []
        raw_lines = self._path.read_text(encoding="utf-8").splitlines()
        for line_no, raw_line in enumerate(raw_lines, start=1):
            stripped = raw_line.strip()
            if not stripped:
                continue
            tokens = stripped.split()
            if len(tokens) != 5:
                raise ValueError(
                    f"YOLOラベルは5列である必要がある ({self._path}:{line_no}): {raw_line!r}"
                )
            if not tokens[0].isdigit():
                raise ValueError(
                    f"クラスIDは非負整数である必要がある ({self._path}:{line_no}): {tokens[0]!r}"
                )
            source_id = int(tokens[0])
            tile_class = class_map.resolve_source_id(source_id)
            if tile_class is None:
                continue

            try:
                center_x = float(tokens[1])
                center_y = float(tokens[2])
                width = float(tokens[3])
                height = float(tokens[4])
            except ValueError as exc:
                raise ValueError(
                    f"YOLO座標を浮動小数点数へ変換できない ({self._path}:{line_no}): {raw_line!r}"
                ) from exc

            annotations.append(
                TileAnnotation(
                    tile_class=tile_class,
                    center_x=center_x,
                    center_y=center_y,
                    width=width,
                    height=height,
                )
            )
        return TileAnnotationList(annotations)
