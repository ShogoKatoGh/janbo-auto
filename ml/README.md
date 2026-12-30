# 麻雀牌38クラス検出モデル（YOLO / ONNX）学習パイプライン

`雀簿Auto` のブラウザ内手牌画像認識（`onnxruntime-web`）で使用する物体検出モデルを学習・変換する Python ツール一式である。

## 1. 公開データセットの候補と選定基準

実物の日本リーチ麻雀牌をスマートフォンで撮影したデータセットを主軸とし、不足しやすい裏牌や赤ドラを必要に応じて追加結合する。ダウンロード時は各データセット公開ページで最新のライセンス条項を必ず確認する。

| 候補 | 公開元・識別子 | 主な特徴とクラス構成 | 想定ライセンス・注意点 |
| :--- | :--- | :--- | :--- |
| 候補A（主データ有力） | Kaggle `shinz114514/mahjong-hand-photos-taken-with-mobile-camera`（関連コード `nikmomo/Mahjong-YOLO`） | スマホカメラで撮影した実物手牌写真で構成される。通常牌34種・赤ドラ3種（`0m`・`0p`・`0s`）・`UNKNOWN` の計38クラスを持つ。 | 関連コードは MIT License。データセット本体の利用条件は Kaggle ページで確認する。裏牌（`back`）は含まれないため暗槓検出時は候補Bや追加撮影と結合する。 |
| 候補B（結合・補完用） | Roboflow Universe `Riichi Mahjong Detection`（`riichimahjongdetection`）等の日本麻雀データセット群 | 日本麻雀の実物牌に YOLO 矩形ラベルが付与されている。データセットにより `0m`/`0p`/`0s` や `back` を含む。 | 多くは CC BY 4.0（帰属表示が必要）。バージョンごとに画像枚数・クラス表記が異なるため `prepare` コマンドで統一38クラスへ変換する。 |
| 対象外（参考） | 雀魂等の画面スクリーンショット向けデータセット・中国麻雀データセット | デジタル描画牌や花牌・季節牌を含み、日本の全自動卓の実物牌や白・赤ドラの見た目と異なる。 | 実物カメラ認識の主データには採用しない。 |

## 2. 統一38クラスの定義

本パイプラインは `mahjong_yolo/tile_class.py` の `TileClass` を唯一の正本とし、全データセットを以下の38クラスへ正規化する。

- `0`〜`8`: `1m`〜`9m`（萬子）、`9`: `0m`（赤五萬）
- `10`〜`18`: `1p`〜`9p`（筒子）、`19`: `0p`（赤五筒）
- `20`〜`28`: `1s`〜`9s`（索子）、`29`: `0s`（赤五索）
- `30`〜`36`: `1z`〜`7z`（東・南・西・北・白・發・中）
- `37`: `back`（裏牌）

外部データセットに `5mr`・`red_5m`・`ton`・`haku` 等の表記ゆれがあっても `TileClass.resolve` で統一IDへ変換する。未知ラベルや範囲外のYOLO座標を検出した場合は暗黙補完せず即例外で停止する。`UNKNOWN` のように除外すべきラベルは `--ignore-label UNKNOWN` で明示指定する。

## 3. Google Colaboratory での実行手順

1. `ml/colab_train_mahjong_yolo.ipynb` を Google Colaboratory で開く。
2. メニューの「ランタイム」→「ランタイムのタイプを変更」で `T4 GPU` を選択する。
3. セル1から順に実行し、Kaggle または Roboflow からデータセットを取得する。
4. セル4で `prepare` を実行し、出力される `dataset_summary.json` の `missingClasses` とクラス別出現件数を確認する。同一出力先へ再実行する場合は旧データ混入を防ぐため既存出力先を削除するか別ディレクトリを指定する。
5. セル5で `YOLOv11n` の転移学習を実行する。赤ドラの色差を維持するため `hsv_h=0.005`・`flipud=0.0` を既定値として適用する。
6. セル6でブラウザ互換の ONNX（`opset=12`、`simplify=True`、`nms=False`）と `classes.json` を出力し、`onnxruntime` のスモーク検証通過後にセル7で端末へダウンロードする。

## 4. ローカルまたはシェルからのCLI実行例

```bash
# 依存パッケージを導入する（学習・ONNX変換を実行する環境のみ）
pip install -r ml/requirements.txt

# 1. 複数データセットを統一38クラスへ正規化・統合する
PYTHONPATH=ml python -m mahjong_yolo prepare \
  --source kaggle=ml/datasets/raw_kaggle/data.yaml \
  --source roboflow=ml/datasets/raw_roboflow/data.yaml \
  --ignore-label UNKNOWN \
  --output-dir ml/datasets/merged_38cls

# 2. YOLOv11n で転移学習を実行する
PYTHONPATH=ml python -m mahjong_yolo train \
  --data-yaml ml/datasets/merged_38cls/data.yaml \
  --base-weights yolo11n.pt \
  --epochs 100 \
  --imgsz 640 \
  --batch 16 \
  --hsv-h 0.005 \
  --project-dir ml/runs \
  --run-name mahjong_38cls_v1

# 3. ブラウザ推論向け ONNX と classes.json を出力する
PYTHONPATH=ml python -m mahjong_yolo export \
  --weights ml/runs/mahjong_38cls_v1/weights/best.pt \
  --output-onnx ml/artifacts/mahjong_tiles_38cls.onnx \
  --output-manifest ml/artifacts/classes.json \
  --imgsz 640 \
  --opset 12
```

## 5. ローカル検証（単体テスト・型検査）

データセット正規化・検証・設定構築・パイプライン制御は Python 標準ライブラリのみで動作する。

```powershell
$env:PYTHONPATH = "ml"
python -m unittest discover -s tests/ml -v
mypy --strict ml/mahjong_yolo tests/ml
```
