"""ブラウザ推論（onnxruntime-web）向けONNX変換設定を表す不変データ構造モジュール。"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from mahjong_yolo.tile_class import TileClass


@dataclass(frozen=True)
class OnnxExportConfig:
    """学習済みPyTorch重みをブラウザ向けONNXおよびクラス定義JSONへ出力する設定クラス。

    目的:
        onnxruntime-web（WebAssembly/WebGPU）で動作するopset・NMS方針・入力サイズと、
        フロントエンド推論側が参照するclasses.jsonのスキーマを一箇所に統一する。
    """

    weights_path: Path
    output_onnx_path: Path
    output_manifest_path: Path
    image_size: int = 640
    opset: int = 12
    simplify: bool = True
    nms: bool = False
    dynamic: bool = False

    def __post_init__(self) -> None:
        if not isinstance(self.weights_path, Path) or not self.weights_path.is_file():
            raise FileNotFoundError(f"学習済み重みファイルが存在しない: {self.weights_path}")
        if self.weights_path.suffix.lower() != ".pt":
            raise ValueError(f"weights_pathは.ptファイルである必要がある: {self.weights_path}")
        if not isinstance(self.output_onnx_path, Path) or self.output_onnx_path.suffix.lower() != ".onnx":
            raise ValueError(f"output_onnx_pathは.onnxパスである必要がある: {self.output_onnx_path}")
        if not isinstance(self.output_manifest_path, Path) or self.output_manifest_path.suffix.lower() != ".json":
            raise ValueError(
                f"output_manifest_pathは.jsonパスである必要がある: {self.output_manifest_path}"
            )
        if (
            isinstance(self.image_size, bool)
            or not isinstance(self.image_size, int)
            or self.image_size < 32
            or self.image_size % 32 != 0
        ):
            raise ValueError(f"image_sizeは32以上の32の倍数である必要がある: {self.image_size!r}")
        if isinstance(self.opset, bool) or not isinstance(self.opset, int) or not (11 <= self.opset <= 17):
            raise ValueError(
                f"opsetはonnxruntime-web互換の11以上17以下の整数である必要がある: {self.opset!r}"
            )
        for name, flag in (
            ("simplify", self.simplify),
            ("nms", self.nms),
            ("dynamic", self.dynamic),
        ):
            if not isinstance(flag, bool):
                raise ValueError(f"{name}は真偽値である必要がある: {flag!r}")

    def to_ultralytics_kwargs(self) -> dict[str, object]:
        """ultralytics.YOLO.exportへ渡すキーワード引数辞書を生成する。"""
        return {
            "format": "onnx",
            "imgsz": self.image_size,
            "opset": self.opset,
            "simplify": self.simplify,
            "nms": self.nms,
            "dynamic": self.dynamic,
        }

    def build_browser_manifest(self) -> dict[str, object]:
        """フロントエンドのonnxruntime-web推論が読み込むモデルメタデータ辞書を構築する。"""
        return {
            "schemaVersion": 1,
            "modelFile": self.output_onnx_path.name,
            "inputSize": self.image_size,
            "opset": self.opset,
            "nmsIncluded": self.nms,
            "classCount": len(TileClass.ordered()),
            "classes": [tile_class.to_manifest_entry() for tile_class in TileClass.ordered()],
        }

    def write_browser_manifest(self) -> Path:
        """ブラウザ推論用メタデータJSONをoutput_manifest_pathへ書き出してパスを返す。"""
        self.output_manifest_path.parent.mkdir(parents=True, exist_ok=True)
        self.output_manifest_path.write_text(
            json.dumps(self.build_browser_manifest(), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        return self.output_manifest_path
