"""YOLOモデルの学習およびONNX変換を担う実行エンジンの役割定義モジュール。"""

from __future__ import annotations

from pathlib import Path
from typing import Protocol

from mahjong_yolo.onnx_export_config import OnnxExportConfig
from mahjong_yolo.training_config import TrainingConfig


class YoloEngine(Protocol):
    """YOLOの学習とONNX変換を実行する外部ランタイム境界の役割インタフェース。

    目的:
        Ultralytics実装とテスト用検証実装を共通契約で切り替え可能にし、
        GPU非搭載環境でもパイプライン全体の動作を自動検証できるようにする。
    """

    def train(self, config: TrainingConfig) -> Path:
        """学習設定に従ってモデルを学習し、生成されたbest.ptのパスを返す。"""
        ...

    def export_onnx(self, config: OnnxExportConfig) -> Path:
        """学習済み重みをONNX形式へ変換して指定先へ配置し、出力パスを返す。"""
        ...
