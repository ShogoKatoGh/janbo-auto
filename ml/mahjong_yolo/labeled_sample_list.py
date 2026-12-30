"""複数の学習サンプルを保持・統合・集計・書き出しする一覧クラスモジュール。"""

from __future__ import annotations

import json
from collections.abc import Iterable, Iterator
from pathlib import Path

from mahjong_yolo.labeled_sample import LabeledSample
from mahjong_yolo.tile_class import TileClass


class LabeledSampleList:
    """正規化済みLabeledSample群を管理し、統合データセットを出力する不変一覧クラス。

    目的:
        複数公開データセットのマージ、スプリット件数・38クラス分布・欠落クラス検証、
        既存出力先の汚染防止、および統一data.yamlと統計サマリJSONの出力を集約する。
    """

    def __init__(self, samples: Iterable[LabeledSample]) -> None:
        validated: list[LabeledSample] = []
        seen_keys: set[tuple[str, str]] = set()
        for sample in samples:
            if not isinstance(sample, LabeledSample):
                raise ValueError(f"要素はLabeledSampleである必要がある: {sample!r}")
            key = (sample.split(), sample.output_stem())
            if key in seen_keys:
                raise ValueError(
                    f"同一スプリット内に出力ファイル名が重複するサンプルがある: {key[0]}/{key[1]}"
                )
            seen_keys.add(key)
            validated.append(sample)
        self._samples: tuple[LabeledSample, ...] = tuple(validated)

    def __iter__(self) -> Iterator[LabeledSample]:
        return iter(self._samples)

    def __len__(self) -> int:
        return len(self._samples)

    def merge(self, other: LabeledSampleList) -> LabeledSampleList:
        """別のLabeledSampleListと結合した新しいLabeledSampleListを返す。"""
        if not isinstance(other, LabeledSampleList):
            raise ValueError(f"結合対象はLabeledSampleListである必要がある: {other!r}")
        return LabeledSampleList((*self._samples, *other._samples))

    def count_by_split(self, split: str) -> int:
        """指定スプリット（train/val/test）に属するサンプル画像枚数を返す。"""
        return sum(1 for sample in self._samples if sample.split() == split)

    def count_for_class(self, tile_class: TileClass) -> int:
        """全スプリット合計における指定牌クラスの出現回数を返す。"""
        return sum(sample.annotations().count_for(tile_class) for sample in self._samples)

    def missing_classes(self) -> tuple[TileClass, ...]:
        """学習データ全体で出現回数が0件の牌クラスをID昇順で返す。"""
        return tuple(
            tile_class
            for tile_class in TileClass.ordered()
            if self.count_for_class(tile_class) == 0
        )

    def build_summary(self) -> dict[str, object]:
        """スプリット別枚数、クラス別出現件数、欠落クラス一覧をまとめた集計辞書を返す。"""
        class_counts = {
            tile_class.code(): self.count_for_class(tile_class)
            for tile_class in TileClass.ordered()
        }
        return {
            "totalImages": len(self._samples),
            "splits": {
                "train": self.count_by_split("train"),
                "val": self.count_by_split("val"),
                "test": self.count_by_split("test"),
            },
            "totalAnnotations": sum(class_counts.values()),
            "classCounts": class_counts,
            "missingClasses": [tile_class.code() for tile_class in self.missing_classes()],
        }

    def export_dataset(self, output_root: Path) -> Path:
        """統一38クラス形式のYOLOデータセット一式とdata.yamlを書き出し、data.yamlパスを返す。"""
        if not isinstance(output_root, Path):
            raise ValueError(f"output_rootはPathである必要がある: {output_root!r}")
        if self.count_by_split("train") == 0:
            raise ValueError("trainスプリットのサンプルが0件のためデータセットを出力できない")
        if self.count_by_split("val") == 0:
            raise ValueError("valスプリットのサンプルが0件のためデータセットを出力できない")

        if (output_root / "data.yaml").exists():
            raise FileExistsError(
                f"出力先に既存のdata.yamlが存在するため旧データ混入防止で停止した: {output_root}"
            )
        for sub_name in ("images", "labels"):
            sub_dir = output_root / sub_name
            if sub_dir.exists() and any(sub_dir.rglob("*")):
                raise FileExistsError(
                    f"出力先に既存の{sub_name}ファイルが存在するため旧データ混入防止で停止した: {sub_dir}"
                )

        output_root.mkdir(parents=True, exist_ok=True)
        for sample in self._samples:
            sample.export_to(output_root)

        yaml_lines = [
            f"path: {output_root.resolve().as_posix()}",
            "train: images/train",
            "val: images/val",
        ]
        if self.count_by_split("test") > 0:
            yaml_lines.append("test: images/test")
        yaml_lines.append(f"nc: {len(TileClass.ordered())}")
        yaml_lines.append("names:")
        yaml_lines.extend(TileClass.to_names_yaml_lines())

        data_yaml_path = output_root / "data.yaml"
        data_yaml_path.write_text("\n".join(yaml_lines) + "\n", encoding="utf-8")

        summary_path = output_root / "dataset_summary.json"
        summary_path.write_text(
            json.dumps(self.build_summary(), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        return data_yaml_path
