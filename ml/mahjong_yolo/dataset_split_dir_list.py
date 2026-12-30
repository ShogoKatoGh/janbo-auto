"""外部YOLOデータセットのスプリットディレクトリ群を保持する一覧クラスモジュール。"""

from __future__ import annotations

from collections.abc import Iterable, Iterator

from mahjong_yolo.dataset_split_dir import DatasetSplitDir


class DatasetSplitDirList:
    """data.yamlから解決されたDatasetSplitDir群を保持・検証する不変一覧クラス。

    目的:
        train・valの必須スプリット存在検証とスプリット重複防止を一覧クラスへ集約し、
        生のdict型を公開メソッドの戻り値へ露出させない。
    """

    def __init__(self, split_dirs: Iterable[DatasetSplitDir]) -> None:
        validated: list[DatasetSplitDir] = []
        seen_splits: set[str] = set()
        for item in split_dirs:
            if not isinstance(item, DatasetSplitDir):
                raise ValueError(f"要素はDatasetSplitDirである必要がある: {item!r}")
            if item.split in seen_splits:
                raise ValueError(f"スプリット定義が重複している: {item.split}")
            seen_splits.add(item.split)
            validated.append(item)
        if "train" not in seen_splits or "val" not in seen_splits:
            raise ValueError("DatasetSplitDirListにはtrainとvalの両方が必要である")
        self._items: tuple[DatasetSplitDir, ...] = tuple(validated)

    def __iter__(self) -> Iterator[DatasetSplitDir]:
        return iter(self._items)

    def __len__(self) -> int:
        return len(self._items)
