"""外部データセットのクラスIDから統一38クラスへの変換規則を保持するモジュール。"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from mahjong_yolo.tile_class import TileClass
from mahjong_yolo.tile_label import TileLabel


class SourceClassMap:
    """1つの外部YOLOデータセットにおけるソースクラスIDと統一38クラスの対応表クラス。

    目的:
        data.yamlのnames定義、明示的な除外ラベル、および独自ラベルの上書き指定を
        データセット読込時に1回だけ正規化・事前検証し、画像ごとの再構築を省く。
    """

    def __init__(
        self,
        source_names: Mapping[int, TileLabel],
        ignored_labels: Iterable[TileLabel] = (),
        label_overrides: Mapping[TileLabel, TileClass] | None = None,
    ) -> None:
        if not source_names:
            raise ValueError("source_namesは1件以上である必要がある")
        validated_names: dict[int, TileLabel] = {}
        for source_id, label in source_names.items():
            if isinstance(source_id, bool) or not isinstance(source_id, int) or source_id < 0:
                raise ValueError(f"ソースクラスIDは0以上の整数である必要がある: {source_id!r}")
            if not isinstance(label, TileLabel):
                raise ValueError(f"ラベルはTileLabelである必要がある: {label!r}")
            validated_names[source_id] = label

        normalized_ignored: set[str] = set()
        for ignored in ignored_labels:
            if not isinstance(ignored, TileLabel):
                raise ValueError(f"除外ラベルはTileLabelである必要がある: {ignored!r}")
            normalized_ignored.add(ignored.normalized())

        normalized_overrides: dict[str, TileClass] = {}
        for raw_label, target_class in (label_overrides or {}).items():
            if not isinstance(raw_label, TileLabel):
                raise ValueError(f"上書き元ラベルはTileLabelである必要がある: {raw_label!r}")
            if not isinstance(target_class, TileClass):
                raise ValueError(f"上書き先クラスはTileClassである必要がある: {target_class!r}")
            normalized_overrides[raw_label.normalized()] = target_class

        self._source_names = validated_names
        self._ignored_keys = frozenset(normalized_ignored)
        self._overrides = normalized_overrides

    def __len__(self) -> int:
        return len(self._source_names)

    def raw_label_for(self, source_id: int) -> TileLabel:
        """ソースクラスIDに対応する元ラベル表記を返す。未定義IDは例外を送出する。"""
        if source_id not in self._source_names:
            raise ValueError(f"data.yamlに存在しないクラスIDである: {source_id}")
        return self._source_names[source_id]

    def resolve_source_id(self, source_id: int) -> TileClass | None:
        """ソースクラスIDを統一TileClassへ変換する。明示除外対象のみNoneを返す。"""
        label = self.raw_label_for(source_id)
        normalized = label.normalized()
        if normalized in self._ignored_keys:
            return None
        if normalized in self._overrides:
            return self._overrides[normalized]
        return TileClass.resolve(label)
