"""YOLOデータセットの1スプリット（train/val/test）画像ディレクトリを表すモジュール。"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from mahjong_yolo.labeled_sample import ALLOWED_IMAGE_EXTENSIONS, ALLOWED_SPLITS
from mahjong_yolo.yolo_label_file import YoloLabelFile


@dataclass(frozen=True)
class DatasetSplitDir:
    """外部YOLOデータセットにおける1スプリット分の画像ディレクトリを表す値クラス。

    目的:
        スプリット名と画像ディレクトリの妥当性検証、対応するlabelsディレクトリの
        解決、および対象画像・ラベルファイルの走査を1箇所に集約する。
    """

    split: str
    image_dir: Path

    def __post_init__(self) -> None:
        if self.split not in ALLOWED_SPLITS:
            raise ValueError(f"splitはtrain/val/testのいずれかである必要がある: {self.split!r}")
        if not isinstance(self.image_dir, Path) or not self.image_dir.is_dir():
            raise FileNotFoundError(f"スプリット画像ディレクトリが存在しない ({self.split}): {self.image_dir}")

    def label_dir(self) -> Path:
        """画像ディレクトリに対応するYOLOラベルディレクトリを解決する。不在時は例外を送出する。"""
        if self.image_dir.name == "images":
            candidate = self.image_dir.parent / "labels"
            if candidate.is_dir():
                return candidate
        if self.image_dir.parent.name == "images":
            candidate = self.image_dir.parent.parent / "labels" / self.image_dir.name
            if candidate.is_dir():
                return candidate
        raise FileNotFoundError(
            f"画像ディレクトリに対応するlabelsディレクトリが存在しない: {self.image_dir}"
        )

    def image_paths(self) -> tuple[Path, ...]:
        """スプリット内の対応拡張子画像ファイルをパス昇順で返す。"""
        return tuple(
            sorted(
                path
                for path in self.image_dir.iterdir()
                if path.is_file() and path.suffix.lower() in ALLOWED_IMAGE_EXTENSIONS
            )
        )

    def label_file_for(self, image_path: Path) -> YoloLabelFile:
        """スプリット内の1画像ファイルに対応するYoloLabelFileを解決して返す。"""
        return YoloLabelFile(self.label_dir() / f"{image_path.stem}.txt")
