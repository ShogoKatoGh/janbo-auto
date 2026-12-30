"""麻雀牌YOLO学習・ONNX変換パイプラインのCLI起動入口モジュール。"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from mahjong_yolo.onnx_export_config import OnnxExportConfig
from mahjong_yolo.pipeline_program import MahjongYoloPipelineProgram
from mahjong_yolo.source_dataset import SourceDataset
from mahjong_yolo.training_config import TrainingConfig
from mahjong_yolo.ultralytics_yolo_engine import UltralyticsYoloEngine
from mahjong_yolo.yolo_engine import YoloEngine
from mahjong_yolo.yolo_yaml_file import YoloYamlFile


class MahjongYoloCli:
    """CLIコマンド引数を受け取りMahjongYoloPipelineProgramへ委譲するアプリケーションクラス。

    目的:
        prepare・train・export・fullの4コマンドを統一した引数仕様で提供し、
        Google Colabおよびローカルシェルから同一手順で実行できるようにする。
    """

    def __init__(self, engine: YoloEngine) -> None:
        self._program = MahjongYoloPipelineProgram(engine)
        parser = argparse.ArgumentParser(
            prog="python -m mahjong_yolo",
            description="リーチ麻雀38クラス牌検出モデルのYOLOデータセット整備・学習・ONNX変換CLI",
        )
        subparsers = parser.add_subparsers(dest="command", required=True)

        prepare_cmd = subparsers.add_parser("prepare", help="外部YOLOデータセットを統一38クラスへ変換・統合する")
        prepare_cmd.add_argument(
            "--source",
            action="append",
            required=True,
            help="変換元データセット（形式: TAG=PATH/TO/data.yaml、複数指定可）",
        )
        prepare_cmd.add_argument("--output-dir", type=Path, required=True, help="統合済みデータセットの出力先")
        prepare_cmd.add_argument(
            "--ignore-label",
            action="append",
            default=[],
            help="除外するラベル名（例: UNKNOWN、複数指定可）",
        )
        prepare_cmd.add_argument(
            "--override",
            action="append",
            default=[],
            help="独自ラベルから統一牌コードへの変換指定（形式: RAW_LABEL=CODE、複数指定可）",
        )

        train_cmd = subparsers.add_parser("train", help="統一38クラスデータセットでYOLOモデルを転移学習する")
        train_cmd.add_argument("--data-yaml", type=Path, required=True, help="統一済みdata.yamlのパス")
        train_cmd.add_argument("--base-weights", default="yolo11n.pt", help="事前学習済み重み（既定: yolo11n.pt）")
        train_cmd.add_argument("--epochs", type=int, default=100, help="学習エポック数（既定: 100）")
        train_cmd.add_argument("--imgsz", type=int, default=640, help="入力画像サイズ（既定: 640）")
        train_cmd.add_argument("--batch", type=int, default=16, help="バッチサイズ（既定: 16）")
        train_cmd.add_argument("--hsv-h", type=float, default=0.005, help="色相拡張幅（既定: 0.005）")
        train_cmd.add_argument("--project-dir", type=Path, default=Path("ml/runs"), help="学習結果出力先")
        train_cmd.add_argument("--run-name", default="mahjong_38cls", help="学習実行名")
        train_cmd.add_argument("--device", default="auto", help="使用デバイス（auto / 0 / cpu 等）")

        export_cmd = subparsers.add_parser("export", help="学習済みbest.ptをブラウザ向けONNXとclasses.jsonへ変換する")
        export_cmd.add_argument("--weights", type=Path, required=True, help="学習済みbest.ptのパス")
        export_cmd.add_argument("--output-onnx", type=Path, required=True, help="出力先.onnxファイルパス")
        export_cmd.add_argument("--output-manifest", type=Path, required=True, help="出力先classes.jsonファイルパス")
        export_cmd.add_argument("--imgsz", type=int, default=640, help="推論入力画像サイズ（既定: 640）")
        export_cmd.add_argument("--opset", type=int, default=12, help="ONNX opsetバージョン（既定: 12）")
        export_cmd.add_argument("--no-simplify", action="store_true", help="onnx-simplifierを無効化する")
        export_cmd.add_argument("--dynamic", action="store_true", help="動的入力サイズを有効化する")

        full_cmd = subparsers.add_parser("full", help="データセット統合・転移学習・ONNX変換を一括実行する")
        full_cmd.add_argument("--source", action="append", required=True, help="変換元（TAG=PATH/TO/data.yaml）")
        full_cmd.add_argument("--dataset-dir", type=Path, required=True, help="統合データセット出力先")
        full_cmd.add_argument("--ignore-label", action="append", default=[], help="除外するラベル名")
        full_cmd.add_argument("--override", action="append", default=[], help="独自ラベル変換（RAW=CODE）")
        full_cmd.add_argument("--base-weights", default="yolo11n.pt", help="事前学習済み重み")
        full_cmd.add_argument("--epochs", type=int, default=100, help="学習エポック数")
        full_cmd.add_argument("--imgsz", type=int, default=640, help="画像サイズ")
        full_cmd.add_argument("--batch", type=int, default=16, help="バッチサイズ")
        full_cmd.add_argument("--hsv-h", type=float, default=0.005, help="色相拡張幅")
        full_cmd.add_argument("--project-dir", type=Path, default=Path("ml/runs"), help="学習結果出力先")
        full_cmd.add_argument("--run-name", default="mahjong_38cls", help="学習実行名")
        full_cmd.add_argument("--device", default="auto", help="使用デバイス")
        full_cmd.add_argument("--output-onnx", type=Path, required=True, help="出力先.onnxパス")
        full_cmd.add_argument("--output-manifest", type=Path, required=True, help="出力先classes.jsonパス")
        full_cmd.add_argument("--opset", type=int, default=12, help="ONNX opsetバージョン")
        self._parser = parser

    def run(self, argv: list[str] | None = None) -> int:
        """CLI引数を解析して対応するパイプライン処理を実行し、結果JSONを標準出力へ出す。"""
        args = self._parser.parse_args(argv)

        if args.command in ("prepare", "full"):
            overrides: dict[str, str] = {}
            for item in args.override:
                if "=" not in item:
                    raise ValueError(f"--overrideは RAW_LABEL=CODE 形式で指定する必要がある: {item!r}")
                raw_key, target_code = item.split("=", 1)
                raw_key = raw_key.strip()
                target_code = target_code.strip()
                if not raw_key or not target_code:
                    raise ValueError(f"--overrideのキーまたは値が空である: {item!r}")
                overrides[raw_key] = target_code

            sources: list[SourceDataset] = []
            for item in args.source:
                if "=" not in item:
                    raise ValueError(f"--sourceは TAG=PATH/TO/data.yaml 形式で指定する必要がある: {item!r}")
                tag, yaml_path = item.split("=", 1)
                tag = tag.strip()
                yaml_path = yaml_path.strip()
                if not tag or not yaml_path:
                    raise ValueError(f"--sourceのタグまたはパスが空である: {item!r}")
                sources.append(
                    SourceDataset(
                        yaml_file=YoloYamlFile(Path(yaml_path)),
                        dataset_tag=tag,
                        ignored_labels=args.ignore_label,
                        label_overrides=overrides,
                    )
                )

            if args.command == "prepare":
                data_yaml, merged = self._program.prepare_dataset(sources, args.output_dir)
                print(
                    json.dumps(
                        {"dataYaml": str(data_yaml), "summary": merged.build_summary()},
                        ensure_ascii=False,
                        indent=2,
                    )
                )
                return 0

            data_yaml, merged = self._program.prepare_dataset(sources, args.dataset_dir)
            train_config = TrainingConfig(
                data_yaml=data_yaml,
                base_weights=args.base_weights,
                epochs=args.epochs,
                image_size=args.imgsz,
                batch_size=args.batch,
                hsv_h=args.hsv_h,
                project_dir=args.project_dir,
                run_name=args.run_name,
                device=args.device,
            )
            best_weights = self._program.train(train_config)
            export_config = OnnxExportConfig(
                weights_path=best_weights,
                output_onnx_path=args.output_onnx,
                output_manifest_path=args.output_manifest,
                image_size=args.imgsz,
                opset=args.opset,
                simplify=True,
                nms=False,
                dynamic=False,
            )
            onnx_path, manifest_path = self._program.export_onnx(export_config)
            print(
                json.dumps(
                    {
                        "dataYaml": str(data_yaml),
                        "bestWeights": str(best_weights),
                        "onnxPath": str(onnx_path),
                        "manifestPath": str(manifest_path),
                        "summary": merged.build_summary(),
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
            return 0

        if args.command == "train":
            config = TrainingConfig(
                data_yaml=args.data_yaml,
                base_weights=args.base_weights,
                epochs=args.epochs,
                image_size=args.imgsz,
                batch_size=args.batch,
                hsv_h=args.hsv_h,
                project_dir=args.project_dir,
                run_name=args.run_name,
                device=args.device,
            )
            best_weights = self._program.train(config)
            print(json.dumps({"bestWeights": str(best_weights)}, ensure_ascii=False, indent=2))
            return 0

        export_config = OnnxExportConfig(
            weights_path=args.weights,
            output_onnx_path=args.output_onnx,
            output_manifest_path=args.output_manifest,
            image_size=args.imgsz,
            opset=args.opset,
            simplify=not args.no_simplify,
            nms=False,
            dynamic=args.dynamic,
        )
        onnx_path, manifest_path = self._program.export_onnx(export_config)
        print(
            json.dumps(
                {"onnxPath": str(onnx_path), "manifestPath": str(manifest_path)},
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0


def main(argv: list[str] | None = None) -> int:
    """CLIの起動入口関数。引数処理をMahjongYoloCliへ即委譲する。"""
    return MahjongYoloCli(UltralyticsYoloEngine()).run(argv)


if __name__ == "__main__":
    sys.exit(main())
