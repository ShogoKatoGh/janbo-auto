"""リーチ麻雀の検出対象牌38種を表す区分定義モジュール。"""

from __future__ import annotations

from enum import Enum

from mahjong_yolo.tile_label import TileLabel


class TileClass(Enum):
    """リーチ麻雀の通常牌34種、赤ドラ3種、裏牌1種の計38クラスを定義する区分クラス。

    目的:
        雀簿Autoの牌コード体系とYOLOの数値クラスID、および外部公開データセットの
        表記ゆれ変換を一箇所に集約し、学習とブラウザ推論のクラス対応を一致させる。
    """

    MAN_1 = (0, "1m", "一萬", ("1m", "1man", "m1", "man1"))
    MAN_2 = (1, "2m", "二萬", ("2m", "2man", "m2", "man2"))
    MAN_3 = (2, "3m", "三萬", ("3m", "3man", "m3", "man3"))
    MAN_4 = (3, "4m", "四萬", ("4m", "4man", "m4", "man4"))
    MAN_5 = (4, "5m", "五萬", ("5m", "5man", "m5", "man5"))
    MAN_6 = (5, "6m", "六萬", ("6m", "6man", "m6", "man6"))
    MAN_7 = (6, "7m", "七萬", ("7m", "7man", "m7", "man7"))
    MAN_8 = (7, "8m", "八萬", ("8m", "8man", "m8", "man8"))
    MAN_9 = (8, "9m", "九萬", ("9m", "9man", "m9", "man9"))
    MAN_RED_5 = (9, "0m", "赤五萬", ("0m", "5mr", "5m_red", "red_5m", "r5m", "m5_dora", "aka5m", "0man"))
    PIN_1 = (10, "1p", "一筒", ("1p", "1pin", "p1", "pin1"))
    PIN_2 = (11, "2p", "二筒", ("2p", "2pin", "p2", "pin2"))
    PIN_3 = (12, "3p", "三筒", ("3p", "3pin", "p3", "pin3"))
    PIN_4 = (13, "4p", "四筒", ("4p", "4pin", "p4", "pin4"))
    PIN_5 = (14, "5p", "五筒", ("5p", "5pin", "p5", "pin5"))
    PIN_6 = (15, "6p", "六筒", ("6p", "6pin", "p6", "pin6"))
    PIN_7 = (16, "7p", "七筒", ("7p", "7pin", "p7", "pin7"))
    PIN_8 = (17, "8p", "八筒", ("8p", "8pin", "p8", "pin8"))
    PIN_9 = (18, "9p", "九筒", ("9p", "9pin", "p9", "pin9"))
    PIN_RED_5 = (19, "0p", "赤五筒", ("0p", "5pr", "5p_red", "red_5p", "r5p", "p5_dora", "aka5p", "0pin"))
    SOU_1 = (20, "1s", "一索", ("1s", "1sou", "s1", "sou1"))
    SOU_2 = (21, "2s", "二索", ("2s", "2sou", "s2", "sou2"))
    SOU_3 = (22, "3s", "三索", ("3s", "3sou", "s3", "sou3"))
    SOU_4 = (23, "4s", "四索", ("4s", "4sou", "s4", "sou4"))
    SOU_5 = (24, "5s", "五索", ("5s", "5sou", "s5", "sou5"))
    SOU_6 = (25, "6s", "六索", ("6s", "6sou", "s6", "sou6"))
    SOU_7 = (26, "7s", "七索", ("7s", "7sou", "s7", "sou7"))
    SOU_8 = (27, "8s", "八索", ("8s", "8sou", "s8", "sou8"))
    SOU_9 = (28, "9s", "九索", ("9s", "9sou", "s9", "sou9"))
    SOU_RED_5 = (29, "0s", "赤五索", ("0s", "5sr", "5s_red", "red_5s", "r5s", "s5_dora", "aka5s", "0sou"))
    WIND_EAST = (30, "1z", "東", ("1z", "east", "ton", "z1", "dong"))
    WIND_SOUTH = (31, "2z", "南", ("2z", "south", "nan", "z2"))
    WIND_WEST = (32, "3z", "西", ("3z", "west", "shaa", "sha", "z3", "xi"))
    WIND_NORTH = (33, "4z", "北", ("4z", "north", "pei", "pe", "z4", "bei"))
    DRAGON_WHITE = (34, "5z", "白", ("5z", "white", "haku", "z5", "bai"))
    DRAGON_GREEN = (35, "6z", "發", ("6z", "green", "hatsu", "z6", "fa"))
    DRAGON_RED = (36, "7z", "中", ("7z", "red", "chun", "z7", "zhong"))
    BACK = (37, "back", "裏牌", ("back", "tile_back", "back_tile", "0z", "ura"))

    def __init__(
        self,
        class_id: int,
        code: str,
        label: str,
        aliases: tuple[str, ...],
    ) -> None:
        self._class_id = class_id
        self._code = code
        self._label = label
        self._aliases = aliases

    def class_id(self) -> int:
        """YOLO学習およびONNX出力で使用する0始まりの連番クラスIDを返す。"""
        return self._class_id

    def code(self) -> str:
        """アプリおよびdata.yamlで使用する統一牌コードを返す。"""
        return self._code

    def label(self) -> str:
        """人間向けの日本語牌名称を返す。"""
        return self._label

    def is_red_dora(self) -> bool:
        """当該牌が赤ドラ3種（0m・0p・0s）のいずれかであるかを判定する。"""
        return self._code in ("0m", "0p", "0s")

    def matches_label(self, label: TileLabel) -> bool:
        """TileLabelの正規化キーが当該牌の標準コードまたは別名に一致するか判定する。"""
        return label.normalized() in self._aliases

    def to_manifest_entry(self) -> dict[str, object]:
        """ブラウザ推論用のclasses.jsonに書き出す1クラス分の定義辞書を返す。"""
        return {
            "id": self._class_id,
            "code": self._code,
            "label": self._label,
            "isRedDora": self.is_red_dora(),
        }

    @classmethod
    def ordered(cls) -> tuple[TileClass, ...]:
        """全38クラスをYOLOクラスID昇順のタプルで返す。"""
        return tuple(sorted(cls, key=lambda item: item.class_id()))

    @classmethod
    def from_id(cls, class_id: int) -> TileClass:
        """0〜37のクラスIDから対応するTileClassを解決する。範囲外は例外を送出する。"""
        if isinstance(class_id, bool) or not isinstance(class_id, int):
            raise ValueError(f"クラスIDは整数である必要がある: {class_id!r}")
        for tile in cls:
            if tile.class_id() == class_id:
                return tile
        raise ValueError(f"未定義のクラスIDである: {class_id}")

    @classmethod
    def resolve(cls, raw_or_label: TileLabel | str) -> TileClass:
        """ラベル表記から統一TileClassを解決する。未知表記は例外を送出する。"""
        tile_label = raw_or_label if isinstance(raw_or_label, TileLabel) else TileLabel(raw_or_label)
        for tile in cls:
            if tile.matches_label(tile_label):
                return tile
        raise ValueError(f"未定義の麻雀牌ラベル表記である: {tile_label.raw!r}")

    @classmethod
    def to_names_yaml_lines(cls) -> tuple[str, ...]:
        """統一data.yamlのnamesセクションへ書き出す行配列をID昇順で生成する。"""
        return tuple(f"  {tile.class_id()}: {tile.code()}" for tile in cls.ordered())
