"""Ultralytics YOLOパッケージを用いて学習とONNX出力を実行する実装モジュール。"""

from __future__ import annotations

import importlib
import shutil
from pathlib import Path
from typing import Protocol, cast

from mahjong_yolo.onnx_export_config import OnnxExportConfig
from mahjong_yolo.training_config import TrainingConfig


class UltralyticsModelProtocol(Protocol):
    """ultralytics.YOLOインスタンスが提供する学習・エクスポート呼び出し契約。"""

    def train(self, **kwargs: object) -> object:
        """YOLOモデルの転移学習を実行する。"""
        ...

    def export(self, **kwargs: object) -> object:
        """学習済み重みを指定形式へエクスポートし出力パスを返す。"""
        ...


class UltralyticsFactoryProtocol(Protocol):
    """ultralytics.YOLOコンストラクタの呼び出し契約。"""

    def __call__(self, model_path: str) -> UltralyticsModelProtocol:
        """指定重みからYOLOモデルインスタンスを生成する。"""
        ...


class UltralyticsYoloEngine:
    """ultralytics.YOLOを呼び出して学習およびONNX変換を行う本番用エンジンクラス。

    目的:
        ColabまたはローカルGPU環境でUltralyticsの学習・変換APIを実行し、
        期待する成果物ファイルの生成を確認して呼び出し元へ返す。
    """

    def __init__(self, verbose: bool = True, module_name: str = "ultralytics") -> None:
        if not isinstance(verbose, bool):
            raise ValueError(f"verboseは真偽値である必要がある: {verbose!r}")
        if not isinstance(module_name, str) or not module_name.strip():
            raise ValueError(f"module_nameは非空文字列である必要がある: {module_name!r}")
        self._verbose = verbose
        self._module_name = module_name

    def resolve_yolo_factory(self) -> UltralyticsFactoryProtocol:
        """実行環境に導入された指定モジュールからcallableなYOLOファクトリを取得する。"""
        try:
            module = importlib.import_module(self._module_name)
        except ImportError as exc:
            raise RuntimeError(
                f"{self._module_name}が未インストールである。`pip install ultralytics onnx onnxslim` を実行する必要がある。"
            ) from exc
        yolo_attr: object = getattr(module, "YOLO", None)
        if not callable(yolo_attr):
            raise RuntimeError(
                f"モジュール {self._module_name} に呼び出し可能なYOLOクラスが存在しない"
            )
        return cast(UltralyticsFactoryProtocol, yolo_attr)

    def train(self, config: TrainingConfig) -> Path:
        """TrainingConfigに従いYOLOモデルを転移学習し、best.ptのパスを返す。"""
        yolo_factory = self.resolve_yolo_factory()
        model = yolo_factory(config.base_weights)
        kwargs = config.to_ultralytics_kwargs()
        kwargs["verbose"] = self._verbose
        model.train(**kwargs)

        best_weights = config.expected_best_weights()
        if not best_weights.is_file():
            raise FileNotFoundError(
                f"学習完了後に期待する重みファイルが生成されていない: {best_weights}"
            )
        return best_weights

    def export_onnx(self, config: OnnxExportConfig) -> Path:
        """OnnxExportConfigに従いONNXファイルへ変換し、指定出力先へ配置して返す。"""
        yolo_factory = self.resolve_yolo_factory()
        model = yolo_factory(str(config.weights_path))
        exported_raw = model.export(**config.to_ultralytics_kwargs())
        exported_path = Path(str(exported_raw)).resolve()
        if not exported_path.is_file():
            raise FileNotFoundError(
                f"ONNX変換完了後に出力ファイルが存在しない: {exported_path}"
            )

        config.output_onnx_path.parent.mkdir(parents=True, exist_ok=True)
        destination = config.output_onnx_path.resolve()
        if exported_path != destination:
            shutil.copy2(exported_path, destination)
        return config.output_onnx_path
