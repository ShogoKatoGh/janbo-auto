"""麻雀牌YOLOデータセット整備・学習・ONNX出力を統括するプログラムクラスモジュール。"""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path

from mahjong_yolo.labeled_sample_list import LabeledSampleList
from mahjong_yolo.onnx_export_config import OnnxExportConfig
from mahjong_yolo.source_dataset import SourceDataset
from mahjong_yolo.training_config import TrainingConfig
from mahjong_yolo.yolo_engine import YoloEngine


class MahjongYoloPipelineProgram:
    """公開データセットの38クラス統合、転移学習、およびブラウザ用ONNX変換を制御するクラス。

    目的:
        CLIおよびGoogle Colabノートブックから同一の処理順序と整合性検証を実行し、
        データ整備から成果物出力までの再現性を保つ。
    """

    def __init__(self, engine: YoloEngine) -> None:
        self._engine = engine

    def prepare_dataset(
        self,
        sources: Iterable[SourceDataset],
        output_root: Path,
    ) -> tuple[Path, LabeledSampleList]:
        """複数の外部YOLOデータセットを統一38クラスへ変換・統合して書き出す。"""
        merged = LabeledSampleList(())
        source_count = 0
        for source in sources:
            if not isinstance(source, SourceDataset):
                raise ValueError(f"入力ソースはSourceDatasetである必要がある: {source!r}")
            source_count += 1
            merged = merged.merge(source.load_samples())
        if source_count == 0:
            raise ValueError("データセットソースを1件以上指定する必要がある")
        data_yaml = merged.export_dataset(output_root)
        return data_yaml, merged

    def train(self, config: TrainingConfig) -> Path:
        """検証済みのTrainingConfigでYOLO転移学習を実行し、best.ptのパスを返す。"""
        if not isinstance(config, TrainingConfig):
            raise ValueError(f"configはTrainingConfigである必要がある: {config!r}")
        return self._engine.train(config)

    def export_onnx(self, config: OnnxExportConfig) -> tuple[Path, Path]:
        """学習済み重みをONNX変換し、ブラウザ推論用マニフェストJSONも出力して双方のパスを返す。"""
        if not isinstance(config, OnnxExportConfig):
            raise ValueError(f"configはOnnxExportConfigである必要がある: {config!r}")
        onnx_path = self._engine.export_onnx(config)
        manifest_path = config.write_browser_manifest()
        return onnx_path, manifest_path
