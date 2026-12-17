"""SPICE ネットリストからゲートアレイ利用素子を抽出する。"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from string import ascii_lowercase, ascii_uppercase

from server.fab import get_primitive_by_subckt

# SPICE プリアンブル内のラッパーが使う予約インスタンス名。
_INTERNAL_BASE_REF = "_BC"
_NET_CASE_TRANSLATION = str.maketrans(ascii_uppercase, ascii_lowercase)
_BULK_PINS = {
    "NMOS": ("VSS",),
    "MOSCAP": ("VSS",),
    "PMOS": ("VDD",),
    "Z__GABASECELL": ("VDD", "VSS"),
}
_BULK_DEFAULTS = {"VDD": "VDD", "VSS": "0"}
_RAIL_KEYS = {"g:0", "g:VSS", "g:VDD"}


@dataclass(frozen=True)
class GaInstance:
    ref: str
    subckt: str
    """external pin name → schematic net name"""
    nets: dict[str, str]


@dataclass(frozen=True)
class GaBulkConnection:
    line_index: int
    token_index: int
    instance: GaInstance
    pin: str
    default_net: str
    wired: bool

    @property
    def net(self) -> str:
        return self.instance.nets[self.pin]


def global_net_key(name: str) -> str:
    """SPICE のネット名を大文字・小文字を区別せずに照合する。"""
    normalized = name.translate(_NET_CASE_TRANSLATION)
    if normalized in ("vdd", "vss"):
        normalized = normalized.upper()
    return f"g:{normalized}"


def _external_pin_names(primitive: dict) -> list[str]:
    return [p["name"] for p in primitive.get("externalPins", [])]


def _strip_comment(raw: str) -> str:
    return raw.split("*", 1)[0].strip()


def _top_level_elements(
    lines: Iterable[str], *, skip_title: bool = False
) -> Iterator[tuple[int, list[str]]]:
    subckt_depth = 0
    in_control = False

    for index, raw in enumerate(lines):
        if skip_title and index == 0:
            continue
        tokens = _strip_comment(raw).split()
        if not tokens:
            continue
        directive = tokens[0].lower()
        if directive == ".control":
            in_control = True
        elif directive == ".endc":
            in_control = False
        if in_control:
            continue
        if directive == ".subckt":
            subckt_depth += 1
            continue
        if directive == ".ends":
            subckt_depth = max(0, subckt_depth - 1)
            continue
        if directive == ".end":
            break
        if directive.startswith(".") or subckt_depth > 0:
            continue
        yield index, tokens


def io_pad_lines(netlist: str) -> Iterator[tuple[str, list[str]]]:
    for raw in netlist.splitlines():
        line = raw.lstrip().removeprefix("*").split()
        if len(line) >= 4 and line[0].upper() == "GA_IO":
            yield raw, line


def _top_level_net_uses(elements: Iterable[list[str]]) -> Counter[str]:
    """トップレベルの部品端子で使われるネットを数える。"""
    uses: Counter[str] = Counter()
    for tokens in elements:
        element = tokens[0][0].upper()
        if element == "X":
            nets = tokens[1:-1]
        else:
            pin_count = {"E": 4, "G": 4, "J": 3, "M": 4, "Q": 3, "S": 4, "T": 4}.get(element, 2)
            nets = tokens[1 : 1 + pin_count]
        uses.update(global_net_key(net) for net in nets)
    return uses


def _parse_ga_instance(tokens: list[str]) -> GaInstance | None:
    if not tokens[0].upper().startswith("X"):
        return None
    ref = tokens[0][1:]
    subckt = tokens[-1].upper()
    if ref.upper() == _INTERNAL_BASE_REF and subckt == "Z__GABASECELL":
        return None
    primitive = get_primitive_by_subckt(subckt)
    if primitive is None or int(primitive.get("gateCount", 0)) < 1:
        return None
    pin_names = _external_pin_names(primitive)
    net_tokens = tokens[1:-1]
    if len(net_tokens) != len(pin_names):
        return None
    return GaInstance(ref=ref, subckt=subckt, nets=dict(zip(pin_names, net_tokens)))


def parse_ga_instances(netlist: str) -> list[GaInstance]:
    """トップレベルの X インスタンスのみ抽出（.SUBCKT 定義内は無視）。"""
    return [
        instance
        for _, tokens in _top_level_elements(netlist.splitlines())
        if (instance := _parse_ga_instance(tokens)) is not None
    ]


def current_probe_layout_nets(netlist: str) -> dict[str, str]:
    """電流測定ブロックの両端を、レイアウト上で同じネット名にする。"""
    lines = netlist.splitlines()
    probes = {
        parts[1].upper()
        for line in lines
        if line.lstrip().startswith("*")
        and len(parts := line.lstrip()[1:].split()) == 3
        and parts[0].upper() == "GA_CURRENT_PROBE"
    }
    if not probes:
        return {}

    parent: dict[str, str] = {}

    def find(net: str) -> str:
        parent.setdefault(net, net)
        while parent[net] != net:
            parent[net] = parent[parent[net]]
            net = parent[net]
        return net

    for _, tokens in _top_level_elements(lines):
        name = tokens[0].upper()
        if name not in probes:
            continue
        if not name.startswith("V") or [token.lower() for token in tokens[3:]] not in (["0"], ["dc", "0"]):
            raise RuntimeError(f"Current probe {tokens[0]} must be a 0 V voltage source.")
        a, b = (find(global_net_key(net)) for net in tokens[1:3])
        if a == b:
            raise RuntimeError(f"Both terminals of current probe {tokens[0]} are already connected.")
        parent[b] = a
        probes.remove(name)
    if probes:
        raise RuntimeError("Missing current probe voltage source: " + ", ".join(sorted(probes)))

    groups: dict[str, list[str]] = {}
    for net in parent:
        groups.setdefault(find(net), []).append(net)
    aliases: dict[str, str] = {}
    for nets in groups.values():
        has_vdd = "g:VDD" in nets
        has_ground = "g:0" in nets or "g:VSS" in nets
        if has_vdd and has_ground:
            raise RuntimeError("A current probe joins VDD and GND in the layout.")
        name = "VDD" if has_vdd else "0" if has_ground else nets[0][2:]
        aliases.update((net, name) for net in nets)
    return aliases


def ga_bulk_connections(netlist: str, *, skip_title: bool = False) -> Iterator[GaBulkConnection]:
    """単体素子とベースセルのバルク端子が配線されているかを調べる。"""
    lines = netlist.splitlines()
    elements = list(_top_level_elements(lines, skip_title=skip_title))
    candidates = [
        (index, instance)
        for index, tokens in elements
        if tokens[-1].upper() in _BULK_PINS
        and (instance := _parse_ga_instance(tokens)) is not None
    ]
    if not candidates:
        return

    uses = _top_level_net_uses(tokens for _, tokens in elements)
    explicit_nets = _RAIL_KEYS | {global_net_key(tokens[3]) for _, tokens in io_pad_lines(netlist)}
    wired_pins: set[str] = set()
    parallel_bulks: dict[tuple[str, str], int] = {}
    candidates_by_name = {f"X{instance.ref.upper()}": instance for _, instance in candidates}
    for line in lines:
        comment = line.lstrip()
        if comment.startswith("*"):
            tokens = comment[1:].upper().split()
            if tokens and tokens[0] == "GA_WIRED_BULK":
                wired_pins.update(tokens[1:])
            if len(tokens) >= 4 and tokens[0] == "GA_PARALLEL":
                _, open_pins, *names = tokens
                first = candidates_by_name.get(names[0])
                if first is None or len(set(names)) != len(names):
                    continue
                if not all(
                    (copy := candidates_by_name.get(name)) is not None
                    and copy.subckt == first.subckt and copy.nets == first.nets
                    for name in names
                ):
                    continue
                for name in names:
                    for pin in open_pins.split(","):
                        parallel_bulks[(name[1:], pin)] = len(names)
            continue
        tokens = _strip_comment(line).split()
        if tokens and tokens[0].lower() == ".global":
            explicit_nets.update(global_net_key(net) for net in tokens[1:])
    for index, instance in candidates:
        ref = instance.ref.upper()
        for token_index, (pin, net) in enumerate(instance.nets.items(), start=1):
            if pin not in _BULK_PINS[instance.subckt]:
                continue
            key = global_net_key(net)
            # 同じ未配線バルクが並列の個数だけ出現しても、外部配線として扱わない。
            wired = (
                uses[key] > parallel_bulks.get((ref, pin), 1)
                or key in explicit_nets
                or ref in wired_pins
                or f"{ref}:{pin}" in wired_pins
            )
            yield GaBulkConnection(index, token_index, instance, pin, _BULK_DEFAULTS[pin], wired)


def fill_open_bulk_connections(netlist: str) -> str:
    """ngspice に渡すネットリストの未配線バルクだけ固定レールに補う。"""
    lines = netlist.splitlines(keepends=True)
    for bulk in ga_bulk_connections(netlist, skip_title=True):
        if bulk.wired:
            continue
        line = lines[bulk.line_index]
        fields = list(re.finditer(r"\S+", line.split("*", 1)[0]))
        start, end = fields[bulk.token_index].span()
        lines[bulk.line_index] = line[:start] + bulk.default_net + line[end:]
    return "".join(lines)
