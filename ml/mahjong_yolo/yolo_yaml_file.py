"""YOLOデータセットのdata.yaml物理ファイルを読み取り検証するモジュール。"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from pathlib import Path

from mahjong_yolo.dataset_split_dir import DatasetSplitDir
from mahjong_yolo.dataset_split_dir_list import DatasetSplitDirList
from mahjong_yolo.source_class_map import SourceClassMap
from mahjong_yolo.tile_class import TileClass
from mahjong_yolo.tile_label import TileLabel


class YoloYamlFile:
    """外部YOLOデータセットに付属するdata.yaml物理ファイルを表すクラス。

    目的:
        外部YAMLライブラリに依存せず、Roboflow形式・PyYAML既定出力・Ultralytics標準形式の
        data.yamlからスプリット一覧とSourceClassMapを厳格に読み取る。
    """

    def __init__(self, path: Path) -> None:
        if not isinstance(path, Path):
            raise ValueError(f"pathはPathである必要がある: {path!r}")
        if not path.is_file():
            raise FileNotFoundError(f"data.yamlが存在しない: {path}")
        self._path = path

    def path(self) -> Path:
        """data.yaml自身のファイルパスを返す。"""
        return self._path

    def read_split_dirs(self) -> DatasetSplitDirList:
        """train・val・testの各スプリット画像ディレクトリを解決してDatasetSplitDirListで返す。"""
        raw_lines = self._path.read_text(encoding="utf-8").splitlines()
        base_dir = self._path.parent
        dataset_root = base_dir
        raw_splits: dict[str, str] = {}

        for raw_line in raw_lines:
            stripped = raw_line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if raw_line.startswith((" ", "\t", "-")):
                continue
            if ":" not in stripped:
                continue
            key, raw_value = stripped.split(":", 1)
            key = key.strip()
            value = raw_value.split("#", 1)[0].strip().strip("'\"")
            if key == "path" and value:
                candidate = Path(value)
                dataset_root = candidate if candidate.is_absolute() else (base_dir / candidate).resolve()
            elif key in ("train", "val", "test") and value:
                raw_splits[key] = value

        if "train" not in raw_splits or "val" not in raw_splits:
            raise ValueError(f"data.yamlにtrainまたはvalの定義が不足している: {self._path}")

        split_dirs: list[DatasetSplitDir] = []
        for split_name, rel_path in raw_splits.items():
            target = Path(rel_path)
            if not target.is_absolute():
                primary = (dataset_root / target).resolve()
                if primary.is_dir():
                    target = primary
                else:
                    # Roboflow出力の "../train/images" はdata.yamlと同階層に展開されることがあるため照合する
                    fallback_parts = target.parts
                    if fallback_parts and fallback_parts[0] == "..":
                        sibling = (dataset_root / Path(*fallback_parts[1:])).resolve()
                        if sibling.is_dir():
                            target = sibling
                        else:
                            raise FileNotFoundError(
                                f"スプリットディレクトリが存在しない ({split_name}): {primary}"
                            )
                    else:
                        raise FileNotFoundError(
                            f"スプリットディレクトリが存在しない ({split_name}): {primary}"
                        )
            elif not target.is_dir():
                raise FileNotFoundError(f"スプリットディレクトリが存在しない ({split_name}): {target}")
            split_dirs.append(DatasetSplitDir(split=split_name, image_dir=target))

        return DatasetSplitDirList(split_dirs)

    def read_class_map(
        self,
        ignored_labels: Iterable[TileLabel] = (),
        label_overrides: Mapping[TileLabel, TileClass] | None = None,
    ) -> SourceClassMap:
        """data.yamlのnamesセクションを厳格解析してSourceClassMapを構築する。"""
        raw_lines = self._path.read_text(encoding="utf-8").splitlines()
        in_names = False
        names: dict[int, TileLabel] = {}
        list_index = 0

        for line_no, raw_line in enumerate(raw_lines, start=1):
            stripped = raw_line.strip()
            if not stripped or stripped.startswith("#"):
                continue

            if not in_names:
                if not raw_line.startswith((" ", "\t")) and stripped.startswith("names:"):
                    remainder = stripped.split(":", 1)[1].split("#", 1)[0].strip()
                    if remainder:
                        if not (remainder.startswith("[") and remainder.endswith("]")):
                            raise ValueError(
                                f"data.yaml {line_no}行目のnamesインライン書式が不正である: {raw_line!r}"
                            )
                        inner = remainder[1:-1].strip()
                        if not inner:
                            raise ValueError(f"data.yamlのnamesが空である: {self._path}")
                        for idx, token in enumerate(inner.split(",")):
                            cleaned = token.strip().strip("'\"")
                            if not cleaned:
                                raise ValueError(
                                    f"data.yaml {line_no}行目のnamesに空要素がある: {self._path}"
                                )
                            names[idx] = TileLabel(cleaned)
                        break
                    in_names = True
                continue

            if not raw_line.startswith((" ", "\t", "-")):
                break

            content = stripped.split("#", 1)[0].strip()
            if content.startswith("-"):
                label_value = content[1:].strip().strip("'\"")
                if not label_value:
                    raise ValueError(f"data.yaml {line_no}行目のnames要素が空である: {self._path}")
                names[list_index] = TileLabel(label_value)
                list_index += 1
            elif ":" in content:
                id_part, label_part = content.split(":", 1)
                id_text = id_part.strip()
                label_value = label_part.strip().strip("'\"")
                if not id_text.isdigit():
                    raise ValueError(f"data.yaml {line_no}行目のクラスIDが非負整数でない: {id_text!r}")
                class_id = int(id_text)
                if class_id in names:
                    raise ValueError(f"data.yaml {line_no}行目でクラスIDが重複している: {class_id}")
                if not label_value:
                    raise ValueError(f"data.yaml {line_no}行目のラベル名が空である: {self._path}")
                names[class_id] = TileLabel(label_value)
            else:
                raise ValueError(f"data.yaml {line_no}行目のnames書式が不正である: {raw_line!r}")

        if not names:
            raise ValueError(f"data.yamlにnames定義が見つからない: {self._path}")
        return SourceClassMap(
            source_names=names,
            ignored_labels=ignored_labels,
            label_overrides=label_overrides,
        )
