"""外部公開YOLOデータセットの読込元を表すモジュール。"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from mahjong_yolo.labeled_sample import DATASET_TAG_PATTERN, LabeledSample
from mahjong_yolo.labeled_sample_list import LabeledSampleList
from mahjong_yolo.tile_class import TileClass
from mahjong_yolo.tile_label import TileLabel
from mahjong_yolo.yolo_yaml_file import YoloYamlFile


class SourceDataset:
    """Roboflow・Kaggle・自作撮影など1つの外部YOLOデータセットを表すクラス。

    目的:
        data.yamlと画像・ラベルディレクトリの対応関係、dataset_tag、および除外・上書き
        設定を事前検証しながら読み込み、統一38クラスへ正規化したLabeledSampleListを生成する。
    """

    def __init__(
        self,
        yaml_file: YoloYamlFile,
        dataset_tag: str,
        ignored_labels: Iterable[str] = (),
        label_overrides: Mapping[str, str] | None = None,
    ) -> None:
        if not isinstance(yaml_file, YoloYamlFile):
            raise ValueError(f"yaml_fileはYoloYamlFileである必要がある: {yaml_file!r}")
        if not isinstance(dataset_tag, str) or not DATASET_TAG_PATTERN.match(dataset_tag):
            raise ValueError(
                f"dataset_tagは1〜32文字の英数字・ハイフン・アンダースコアである必要がある: {dataset_tag!r}"
            )
        self._yaml_file = yaml_file
        self._dataset_tag = dataset_tag
        self._ignored_labels: tuple[TileLabel, ...] = tuple(TileLabel(label) for label in ignored_labels)
        self._label_overrides: dict[TileLabel, TileClass] = {
            TileLabel(raw_key): TileClass.resolve(target_code)
            for raw_key, target_code in (label_overrides or {}).items()
        }

    def dataset_tag(self) -> str:
        """当該データセットに付与した識別タグを返す。"""
        return self._dataset_tag

    def load_samples(self) -> LabeledSampleList:
        """data.yamlに定義された全スプリットの画像とラベルを読み込み検証して返す。"""
        split_dirs = self._yaml_file.read_split_dirs()
        class_map = self._yaml_file.read_class_map(
            ignored_labels=self._ignored_labels,
            label_overrides=self._label_overrides,
        )
        samples: list[LabeledSample] = []

        for split_dir in split_dirs:
            for image_path in split_dir.image_paths():
                label_file = split_dir.label_file_for(image_path)
                annotations = label_file.read_annotations(class_map)
                samples.append(
                    LabeledSample(
                        split=split_dir.split,
                        dataset_tag=self._dataset_tag,
                        image_path=image_path,
                        annotations=annotations,
                    )
                )

        if not samples:
            raise ValueError(
                f"データセットに読み込み可能な画像サンプルが1件も存在しない: {self._yaml_file.path()}"
            )
        return LabeledSampleList(samples)
