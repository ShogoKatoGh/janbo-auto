"""1枚の学習画像ファイルと正規化済みアノテーション一覧の対を表すモジュール。"""

from __future__ import annotations

import re
import shutil
from pathlib import Path

from mahjong_yolo.tile_annotation_list import TileAnnotationList

ALLOWED_SPLITS: frozenset[str] = frozenset({"train", "val", "test"})
ALLOWED_IMAGE_EXTENSIONS: frozenset[str] = frozenset({".jpg", ".jpeg", ".png", ".webp"})
DATASET_TAG_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$")


class LabeledSample:
    """学習用データセットの1サンプル（画像ファイルと検証済みアノテーション列）を表すクラス。

    目的:
        複数データセット統合時のファイル名衝突防止と、スプリット別の画像・ラベル
        出力処理を1サンプル単位で完結させる。
    """

    def __init__(
        self,
        split: str,
        dataset_tag: str,
        image_path: Path,
        annotations: TileAnnotationList,
    ) -> None:
        if split not in ALLOWED_SPLITS:
            raise ValueError(f"splitはtrain/val/testのいずれかである必要がある: {split!r}")
        if not isinstance(dataset_tag, str) or not DATASET_TAG_PATTERN.match(dataset_tag):
            raise ValueError(
                f"dataset_tagは1〜32文字の英数字・ハイフン・アンダースコアである必要がある: {dataset_tag!r}"
            )
        if not isinstance(image_path, Path) or not image_path.is_file():
            raise FileNotFoundError(f"画像ファイルが存在しない: {image_path}")
        if image_path.suffix.lower() not in ALLOWED_IMAGE_EXTENSIONS:
            raise ValueError(f"非対応の画像拡張子である: {image_path.suffix}")
        if not isinstance(annotations, TileAnnotationList):
            raise ValueError(f"annotationsはTileAnnotationListである必要がある: {annotations!r}")

        self._split = split
        self._dataset_tag = dataset_tag
        self._image_path = image_path
        self._annotations = annotations

    def split(self) -> str:
        """当該サンプルが属するスプリット名（train/val/test）を返す。"""
        return self._split

    def dataset_tag(self) -> str:
        """由来データセットを識別するタグ文字列を返す。"""
        return self._dataset_tag

    def output_stem(self) -> str:
        """複数データセット統合時にファイル名衝突を防ぐ出力ファイルベース名を返す。"""
        return f"{self._dataset_tag}__{self._image_path.stem}"

    def annotations(self) -> TileAnnotationList:
        """当該画像に紐づく正規化済みアノテーション一覧を返す。"""
        return self._annotations

    def export_to(self, output_root: Path) -> None:
        """出力先データセット配下のimages/<split>とlabels/<split>へ画像とラベルを書き出す。"""
        image_dir = output_root / "images" / self._split
        label_dir = output_root / "labels" / self._split
        image_dir.mkdir(parents=True, exist_ok=True)
        label_dir.mkdir(parents=True, exist_ok=True)

        stem = self.output_stem()
        dest_image = image_dir / f"{stem}{self._image_path.suffix.lower()}"
        dest_label = label_dir / f"{stem}.txt"

        shutil.copy2(self._image_path, dest_image)
        dest_label.write_text(self._annotations.to_yolo_text(), encoding="utf-8")
