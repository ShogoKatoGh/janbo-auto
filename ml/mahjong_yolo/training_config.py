"""麻雀牌YOLO転移学習のハイパーパラメータ設定を表す不変データ構造モジュール。"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class TrainingConfig:
    """YOLOv8/YOLOv11による麻雀牌38クラス転移学習の設定値を保持する不変クラス。

    目的:
        赤ドラと通常牌の色差を崩す過度な色相変換や上下反転を防ぎつつ、
        Ultralyticsの学習実行引数と検証規則を1箇所に集約する。
    """

    data_yaml: Path
    base_weights: str = "yolo11n.pt"
    epochs: int = 100
    image_size: int = 640
    batch_size: int = 16
    hsv_h: float = 0.005
    hsv_s: float = 0.4
    hsv_v: float = 0.4
    flipud: float = 0.0
    fliplr: float = 0.5
    project_dir: Path = Path("ml/runs")
    run_name: str = "mahjong_38cls"
    device: str = "auto"

    def __post_init__(self) -> None:
        if not isinstance(self.data_yaml, Path) or not self.data_yaml.is_file():
            raise FileNotFoundError(f"学習用data.yamlが存在しない: {self.data_yaml}")
        if not isinstance(self.base_weights, str) or not self.base_weights.strip():
            raise ValueError(f"base_weightsは非空文字列である必要がある: {self.base_weights!r}")
        if isinstance(self.epochs, bool) or not isinstance(self.epochs, int) or self.epochs < 1:
            raise ValueError(f"epochsは1以上の整数である必要がある: {self.epochs!r}")
        if (
            isinstance(self.image_size, bool)
            or not isinstance(self.image_size, int)
            or self.image_size < 32
            or self.image_size % 32 != 0
        ):
            raise ValueError(f"image_sizeは32以上の32の倍数である必要がある: {self.image_size!r}")
        if isinstance(self.batch_size, bool) or not isinstance(self.batch_size, int) or self.batch_size < 1:
            raise ValueError(f"batch_sizeは1以上の整数である必要がある: {self.batch_size!r}")
        for name, value, upper in (
            ("hsv_h", self.hsv_h, 0.05),
            ("hsv_s", self.hsv_s, 1.0),
            ("hsv_v", self.hsv_v, 1.0),
            ("flipud", self.flipud, 1.0),
            ("fliplr", self.fliplr, 1.0),
        ):
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"{name}は有限数値である必要がある: {value!r}")
            if not (0.0 <= value <= upper):
                raise ValueError(f"{name}は0.0以上{upper}以下である必要がある: {value}")
        if not isinstance(self.project_dir, Path):
            raise ValueError(f"project_dirはPathである必要がある: {self.project_dir!r}")
        if not isinstance(self.run_name, str) or not self.run_name.strip():
            raise ValueError(f"run_nameは非空文字列である必要がある: {self.run_name!r}")
        if not isinstance(self.device, str) or not self.device.strip():
            raise ValueError(f"deviceは非空文字列である必要がある: {self.device!r}")

    def expected_best_weights(self) -> Path:
        """Ultralyticsの学習完了後に生成される最良重みファイル（best.pt）のパスを返す。"""
        return self.project_dir / self.run_name / "weights" / "best.pt"

    def to_ultralytics_kwargs(self) -> dict[str, object]:
        """ultralytics.YOLO.trainへ渡すキーワード引数辞書を生成する。"""
        kwargs: dict[str, object] = {
            "data": str(self.data_yaml.resolve()),
            "epochs": self.epochs,
            "imgsz": self.image_size,
            "batch": self.batch_size,
            "hsv_h": self.hsv_h,
            "hsv_s": self.hsv_s,
            "hsv_v": self.hsv_v,
            "flipud": self.flipud,
            "fliplr": self.fliplr,
            "project": str(self.project_dir.resolve()),
            "name": self.run_name,
            "exist_ok": True,
        }
        if self.device != "auto":
            kwargs["device"] = self.device
        return kwargs
