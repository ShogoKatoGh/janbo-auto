"""麻雀牌38クラスYOLOデータセット整備・学習・ONNX変換パイプラインの単体テスト。"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path

from mahjong_yolo.__main__ import MahjongYoloCli
from mahjong_yolo.labeled_sample import LabeledSample
from mahjong_yolo.labeled_sample_list import LabeledSampleList
from mahjong_yolo.onnx_export_config import OnnxExportConfig
from mahjong_yolo.pipeline_program import MahjongYoloPipelineProgram
from mahjong_yolo.source_class_map import SourceClassMap
from mahjong_yolo.source_dataset import SourceDataset
from mahjong_yolo.tile_annotation import TileAnnotation
from mahjong_yolo.tile_annotation_list import TileAnnotationList
from mahjong_yolo.tile_class import TileClass
from mahjong_yolo.tile_label import TileLabel
from mahjong_yolo.training_config import TrainingConfig
from mahjong_yolo.ultralytics_yolo_engine import UltralyticsYoloEngine
from mahjong_yolo.yolo_label_file import YoloLabelFile
from mahjong_yolo.yolo_yaml_file import YoloYamlFile


class RecordingYoloEngine:
    """テスト用に学習およびONNX変換の呼び出し引数と生成ファイルを記録する実装クラス。"""

    def __init__(self) -> None:
        self.train_configs: list[TrainingConfig] = []
        self.export_configs: list[OnnxExportConfig] = []

    def train(self, config: TrainingConfig) -> Path:
        """渡されたTrainingConfigを記録し、期待パスにダミーのbest.ptを生成する。"""
        self.train_configs.append(config)
        weights_path = config.expected_best_weights()
        weights_path.parent.mkdir(parents=True, exist_ok=True)
        weights_path.write_bytes(b"fake-pt-weights")
        return weights_path

    def export_onnx(self, config: OnnxExportConfig) -> Path:
        """渡されたOnnxExportConfigを記録し、指定出力先にダミーの.onnxファイルを生成する。"""
        self.export_configs.append(config)
        config.output_onnx_path.parent.mkdir(parents=True, exist_ok=True)
        config.output_onnx_path.write_bytes(b"fake-onnx-model")
        return config.output_onnx_path


class TileClassAndLabelTest(unittest.TestCase):
    """TileLabelとTileClassの38クラス定義、別名解決、および異常値拒否を検証するテスト。"""

    def test_ordered_classes_have_38_contiguous_ids_and_unique_codes(self) -> None:
        ordered = TileClass.ordered()
        self.assertEqual(len(ordered), 38)
        self.assertEqual([tile.class_id() for tile in ordered], list(range(38)))
        codes = [tile.code() for tile in ordered]
        self.assertEqual(len(set(codes)), 38)
        self.assertEqual(ordered[0], TileClass.MAN_1)
        self.assertEqual(ordered[9], TileClass.MAN_RED_5)
        self.assertEqual(ordered[19], TileClass.PIN_RED_5)
        self.assertEqual(ordered[29], TileClass.SOU_RED_5)
        self.assertEqual(ordered[37], TileClass.BACK)

    def test_resolve_supports_standard_codes_and_dataset_aliases(self) -> None:
        self.assertEqual(TileLabel(" Red-5P ").normalized(), "red_5p")
        self.assertEqual(TileClass.resolve("1m"), TileClass.MAN_1)
        self.assertEqual(TileClass.resolve("5mr"), TileClass.MAN_RED_5)
        self.assertEqual(TileClass.resolve(TileLabel("red-5p")), TileClass.PIN_RED_5)
        self.assertEqual(TileClass.resolve("r5s"), TileClass.SOU_RED_5)
        self.assertEqual(TileClass.resolve("Ton"), TileClass.WIND_EAST)
        self.assertEqual(TileClass.resolve("Haku"), TileClass.DRAGON_WHITE)
        self.assertEqual(TileClass.resolve("tile_back"), TileClass.BACK)
        self.assertTrue(TileClass.MAN_RED_5.is_red_dora())
        self.assertFalse(TileClass.MAN_5.is_red_dora())

    def test_from_id_and_resolve_reject_invalid_values(self) -> None:
        with self.assertRaises(ValueError):
            TileClass.from_id(-1)
        with self.assertRaises(ValueError):
            TileClass.from_id(38)
        with self.assertRaises(ValueError):
            TileClass.from_id(True)
        with self.assertRaises(ValueError):
            TileClass.resolve("")
        with self.assertRaises(ValueError):
            TileClass.resolve("UNKNOWN")
        with self.assertRaises(ValueError):
            TileClass.resolve("flower_1")


class TileAnnotationTest(unittest.TestCase):
    """TileAnnotationとTileAnnotationListの座標検証・書式化を検証するテスト。"""

    def test_valid_annotation_formats_yolo_line_and_counts_classes(self) -> None:
        first = TileAnnotation(TileClass.MAN_1, 0.25, 0.5, 0.06, 0.18)
        second = TileAnnotation(TileClass.SOU_RED_5, 0.8, 0.5, 0.18, 0.06)

        self.assertEqual(first.to_yolo_line(), "0 0.250000 0.500000 0.060000 0.180000")
        self.assertEqual(second.to_yolo_line(), "29 0.800000 0.500000 0.180000 0.060000")

        ann_list = TileAnnotationList([first, second])
        self.assertEqual(len(ann_list), 2)
        self.assertEqual(ann_list.count_for(TileClass.MAN_1), 1)
        self.assertEqual(ann_list.count_for(TileClass.BACK), 0)
        self.assertEqual(
            ann_list.to_yolo_text(),
            "0 0.250000 0.500000 0.060000 0.180000\n29 0.800000 0.500000 0.180000 0.060000\n",
        )

    def test_annotation_rejects_out_of_range_or_non_finite_coordinates(self) -> None:
        invalid_cases = [
            (-0.01, 0.5, 0.1, 0.1),
            (1.01, 0.5, 0.1, 0.1),
            (0.5, 0.5, 0.0, 0.1),
            (0.5, 0.5, 0.1, 1.2),
            (float("nan"), 0.5, 0.1, 0.1),
            (0.5, float("inf"), 0.1, 0.1),
        ]
        for cx, cy, w, h in invalid_cases:
            with self.assertRaises(ValueError):
                TileAnnotation(TileClass.PIN_1, cx, cy, w, h)


class YoloYamlAndSourceDatasetTest(unittest.TestCase):
    """data.yaml各種書式、既存出力先拒否、および事前検証を検証するテスト。"""

    def test_pyyaml_unindented_dash_list_and_invalid_inline_names(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            unindented_yaml = root / "unindented.yaml"
            unindented_yaml.write_text(
                "train: images/train\n"
                "val: images/val\n"
                "names:\n"
                "- 1m\n"
                "- 0p\n"
                "- back\n",
                encoding="utf-8",
            )
            class_map = YoloYamlFile(unindented_yaml).read_class_map()
            self.assertEqual(len(class_map), 3)
            self.assertEqual(class_map.resolve_source_id(0), TileClass.MAN_1)
            self.assertEqual(class_map.resolve_source_id(1), TileClass.PIN_RED_5)
            self.assertEqual(class_map.resolve_source_id(2), TileClass.BACK)

            broken_inline_yaml = root / "broken_inline.yaml"
            broken_inline_yaml.write_text(
                "train: images/train\n"
                "val: images/val\n"
                "names: not_a_bracketed_list\n",
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                YoloYamlFile(broken_inline_yaml).read_class_map()

    def test_source_dataset_validates_dataset_tag_and_override_targets_upfront(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            yaml_path = Path(tmp) / "data.yaml"
            yaml_path.write_text("train: images/train\nval: images/val\nnames: ['1m']\n", encoding="utf-8")
            yaml_file = YoloYamlFile(yaml_path)

            with self.assertRaises(ValueError):
                SourceDataset(yaml_file=yaml_file, dataset_tag="../invalid")

            with self.assertRaises(ValueError):
                SourceDataset(
                    yaml_file=yaml_file,
                    dataset_tag="valid_tag",
                    label_overrides={"custom": "invalid_tile_code"},
                )

    def test_prepare_merges_kaggle_and_roboflow_datasets_and_blocks_overwrite(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            # 1. Kaggle形式（images/train + labels/train、マップ形式names、UNKNOWN除外対象あり）
            kaggle_dir = root / "kaggle_ds"
            (kaggle_dir / "images" / "train").mkdir(parents=True)
            (kaggle_dir / "labels" / "train").mkdir(parents=True)
            (kaggle_dir / "images" / "val").mkdir(parents=True)
            (kaggle_dir / "labels" / "val").mkdir(parents=True)
            (kaggle_dir / "images" / "train" / "001.jpg").write_bytes(b"jpg-train")
            (kaggle_dir / "labels" / "train" / "001.txt").write_text(
                "0 0.2 0.5 0.06 0.18\n1 0.3 0.5 0.06 0.18\n2 0.4 0.5 0.05 0.05\n",
                encoding="utf-8",
            )
            (kaggle_dir / "images" / "val" / "002.jpg").write_bytes(b"jpg-val")
            (kaggle_dir / "labels" / "val" / "002.txt").write_text(
                "1 0.5 0.5 0.18 0.06\n",
                encoding="utf-8",
            )
            kaggle_yaml = kaggle_dir / "data.yaml"
            kaggle_yaml.write_text(
                "train: images/train\n"
                "val: images/val\n"
                "names:\n"
                "  0: 1m\n"
                "  1: 0m\n"
                "  2: UNKNOWN\n",
                encoding="utf-8",
            )

            # 2. Roboflow形式（../train/images、インライン配列names、独自別名あり）
            rf_dir = root / "roboflow_ds"
            (rf_dir / "train" / "images").mkdir(parents=True)
            (rf_dir / "train" / "labels").mkdir(parents=True)
            (rf_dir / "valid" / "images").mkdir(parents=True)
            (rf_dir / "valid" / "labels").mkdir(parents=True)
            (rf_dir / "train" / "images" / "001.png").write_bytes(b"png-train")
            (rf_dir / "train" / "labels" / "001.txt").write_text(
                "0 0.2 0.5 0.06 0.18\n1 0.7 0.5 0.16 0.06\n",
                encoding="utf-8",
            )
            (rf_dir / "valid" / "images" / "002.png").write_bytes(b"png-val")
            (rf_dir / "valid" / "labels" / "002.txt").write_text(
                "0 0.5 0.5 0.06 0.18\n",
                encoding="utf-8",
            )
            rf_yaml = rf_dir / "data.yaml"
            rf_yaml.write_text(
                "train: ../train/images\n"
                "val: ../valid/images\n"
                "names: ['custom_ura', 'red_5s']\n",
                encoding="utf-8",
            )

            engine = RecordingYoloEngine()
            program = MahjongYoloPipelineProgram(engine)
            output_dir = root / "merged_38cls"

            data_yaml, merged = program.prepare_dataset(
                sources=[
                    SourceDataset(
                        yaml_file=YoloYamlFile(kaggle_yaml),
                        dataset_tag="kaggle",
                        ignored_labels=("UNKNOWN",),
                    ),
                    SourceDataset(
                        yaml_file=YoloYamlFile(rf_yaml),
                        dataset_tag="roboflow",
                        label_overrides={"custom_ura": "back"},
                    ),
                ],
                output_root=output_dir,
            )

            self.assertEqual(data_yaml, output_dir / "data.yaml")
            self.assertEqual(len(merged), 4)
            self.assertEqual(merged.count_by_split("train"), 2)
            self.assertEqual(merged.count_by_split("val"), 2)
            self.assertEqual(merged.count_for_class(TileClass.MAN_1), 1)
            self.assertEqual(merged.count_for_class(TileClass.MAN_RED_5), 2)
            self.assertEqual(merged.count_for_class(TileClass.SOU_RED_5), 1)
            self.assertEqual(merged.count_for_class(TileClass.BACK), 2)
            self.assertEqual(len(merged.missing_classes()), 34)

            kaggle_train_label = (output_dir / "labels" / "train" / "kaggle__001.txt").read_text(
                encoding="utf-8"
            )
            self.assertEqual(
                kaggle_train_label,
                "0 0.200000 0.500000 0.060000 0.180000\n9 0.300000 0.500000 0.060000 0.180000\n",
            )
            rf_train_label = (output_dir / "labels" / "train" / "roboflow__001.txt").read_text(
                encoding="utf-8"
            )
            self.assertEqual(
                rf_train_label,
                "37 0.200000 0.500000 0.060000 0.180000\n29 0.700000 0.500000 0.160000 0.060000\n",
            )

            # 同一出力先への再出力は旧データ混入防止のためFileExistsErrorで拒否する
            with self.assertRaises(FileExistsError):
                merged.export_dataset(output_dir)

            # 書き出されたdata.yaml自身が38クラスで再読込できることを検証する
            exported_class_map = YoloYamlFile(data_yaml).read_class_map()
            self.assertEqual(len(exported_class_map), 38)
            self.assertEqual(exported_class_map.resolve_source_id(37), TileClass.BACK)

            # 学習とONNX変換の一貫フローを検証する
            train_cfg = TrainingConfig(
                data_yaml=data_yaml,
                epochs=50,
                project_dir=root / "runs",
                run_name="test_run",
            )
            kwargs = train_cfg.to_ultralytics_kwargs()
            self.assertEqual(kwargs["hsv_h"], 0.005)
            self.assertEqual(kwargs["flipud"], 0.0)
            self.assertEqual(kwargs["imgsz"], 640)

            best_pt = program.train(train_cfg)
            self.assertTrue(best_pt.is_file())

            export_cfg = OnnxExportConfig(
                weights_path=best_pt,
                output_onnx_path=root / "artifacts" / "mahjong_38cls.onnx",
                output_manifest_path=root / "artifacts" / "classes.json",
            )
            onnx_path, manifest_path = program.export_onnx(export_cfg)
            self.assertTrue(onnx_path.is_file())
            self.assertTrue(manifest_path.is_file())

            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest["schemaVersion"], 1)
            self.assertEqual(manifest["modelFile"], "mahjong_38cls.onnx")
            self.assertEqual(manifest["inputSize"], 640)
            self.assertEqual(manifest["opset"], 12)
            self.assertFalse(manifest["nmsIncluded"])
            self.assertEqual(manifest["classCount"], 38)
            self.assertEqual(manifest["classes"][9]["code"], "0m")
            self.assertTrue(manifest["classes"][9]["isRedDora"])
            self.assertEqual(manifest["classes"][37]["code"], "back")

    def test_unknown_label_and_malformed_line_raise_value_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            label_path = Path(tmp) / "sample.txt"
            label_path.write_text("0 0.5 0.5 0.1 0.1\n", encoding="utf-8")
            unknown_map = SourceClassMap(source_names={0: TileLabel("UNKNOWN")})
            with self.assertRaises(ValueError):
                YoloLabelFile(label_path).read_annotations(unknown_map)

            broken_path = Path(tmp) / "broken.txt"
            broken_path.write_text("0 0.5 0.5 0.1\n", encoding="utf-8")
            valid_map = SourceClassMap(source_names={0: TileLabel("1m")})
            with self.assertRaises(ValueError):
                YoloLabelFile(broken_path).read_annotations(valid_map)

    def test_duplicate_output_stem_and_unsafe_configs_raise_value_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "same.jpg"
            img_path.write_bytes(b"img")
            sample_a = LabeledSample("train", "dup", img_path, TileAnnotationList([]))
            sample_b = LabeledSample("train", "dup", img_path, TileAnnotationList([]))
            with self.assertRaises(ValueError):
                LabeledSampleList([sample_a, sample_b])

            yaml_path = Path(tmp) / "data.yaml"
            yaml_path.write_text("train: images/train\nval: images/val\n", encoding="utf-8")
            pt_path = Path(tmp) / "best.pt"
            pt_path.write_bytes(b"pt")

            with self.assertRaises(ValueError):
                TrainingConfig(data_yaml=yaml_path, hsv_h=0.1)
            with self.assertRaises(ValueError):
                TrainingConfig(data_yaml=yaml_path, image_size=650)
            with self.assertRaises(ValueError):
                OnnxExportConfig(
                    weights_path=pt_path,
                    output_onnx_path=Path(tmp) / "out.onnx",
                    output_manifest_path=Path(tmp) / "classes.json",
                    opset=18,
                )


class UltralyticsYoloEngineTest(unittest.TestCase):
    """UltralyticsYoloEngineの正常系・異常系およびファイル配置処理を検証するテスト。"""

    def test_init_and_missing_module_raise_expected_errors(self) -> None:
        with self.assertRaises(ValueError):
            UltralyticsYoloEngine(module_name="   ")

        engine = UltralyticsYoloEngine(module_name="nonexistent_mahjong_ultralytics_pkg")
        with self.assertRaises(RuntimeError):
            engine.resolve_yolo_factory()

    def test_train_and_export_onnx_with_injected_module(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            yaml_path = root / "data.yaml"
            yaml_path.write_text("train: images/train\nval: images/val\n", encoding="utf-8")
            project_dir = root / "runs"
            run_name = "eng_run"
            exported_tmp = root / "generated_by_ultralytics" / "best.onnx"
            dest_onnx = root / "artifacts" / "mahjong_tiles.onnx"
            dest_manifest = root / "artifacts" / "classes.json"

            recorded_train_kwargs: list[dict[str, object]] = []
            recorded_export_kwargs: list[dict[str, object]] = []
            create_best_pt = True
            create_onnx = True

            class FakeYoloModel:
                def __init__(self, model_path: str) -> None:
                    self.model_path = model_path

                def train(self, **kwargs: object) -> object:
                    recorded_train_kwargs.append(kwargs)
                    if create_best_pt:
                        best = project_dir / run_name / "weights" / "best.pt"
                        best.parent.mkdir(parents=True, exist_ok=True)
                        best.write_bytes(b"trained-pt")
                    return None

                def export(self, **kwargs: object) -> object:
                    recorded_export_kwargs.append(kwargs)
                    if create_onnx:
                        exported_tmp.parent.mkdir(parents=True, exist_ok=True)
                        exported_tmp.write_bytes(b"exported-onnx-bytes")
                    return str(exported_tmp)

            fake_module_name = "_fake_ultralytics_test_mod"
            fake_mod = types.ModuleType(fake_module_name)
            setattr(fake_mod, "YOLO", FakeYoloModel)
            sys.modules[fake_module_name] = fake_mod
            try:
                engine = UltralyticsYoloEngine(verbose=False, module_name=fake_module_name)
                train_cfg = TrainingConfig(
                    data_yaml=yaml_path,
                    epochs=3,
                    project_dir=project_dir,
                    run_name=run_name,
                )
                best_pt = engine.train(train_cfg)
                self.assertEqual(best_pt, project_dir / run_name / "weights" / "best.pt")
                self.assertEqual(recorded_train_kwargs[0]["verbose"], False)
                self.assertEqual(recorded_train_kwargs[0]["hsv_h"], 0.005)

                export_cfg = OnnxExportConfig(
                    weights_path=best_pt,
                    output_onnx_path=dest_onnx,
                    output_manifest_path=dest_manifest,
                )
                returned_onnx = engine.export_onnx(export_cfg)
                self.assertEqual(returned_onnx, dest_onnx)
                self.assertEqual(dest_onnx.read_bytes(), b"exported-onnx-bytes")
                self.assertEqual(recorded_export_kwargs[0]["opset"], 12)
                self.assertEqual(recorded_export_kwargs[0]["nms"], False)

                # 生成ファイル不在時は暗黙補完せずFileNotFoundErrorで停止する
                create_best_pt = False
                best_pt.unlink()
                with self.assertRaises(FileNotFoundError):
                    engine.train(train_cfg)

                best_pt.write_bytes(b"restored-pt")
                create_onnx = False
                exported_tmp.unlink()
                with self.assertRaises(FileNotFoundError):
                    engine.export_onnx(export_cfg)
            finally:
                sys.modules.pop(fake_module_name, None)


class CliAndColabNotebookTest(unittest.TestCase):
    """CLI一括実行とColabノートブックの構造妥当性を検証するテスト。"""

    def test_cli_full_command_runs_end_to_end_with_injected_engine(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ds = root / "ds"
            (ds / "images" / "train").mkdir(parents=True)
            (ds / "labels" / "train").mkdir(parents=True)
            (ds / "images" / "val").mkdir(parents=True)
            (ds / "labels" / "val").mkdir(parents=True)
            (ds / "images" / "train" / "a.jpg").write_bytes(b"img")
            (ds / "labels" / "train" / "a.txt").write_text("0 0.5 0.5 0.1 0.2\n", encoding="utf-8")
            (ds / "images" / "val" / "b.jpg").write_bytes(b"img")
            (ds / "labels" / "val" / "b.txt").write_text("0 0.5 0.5 0.1 0.2\n", encoding="utf-8")
            yaml_path = ds / "data.yaml"
            yaml_path.write_text(
                "train: images/train\nval: images/val\nnames:\n  - 1m\n",
                encoding="utf-8",
            )

            engine = RecordingYoloEngine()
            cli = MahjongYoloCli(engine)
            stdout_buf = io.StringIO()
            with contextlib.redirect_stdout(stdout_buf):
                exit_code = cli.run(
                    [
                        "full",
                        "--source",
                        f"sample={yaml_path}",
                        "--dataset-dir",
                        str(root / "merged"),
                        "--epochs",
                        "5",
                        "--project-dir",
                        str(root / "runs"),
                        "--run-name",
                        "cli_run",
                        "--output-onnx",
                        str(root / "out" / "model.onnx"),
                        "--output-manifest",
                        str(root / "out" / "classes.json"),
                    ]
                )
            self.assertEqual(exit_code, 0)
            cli_result = json.loads(stdout_buf.getvalue())
            self.assertEqual(cli_result["summary"]["totalImages"], 2)
            self.assertEqual(len(engine.train_configs), 1)
            self.assertEqual(len(engine.export_configs), 1)
            self.assertTrue((root / "out" / "model.onnx").is_file())
            self.assertTrue((root / "out" / "classes.json").is_file())

    def test_colab_notebook_is_valid_json_and_quotes_pip_specifiers(self) -> None:
        notebook_path = Path(__file__).resolve().parents[2] / "ml" / "colab_train_mahjong_yolo.ipynb"
        payload = json.loads(notebook_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["nbformat"], 4)
        self.assertGreaterEqual(len(payload["cells"]), 7)
        joined = "\n".join("".join(cell["source"]) for cell in payload["cells"])
        self.assertIn('"ultralytics>=8.3.0"', joined)
        self.assertIn('"onnx>=1.16.0"', joined)
        self.assertIn('"onnxslim>=0.1.34"', joined)
        self.assertIn('"onnxruntime>=1.18.0"', joined)
        self.assertIn("mahjong_yolo", joined)
        self.assertIn("--opset", joined)
        self.assertIn("--hsv-h", joined)


if __name__ == "__main__":
    unittest.main()
