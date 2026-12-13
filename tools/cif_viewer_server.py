#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""SNote standalone external CIF -> HTML 3D crystal structure viewer server.

Zero external pip dependencies (Python 3 standard library only).
Supports:
- General triclinic CIF parsing, symmetry expansion, and covalent bond detection
- Serving interactive HTML5 3D Web/Canvas crystal viewer on http://127.0.0.1:<port>
- Auto-discovering .cif files in --vault and uploading/pasting custom CIF files
- Exporting a completely self-contained offline .html file (CIF -> HTML)
"""
import argparse
import ast
import json
import math
import operator
import os
import re
import shlex
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# CPK element colors and covalent radii (Angstrom)
ELEMENTS = {
    "H": ("#f8fafc", 0.31),
    "He": ("#d9ffff", 0.28),
    "Li": ("#cc80ff", 1.28),
    "Be": ("#c2ff00", 0.96),
    "B": ("#ffb5b5", 0.84),
    "C": ("#334155", 0.76),
    "N": ("#3b82f6", 0.71),
    "O": ("#ef4444", 0.66),
    "F": ("#90e050", 0.57),
    "Na": ("#ab5cf2", 1.66),
    "Mg": ("#8aff00", 1.41),
    "Al": ("#bfa6a6", 1.21),
    "Si": ("#d97706", 1.11),
    "P": ("#f97316", 1.07),
    "S": ("#eab308", 1.05),
    "Cl": ("#22c55e", 1.02),
    "K": ("#8f40d4", 2.03),
    "Ca": ("#3dff00", 1.76),
    "Ti": ("#64748b", 1.60),
    "V": ("#a6a6ab", 1.53),
    "Cr": ("#8a99c7", 1.39),
    "Mn": ("#9c7ac7", 1.39),
    "Fe": ("#e06633", 1.32),
    "Co": ("#f090a0", 1.26),
    "Ni": ("#50d050", 1.24),
    "Cu": ("#c88033", 1.32),
    "Zn": ("#7d80b0", 1.22),
    "Ga": ("#c28f8f", 1.22),
    "Ge": ("#668f8f", 1.20),
    "As": ("#bd80e3", 1.19),
    "Se": ("#ffa100", 1.20),
    "Br": ("#a62929", 1.20),
    "Sr": ("#00ff00", 1.95),
    "Zr": ("#94e0e0", 1.75),
    "Ba": ("#16a34a", 2.15),
    "Au": ("#ffd123", 1.36),
    "Pb": ("#575961", 1.46),
}

BUILTIN_CIFS = {
    "builtin:Si": {
        "title": "Si 金刚石立方 (Fd-3m)",
        "cif": """data_Si_diamond
_chemical_formula_sum 'Si'
_cell_length_a 5.4309
_cell_length_b 5.4309
_cell_length_c 5.4309
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'F d -3 m'
loop_
_symmetry_equiv_pos_as_xyz
'x, y, z'
'x, y+1/2, z+1/2'
'x+1/2, y, z+1/2'
'x+1/2, y+1/2, z'
'-x+1/4, -y+1/4, -z+1/4'
'-x+1/4, -y+3/4, -z+3/4'
'-x+3/4, -y+1/4, -z+3/4'
'-x+3/4, -y+3/4, -z+1/4'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Si1 Si 0.000 0.000 0.000
""",
    },
    "builtin:NaCl": {
        "title": "NaCl 岩盐结构 (Fm-3m)",
        "cif": """data_NaCl
_chemical_formula_sum 'Na Cl'
_cell_length_a 5.6402
_cell_length_b 5.6402
_cell_length_c 5.6402
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'F m -3 m'
loop_
_symmetry_equiv_pos_as_xyz
'x, y, z'
'x+1/2, y+1/2, z'
'x+1/2, y, z+1/2'
'x, y+1/2, z+1/2'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Na1 Na 0.0 0.0 0.0
Cl1 Cl 0.5 0.0 0.0
""",
    },
    "builtin:BaTiO3": {
        "title": "BaTiO3 铁电钙钛矿 (P4mm)",
        "cif": """data_BaTiO3
_chemical_formula_sum 'Ba Ti O3'
_cell_length_a 3.994
_cell_length_b 3.994
_cell_length_c 4.038
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'P 4 m m'
loop_
_symmetry_equiv_pos_as_xyz
'x, y, z'
'-x, -y, z'
'-y, x, z'
'y, -x, z'
'-x, y, z'
'x, -y, z'
'-y, -x, z'
'y, x, z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Ba1 Ba 0.000 0.000 0.000
Ti1 Ti 0.500 0.500 0.520
O1 O 0.500 0.500 0.025
O2 O 0.500 0.000 0.488
""",
    },
}

_BIN_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
}
_UNARY_OPS = {
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}


def safe_eval_sym_expr(expr: str, x: float, y: float, z: float) -> float:
    """Safely evaluate a crystallographic symmetry coordinate expression."""
    tree = ast.parse(expr.strip(), mode="eval")
    variables = {"x": x, "y": y, "z": z}

    def _eval(node: ast.AST) -> float:
        if isinstance(node, ast.Expression):
            return _eval(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.Name) and node.id.lower() in variables:
            return variables[node.id.lower()]
        if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY_OPS:
            return _UNARY_OPS[type(node.op)](_eval(node.operand))
        if isinstance(node, ast.BinOp) and type(node.op) in _BIN_OPS:
            return _BIN_OPS[type(node.op)](_eval(node.left), _eval(node.right))
        raise ValueError(f"Unsupported symmetry expression: {expr}")

    return _eval(tree)


def _strip_cif_number(raw: str, default: float = 0.0) -> float:
    cleaned = re.sub(r"\([^)]*\)", "", str(raw).strip())
    if cleaned in ("", ".", "?"):
        return default
    return float(cleaned)


def _clean_element(symbol: str) -> str:
    m = re.match(r"^([A-Za-z]{1,2})", symbol.strip())
    if not m:
        return "Si"
    raw = m.group(1)
    if len(raw) == 2:
        cand = raw[0].upper() + raw[1].lower()
        if cand in ELEMENTS:
            return cand
    return raw[0].upper()


def _tokenize_cif(text: str):
    """Tokenize CIF text supporting comments, single/double quotes, and semicolon blocks."""
    tokens = []
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith(";"):
            block = [line[1:]]
            i += 1
            while i < len(lines) and not lines[i].startswith(";"):
                block.append(lines[i])
                i += 1
            tokens.append("\n".join(block).strip())
            i += 1
            continue
        # Strip inline # comments outside quotes
        stripped_parts = []
        in_sq = False
        in_dq = False
        for idx, ch in enumerate(line):
            if ch == "'" and not in_dq:
                in_sq = not in_sq
            elif ch == '"' and not in_sq:
                in_dq = not in_dq
            elif ch == "#" and not in_sq and not in_dq:
                if idx == 0 or line[idx - 1].isspace():
                    break
            stripped_parts.append(ch)
        clean_line = "".join(stripped_parts).strip()
        if clean_line:
            lexer = shlex.shlex(clean_line, posix=True)
            lexer.whitespace_split = True
            lexer.quotes = "'\""
            lexer.commenters = ""
            tokens.extend(list(lexer))
        i += 1
    return tokens


def cell_vectors_from_params(
    a: float, b: float, c: float, alpha_deg: float, beta_deg: float, gamma_deg: float
):
    alpha = math.radians(alpha_deg)
    beta = math.radians(beta_deg)
    gamma = math.radians(gamma_deg)
    cos_a = math.cos(alpha)
    cos_b = math.cos(beta)
    cos_g = math.cos(gamma)
    sin_g = max(math.sin(gamma), 1e-6)

    ax, ay, az = a, 0.0, 0.0
    bx, by, bz = b * cos_g, b * sin_g, 0.0
    cx = c * cos_b
    cy = c * (cos_a - cos_b * cos_g) / sin_g
    cz_sq = max(c * c - cx * cx - cy * cy, 1e-8)
    cz = math.sqrt(cz_sq)
    return [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]


def frac_to_cart(fx: float, fy: float, fz: float, vecs):
    a_v, b_v, c_v = vecs
    return [
        fx * a_v[0] + fy * b_v[0] + fz * c_v[0],
        fx * a_v[1] + fy * b_v[1] + fz * c_v[1],
        fx * a_v[2] + fy * b_v[2] + fz * c_v[2],
    ]


def parse_cif_text(cif_text: str, name: str = "Crystal"):
    tokens = _tokenize_cif(cif_text)
    scalar = {}
    loops = []
    idx = 0
    while idx < len(tokens):
        tok = tokens[idx]
        low = tok.lower()
        if low.startswith("data_") and "data_name" not in scalar:
            scalar["data_name"] = tok[5:] or name
            idx += 1
        elif low == "loop_":
            idx += 1
            headers = []
            while idx < len(tokens) and tokens[idx].startswith("_"):
                headers.append(tokens[idx].lower())
                idx += 1
            rows = []
            ncols = len(headers)
            while idx < len(tokens):
                nxt = tokens[idx]
                nxt_low = nxt.lower()
                if nxt_low == "loop_" or nxt.startswith("_") or nxt_low.startswith("data_"):
                    break
                if ncols > 0 and idx + ncols <= len(tokens):
                    rows.append(tokens[idx : idx + ncols])
                    idx += ncols
                else:
                    idx += 1
            loops.append((headers, rows))
        elif tok.startswith("_") and idx + 1 < len(tokens):
            scalar[low] = tokens[idx + 1]
            idx += 2
        else:
            idx += 1

    a = _strip_cif_number(scalar.get("_cell_length_a", "5.0"), 5.0)
    b = _strip_cif_number(scalar.get("_cell_length_b", "5.0"), 5.0)
    c = _strip_cif_number(scalar.get("_cell_length_c", "5.0"), 5.0)
    alpha = _strip_cif_number(scalar.get("_cell_angle_alpha", "90"), 90.0)
    beta = _strip_cif_number(scalar.get("_cell_angle_beta", "90"), 90.0)
    gamma = _strip_cif_number(scalar.get("_cell_angle_gamma", "90"), 90.0)

    sym_ops = []
    asym_atoms = []

    for headers, rows in loops:
        sym_col = next(
            (
                h_i
                for h_i, h in enumerate(headers)
                if h
                in (
                    "_symmetry_equiv_pos_as_xyz",
                    "_space_group_symop_operation_xyz",
                )
            ),
            None,
        )
        if sym_col is not None:
            for row in rows:
                if sym_col < len(row):
                    sym_ops.append(row[sym_col])

        fx_i = headers.index("_atom_site_fract_x") if "_atom_site_fract_x" in headers else None
        fy_i = headers.index("_atom_site_fract_y") if "_atom_site_fract_y" in headers else None
        fz_i = headers.index("_atom_site_fract_z") if "_atom_site_fract_z" in headers else None
        if fx_i is not None and fy_i is not None and fz_i is not None:
            lbl_i = headers.index("_atom_site_label") if "_atom_site_label" in headers else None
            sym_i = (
                headers.index("_atom_site_type_symbol")
                if "_atom_site_type_symbol" in headers
                else lbl_i
            )
            for r_idx, row in enumerate(rows):
                label = row[lbl_i] if lbl_i is not None else f"A{r_idx + 1}"
                raw_el = row[sym_i] if sym_i is not None else label
                el = _clean_element(raw_el)
                fx = _strip_cif_number(row[fx_i], 0.0)
                fy = _strip_cif_number(row[fy_i], 0.0)
                fz = _strip_cif_number(row[fz_i], 0.0)
                asym_atoms.append({"label": label, "element": el, "fx": fx, "fy": fy, "fz": fz})

    if not sym_ops:
        sym_ops = ["x, y, z"]

    expanded = []
    for atom in asym_atoms:
        for op in sym_ops:
            parts = [p.strip() for p in op.split(",")]
            if len(parts) != 3:
                continue
            try:
                nx = safe_eval_sym_expr(parts[0], atom["fx"], atom["fy"], atom["fz"]) % 1.0
                ny = safe_eval_sym_expr(parts[1], atom["fx"], atom["fy"], atom["fz"]) % 1.0
                nz = safe_eval_sym_expr(parts[2], atom["fx"], atom["fy"], atom["fz"]) % 1.0
            except Exception:
                continue

            dup = False
            for existing in expanded:
                dx = abs(nx - existing["fx"])
                dy = abs(ny - existing["fy"])
                dz = abs(nz - existing["fz"])
                dx = min(dx, 1.0 - dx)
                dy = min(dy, 1.0 - dy)
                dz = min(dz, 1.0 - dz)
                if dx < 0.015 and dy < 0.015 and dz < 0.015:
                    dup = True
                    break
            if not dup:
                color, radius = ELEMENTS.get(atom["element"], ("#64748b", 1.25))
                expanded.append(
                    {
                        "label": atom["label"],
                        "element": atom["element"],
                        "fx": round(nx, 6),
                        "fy": round(ny, 6),
                        "fz": round(nz, 6),
                        "color": color,
                        "radius": radius,
                    }
                )

    vecs = cell_vectors_from_params(a, b, c, alpha, beta, gamma)
    for atom in expanded:
        atom["cart"] = [round(v, 5) for v in frac_to_cart(atom["fx"], atom["fy"], atom["fz"], vecs)]

    # Cell volume: a_vec . (b_vec x c_vec)
    av, bv, cv = vecs
    cross = [
        bv[1] * cv[2] - bv[2] * cv[1],
        bv[2] * cv[0] - bv[0] * cv[2],
        bv[0] * cv[1] - bv[1] * cv[0],
    ]
    volume = abs(av[0] * cross[0] + av[1] * cross[1] + av[2] * cross[2])

    space_group = (
        scalar.get("_symmetry_space_group_name_h-m")
        or scalar.get("_space_group_name_h-m_alt")
        or "P 1"
    )
    formula = scalar.get("_chemical_formula_sum") or scalar.get("data_name") or name

    return {
        "name": scalar.get("data_name") or name,
        "formula": formula,
        "spaceGroup": space_group,
        "cell": {
            "a": round(a, 4),
            "b": round(b, 4),
            "c": round(c, 4),
            "alpha": round(alpha, 3),
            "beta": round(beta, 3),
            "gamma": round(gamma, 3),
            "volume": round(volume, 2),
        },
        "vectors": [[round(x, 5) for x in v] for v in vecs],
        "atoms": expanded,
    }


def render_viewer_html(
    initial_structure: dict,
    server_mode: bool = True,
    initial_file: str = "",
) -> str:
    """Render the interactive 3D HTML5 Canvas CIF viewer (works both online & standalone offline)."""
    payload_json = json.dumps(initial_structure, ensure_ascii=False)
    config_json = json.dumps(
        {"serverMode": server_mode, "initialFile": initial_file},
        ensure_ascii=False,
    )
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{initial_structure.get("name", "Crystal")} — CIF 3D Crystal Viewer</title>
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{
    width: 100%; height: 100%; overflow: hidden;
    font-family: "HarmonyOS Sans SC", "Segoe UI", system-ui, sans-serif;
    background: #f6f7f9; color: #0f172a;
  }}
  .app {{ display: flex; flex-direction: column; width: 100%; height: 100%; }}
  .topbar {{
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 8px 14px; background: #ffffff; border-bottom: 1px solid #dfe3eb;
    flex-wrap: wrap;
  }}
  .top-group {{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }}
  .badge {{
    padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700;
    background: #dbeafe; color: #1d4ed8; letter-spacing: 0.04em;
  }}
  select, button {{
    height: 30px; padding: 0 10px; border-radius: 6px; font-size: 12px; font-weight: 600;
    border: 1px solid #d5dbe6; background: #ffffff; color: #0f172a; cursor: pointer;
  }}
  button:hover {{ background: #f1f5f9; }}
  button.active {{ background: #2563eb; border-color: #2563eb; color: #ffffff; }}
  button.primary {{ background: #0f172a; border-color: #0f172a; color: #ffffff; }}
  button.primary:hover {{ background: #1e293b; }}
  .workspace {{ flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 270px; }}
  .stage {{
    position: relative; overflow: hidden;
    background: radial-gradient(circle at 50% 45%, #ffffff 0%, #eef2f7 100%);
    background-image: radial-gradient(rgba(15,23,42,0.08) 1px, transparent 1px);
    background-size: 22px 22px;
  }}
  canvas {{ width: 100%; height: 100%; display: block; cursor: grab; }}
  canvas:active {{ cursor: grabbing; }}
  .hint {{
    position: absolute; left: 14px; bottom: 12px;
    padding: 5px 10px; border-radius: 6px; background: rgba(255,255,255,0.88);
    border: 1px solid #dfe3eb; font-size: 11px; color: #475569;
  }}
  .sidebar {{
    background: #ffffff; border-left: 1px solid #dfe3eb;
    padding: 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px;
  }}
  .panel-title {{
    font-size: 11px; font-weight: 700; letter-spacing: 0.07em; color: #64748b;
    text-transform: uppercase; margin-bottom: 6px;
  }}
  .meta-card {{
    background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px;
    font-size: 12px; line-height: 1.65;
  }}
  .meta-row {{ display: flex; justify-content: space-between; gap: 8px; }}
  .meta-key {{ color: #64748b; }}
  .meta-val {{ font-family: "Consolas", monospace; font-weight: 600; color: #0f172a; }}
  .el-list {{ display: flex; flex-wrap: wrap; gap: 6px; }}
  .el-pill {{
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px;
    border-radius: 6px; border: 1px solid #e2e8f0; background: #ffffff; font-size: 12px; font-weight: 600;
  }}
  .el-dot {{ width: 10px; height: 10px; border-radius: 50%; border: 1px solid rgba(0,0,0,0.2); }}
  .drop-overlay {{
    position: absolute; inset: 14px; border: 2px dashed #2563eb; border-radius: 12px;
    background: rgba(219, 234, 254, 0.72); display: none;
    align-items: center; justify-content: center; font-size: 18px; font-weight: 700; color: #1d4ed8;
  }}
  .drop-overlay.visible {{ display: flex; }}
</style>
</head>
<body>
<div class="app">
  <div class="topbar">
    <div class="top-group">
      <span class="badge">CIF → HTML 3D</span>
      <select id="fileSelect" style="display:none;min-width:190px;"></select>
      <button id="uploadBtn" style="display:none;">打开本地 .cif</button>
      <input id="fileInput" type="file" accept=".cif" style="display:none;" />
    </div>
    <div class="top-group">
      <button data-style="ballstick" class="active">球棍</button>
      <button data-style="spacefill">空间填充</button>
      <button data-style="wireframe">线框</button>
      <button id="supercellBtn">1×1×1 单胞</button>
      <button id="labelsBtn">标签</button>
      <button data-axis="100">[100]</button>
      <button data-axis="010">[010]</button>
      <button data-axis="001">[001]</button>
      <button data-axis="111">[111]</button>
      <button id="exportHtmlBtn" class="primary" style="display:none;">导出独立 HTML</button>
    </div>
  </div>
  <div class="workspace">
    <div class="stage" id="stage">
      <canvas id="canvas"></canvas>
      <div class="drop-overlay" id="dropOverlay">释放 .cif 文件以加载晶体结构</div>
      <div class="hint">左键拖拽旋转 · 滚轮缩放 · Shift+拖拽平移</div>
    </div>
    <aside class="sidebar">
      <div>
        <div class="panel-title">晶体学信息 / CELL</div>
        <div class="meta-card" id="metaCard"></div>
      </div>
      <div>
        <div class="panel-title">元素图例 / ELEMENTS</div>
        <div class="el-list" id="elList"></div>
      </div>
      <div>
        <div class="panel-title">晶胞坐标轴</div>
        <div class="meta-card">
          <div class="meta-row"><span style="color:#dc2626;font-weight:700;">a 轴</span><span class="meta-val" id="axA"></span></div>
          <div class="meta-row"><span style="color:#16a34a;font-weight:700;">b 轴</span><span class="meta-val" id="axB"></span></div>
          <div class="meta-row"><span style="color:#2563eb;font-weight:700;">c 轴</span><span class="meta-val" id="axC"></span></div>
        </div>
      </div>
    </aside>
  </div>
</div>
<script>
const CFG = {config_json};
let structure = {payload_json};
let rawCifText = "";
let renderStyle = "ballstick";
let supercell = 1;
let showLabels = true;
let rotX = 0.42, rotY = -0.58, zoom = 1.0, panX = 0, panY = 0;

const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const stage = document.getElementById("stage");

function buildExpandedScene() {{
  const vecs = structure.vectors;
  const atoms = [];
  const shift = supercell === 2 ? -0.5 : -0.5;
  const centerFx = supercell / 2;
  const centerCart = [
    centerFx * (vecs[0][0] + vecs[1][0] + vecs[2][0]),
    centerFx * (vecs[0][1] + vecs[1][1] + vecs[2][1]),
    centerFx * (vecs[0][2] + vecs[1][2] + vecs[2][2]),
  ];

  for (let ix = 0; ix < supercell; ix++) {{
    for (let iy = 0; iy < supercell; iy++) {{
      for (let iz = 0; iz < supercell; iz++) {{
        for (const a of structure.atoms) {{
          const fx = a.fx + ix;
          const fy = a.fy + iy;
          const fz = a.fz + iz;
          const x = fx * vecs[0][0] + fy * vecs[1][0] + fz * vecs[2][0] - centerCart[0];
          const y = fx * vecs[0][1] + fy * vecs[1][1] + fz * vecs[2][1] - centerCart[1];
          const z = fx * vecs[0][2] + fy * vecs[1][2] + fz * vecs[2][2] - centerCart[2];
          atoms.push({{ ...a, x, y, z }});
        }}
      }}
    }}
  }}

  const bonds = [];
  for (let i = 0; i < atoms.length; i++) {{
    for (let j = i + 1; j < atoms.length; j++) {{
      const dx = atoms[i].x - atoms[j].x;
      const dy = atoms[i].y - atoms[j].y;
      const dz = atoms[i].z - atoms[j].z;
      const d = Math.hypot(dx, dy, dz);
      const maxD = (atoms[i].radius + atoms[j].radius) * 1.24;
      if (d > 0.4 && d <= Math.max(maxD, 1.55) && d <= 3.1) {{
        bonds.push([i, j]);
      }}
    }}
  }}

  const boxOrigin = [-centerCart[0], -centerCart[1], -centerCart[2]];
  return {{ atoms, bonds, vecs, boxOrigin }};
}}

function rotatePt(x, y, z) {{
  const cy = Math.cos(rotY), sy = Math.sin(rotY);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  const cx = Math.cos(rotX), sx = Math.sin(rotX);
  const y2 = y * cx - z1 * sx;
  const z2 = y * sx + z1 * cx;
  return [x1, y2, z2];
}}

function draw() {{
  const rect = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);

  const scene = buildExpandedScene();
  const maxDim = Math.max(structure.cell.a, structure.cell.b, structure.cell.c, 4) * supercell;
  const baseScale = Math.min(rect.width, rect.height) * 0.48 / maxDim * zoom;
  const cxScreen = rect.width / 2 + panX;
  const cyScreen = rect.height / 2 + panY;

  function project(x, y, z) {{
    const [rx, ry, rz] = rotatePt(x, y, z);
    const persp = 1 / (1 - rz / (maxDim * 8 + 30));
    return [cxScreen + rx * baseScale * persp, cyScreen - ry * baseScale * persp, rz, persp];
  }}

  // Draw unit cell box edges
  const [ox, oy, oz] = scene.boxOrigin;
  const [va, vb, vc] = scene.vecs;
  const s = supercell;
  const corners = [
    [ox, oy, oz],
    [ox + va[0]*s, oy + va[1]*s, oz + va[2]*s],
    [ox + vb[0]*s, oy + vb[1]*s, oz + vb[2]*s],
    [ox + vc[0]*s, oy + vc[1]*s, oz + vc[2]*s],
    [ox + va[0]*s + vb[0]*s, oy + va[1]*s + vb[1]*s, oz + va[2]*s + vb[2]*s],
    [ox + va[0]*s + vc[0]*s, oy + va[1]*s + vc[1]*s, oz + va[2]*s + vc[2]*s],
    [ox + vb[0]*s + vc[0]*s, oy + vb[1]*s + vc[1]*s, oz + vb[2]*s + vc[2]*s],
    [ox + (va[0]+vb[0]+vc[0])*s, oy + (va[1]+vb[1]+vc[1])*s, oz + (va[2]+vb[2]+vc[2])*s],
  ].map(p => project(p[0], p[1], p[2]));

  const boxPairs = [
    [0,1,"#dc2626"],[0,2,"#16a34a"],[0,3,"#2563eb"],
    [1,4,"rgba(15,23,42,0.28)"],[1,5,"rgba(15,23,42,0.28)"],
    [2,4,"rgba(15,23,42,0.28)"],[2,6,"rgba(15,23,42,0.28)"],
    [3,5,"rgba(15,23,42,0.28)"],[3,6,"rgba(15,23,42,0.28)"],
    [4,7,"rgba(15,23,42,0.28)"],[5,7,"rgba(15,23,42,0.28)"],[6,7,"rgba(15,23,42,0.28)"]
  ];
  for (const [i, j, col] of boxPairs) {{
    ctx.beginPath();
    ctx.moveTo(corners[i][0], corners[i][1]);
    ctx.lineTo(corners[j][0], corners[j][1]);
    ctx.strokeStyle = col;
    ctx.lineWidth = i === 0 ? 2 : 1.1;
    ctx.stroke();
  }}

  const projectedAtoms = scene.atoms.map((a, idx) => {{
    const p = project(a.x, a.y, a.z);
    return {{ ...a, idx, sx: p[0], sy: p[1], sz: p[2], persp: p[3] }};
  }});

  // Collect painter's queue of bonds & atoms sorted back-to-front
  const queue = [];
  for (const [i, j] of scene.bonds) {{
    const a = projectedAtoms[i], b = projectedAtoms[j];
    queue.push({{ type: "bond", z: (a.sz + b.sz) / 2, a, b }});
  }}
  for (const a of projectedAtoms) {{
    queue.push({{ type: "atom", z: a.sz, a }});
  }}
  queue.sort((u, v) => u.z - v.z);

  for (const item of queue) {{
    if (item.type === "bond") {{
      if (renderStyle === "spacefill") continue;
      ctx.beginPath();
      ctx.moveTo(item.a.sx, item.a.sy);
      ctx.lineTo(item.b.sx, item.b.sy);
      ctx.strokeStyle = renderStyle === "wireframe" ? "#334155" : "#64748b";
      ctx.lineWidth = renderStyle === "wireframe" ? 2.2 : Math.max(2, 0.14 * baseScale * item.a.persp);
      ctx.lineCap = "round";
      ctx.stroke();
    }} else {{
      const a = item.a;
      const mult = renderStyle === "spacefill" ? 0.92 : renderStyle === "wireframe" ? 0.16 : 0.36;
      const r = Math.max(4, a.radius * baseScale * mult * a.persp);
      const grad = ctx.createRadialGradient(a.sx - r * 0.32, a.sy - r * 0.32, r * 0.08, a.sx, a.sy, r);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.35, a.color);
      grad.addColorStop(1, "#0f172a");
      ctx.beginPath();
      ctx.arc(a.sx, a.sy, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = "rgba(15,23,42,0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();

      if (showLabels && renderStyle !== "spacefill") {{
        ctx.font = "600 11px Segoe UI, sans-serif";
        ctx.fillStyle = "#0f172a";
        ctx.textAlign = "center";
        ctx.fillText(a.element, a.sx, a.sy - r - 4);
      }}
    }}
  }}
}}

function updateSidebar() {{
  const c = structure.cell;
  document.getElementById("metaCard").innerHTML = `
    <div class="meta-row"><span class="meta-key">名称</span><span class="meta-val">${{structure.name}}</span></div>
    <div class="meta-row"><span class="meta-key">化学式</span><span class="meta-val">${{structure.formula}}</span></div>
    <div class="meta-row"><span class="meta-key">空间群</span><span class="meta-val">${{structure.spaceGroup}}</span></div>
    <div class="meta-row"><span class="meta-key">单胞原子</span><span class="meta-val">${{structure.atoms.length}}</span></div>
    <div class="meta-row"><span class="meta-key">体积</span><span class="meta-val">${{c.volume}} Å³</span></div>
  `;
  document.getElementById("axA").textContent = `${{c.a}} Å / α=${{c.alpha}}°`;
  document.getElementById("axB").textContent = `${{c.b}} Å / β=${{c.beta}}°`;
  document.getElementById("axC").textContent = `${{c.c}} Å / γ=${{c.gamma}}°`;

  const seen = new Map();
  for (const a of structure.atoms) {{
    seen.set(a.element, {{ color: a.color, count: (seen.get(a.element)?.count || 0) + 1 }});
  }}
  const listEl = document.getElementById("elList");
  listEl.innerHTML = "";
  for (const [el, info] of seen.entries()) {{
    const pill = document.createElement("span");
    pill.className = "el-pill";
    pill.innerHTML = `<span class="el-dot" style="background:${{info.color}}"></span>${{el}} × ${{info.count}}`;
    listEl.appendChild(pill);
  }}
}}

let dragging = false, lastX = 0, lastY = 0;
canvas.addEventListener("mousedown", (e) => {{ dragging = true; lastX = e.clientX; lastY = e.clientY; }});
window.addEventListener("mouseup", () => {{ dragging = false; }});
window.addEventListener("mousemove", (e) => {{
  if (!dragging) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  if (e.shiftKey) {{ panX += dx; panY += dy; }}
  else {{ rotY += dx * 0.008; rotX += dy * 0.008; }}
  draw();
}});
canvas.addEventListener("wheel", (e) => {{
  e.preventDefault();
  zoom = Math.max(0.35, Math.min(4.0, zoom * (e.deltaY > 0 ? 0.92 : 1.09)));
  draw();
}}, {{ passive: false }});

document.querySelectorAll("[data-style]").forEach((btn) => {{
  btn.addEventListener("click", () => {{
    renderStyle = btn.dataset.style;
    document.querySelectorAll("[data-style]").forEach((b) => b.classList.toggle("active", b === btn));
    draw();
  }});
}});
document.getElementById("supercellBtn").addEventListener("click", (e) => {{
  supercell = supercell === 1 ? 2 : 1;
  e.target.textContent = supercell === 2 ? "2×2×2 超胞" : "1×1×1 单胞";
  e.target.classList.toggle("active", supercell === 2);
  draw();
}});
document.getElementById("labelsBtn").classList.add("active");
document.getElementById("labelsBtn").addEventListener("click", (e) => {{
  showLabels = !showLabels;
  e.target.classList.toggle("active", showLabels);
  draw();
}});
document.querySelectorAll("[data-axis]").forEach((btn) => {{
  btn.addEventListener("click", () => {{
    const ax = btn.dataset.axis;
    if (ax === "100") {{ rotX = 0; rotY = -Math.PI / 2; }}
    if (ax === "010") {{ rotX = 0; rotY = 0; }}
    if (ax === "001") {{ rotX = Math.PI / 2; rotY = 0; }}
    if (ax === "111") {{ rotX = 0.615; rotY = -0.785; }}
    panX = 0; panY = 0;
    draw();
  }});
}});

if (CFG.serverMode) {{
  const fileSelect = document.getElementById("fileSelect");
  const uploadBtn = document.getElementById("uploadBtn");
  const fileInput = document.getElementById("fileInput");
  const exportBtn = document.getElementById("exportHtmlBtn");
  const dropOverlay = document.getElementById("dropOverlay");

  fileSelect.style.display = "inline-block";
  uploadBtn.style.display = "inline-block";
  exportBtn.style.display = "inline-block";

  async function loadServerCif(fileId) {{
    const r = await fetch(`/api/cif?file=${{encodeURIComponent(fileId)}}`);
    if (r.ok) {{
      const data = await r.json();
      structure = data.structure;
      rawCifText = data.rawCif || "";
      updateSidebar();
      draw();
    }}
  }}

  async function refreshList() {{
    const r = await fetch("/api/files");
    if (!r.ok) return;
    const data = await r.json();
    fileSelect.innerHTML = "";
    for (const item of data.files) {{
      const opt = document.createElement("option");
      opt.value = item.id;
      opt.textContent = item.label;
      fileSelect.appendChild(opt);
    }}
    if (CFG.initialFile && data.files.some((f) => f.id === CFG.initialFile)) {{
      fileSelect.value = CFG.initialFile;
    }}
  }}

  fileSelect.addEventListener("change", () => void loadServerCif(fileSelect.value));
  uploadBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {{
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    const text = await file.text();
    const res = await fetch("/api/parse", {{
      method: "POST",
      headers: {{ "Content-Type": "application/json" }},
      body: JSON.stringify({{ name: file.name, cif: text }}),
    }});
    if (res.ok) {{
      const data = await res.json();
      structure = data.structure;
      rawCifText = text;
      updateSidebar();
      draw();
    }}
  }});

  stage.addEventListener("dragover", (e) => {{ e.preventDefault(); dropOverlay.classList.add("visible"); }});
  stage.addEventListener("dragleave", () => dropOverlay.classList.remove("visible"));
  stage.addEventListener("drop", async (e) => {{
    e.preventDefault();
    dropOverlay.classList.remove("visible");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const text = await file.text();
    const res = await fetch("/api/parse", {{
      method: "POST",
      headers: {{ "Content-Type": "application/json" }},
      body: JSON.stringify({{ name: file.name, cif: text }}),
    }});
    if (res.ok) {{
      const data = await res.json();
      structure = data.structure;
      rawCifText = text;
      updateSidebar();
      draw();
    }}
  }});

  exportBtn.addEventListener("click", async () => {{
    const res = await fetch("/api/export-html", {{
      method: "POST",
      headers: {{ "Content-Type": "application/json" }},
      body: JSON.stringify({{ structure }}),
    }});
    if (!res.ok) return;
    const html = await res.text();
    const blob = new Blob([html], {{ type: "text/html;charset=utf-8" }});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${{(structure.name || "crystal").replace(/[^\\w\\u4e00-\\u9fa5.-]+/g, "_")}}.html`;
    a.click();
    URL.revokeObjectURL(url);
  }});

  void refreshList();
}}

window.addEventListener("resize", draw);
updateSidebar();
draw();
</script>
</body>
</html>
"""


def list_vault_cifs(vault_dir: str):
    results = []
    if vault_dir and os.path.isdir(vault_dir):
        for root, dirs, files in os.walk(vault_dir):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for fn in sorted(files):
                if fn.lower().endswith(".cif"):
                    abs_path = os.path.join(root, fn)
                    rel = os.path.relpath(abs_path, vault_dir).replace("\\", "/")
                    results.append({"id": f"vault:{rel}", "label": f"[Vault] {rel}", "path": abs_path})
    return results


def create_handler(vault_dir: str):
    class CifRequestHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # noqa: A002
            pass

        def _send_json(self, obj: dict, status: int = 200):
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)

        def _send_html(self, html: str, status: int = 200):
            body = html.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _resolve_cif(self, file_id: str):
            if file_id in BUILTIN_CIFS:
                entry = BUILTIN_CIFS[file_id]
                return parse_cif_text(entry["cif"], entry["title"]), entry["cif"]
            if file_id.startswith("vault:") and vault_dir:
                rel = file_id[len("vault:") :].lstrip("/\\")
                abs_path = os.path.abspath(os.path.join(vault_dir, rel))
                vault_abs = os.path.abspath(vault_dir)
                if abs_path.startswith(vault_abs) and os.path.isfile(abs_path):
                    with open(abs_path, encoding="utf-8", errors="replace") as fh:
                        raw = fh.read()
                    return parse_cif_text(raw, os.path.basename(abs_path)), raw
            return None, ""

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            if parsed.path == "/health":
                self._send_json({"ok": True, "vault": vault_dir})
                return
            if parsed.path == "/api/files":
                vault_items = [
                    {"id": item["id"], "label": item["label"]}
                    for item in list_vault_cifs(vault_dir)
                ]
                builtin_items = [
                    {"id": k, "label": v["title"]} for k, v in BUILTIN_CIFS.items()
                ]
                self._send_json({"files": vault_items + builtin_items})
                return
            if parsed.path == "/api/cif":
                file_id = (qs.get("file") or ["builtin:Si"])[0]
                if not file_id.startswith("builtin:") and not file_id.startswith("vault:"):
                    file_id = f"vault:{file_id}"
                struct, raw = self._resolve_cif(file_id)
                if not struct:
                    self._send_json({"error": "CIF file not found"}, HTTPStatus.NOT_FOUND)
                    return
                self._send_json({"structure": struct, "rawCif": raw})
                return
            if parsed.path == "/" or parsed.path == "/index.html":
                req_file = (qs.get("file") or [""])[0]
                if req_file and not req_file.startswith("builtin:") and not req_file.startswith("vault:"):
                    req_file = f"vault:{req_file}"
                init_struct, _ = self._resolve_cif(req_file) if req_file else (None, "")
                if not init_struct:
                    vault_items = list_vault_cifs(vault_dir)
                    if vault_items:
                        req_file = vault_items[0]["id"]
                        init_struct, _ = self._resolve_cif(req_file)
                    if not init_struct:
                        req_file = "builtin:Si"
                        init_struct, _ = self._resolve_cif(req_file)
                self._send_html(render_viewer_html(init_struct, server_mode=True, initial_file=req_file))
                return
            self._send_json({"error": "Not found"}, HTTPStatus.NOT_FOUND)

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or "0")
            body = self.rfile.read(length)
            try:
                data = json.loads(body.decode("utf-8"))
            except Exception:
                self._send_json({"error": "Invalid JSON"}, HTTPStatus.BAD_REQUEST)
                return

            if self.path == "/api/parse":
                cif_text = str(data.get("cif") or "")
                name = str(data.get("name") or "Custom Crystal")
                struct = parse_cif_text(cif_text, name)
                self._send_json({"structure": struct})
                return

            if self.path == "/api/export-html":
                struct = data.get("structure")
                if not isinstance(struct, dict) and data.get("cif"):
                    struct = parse_cif_text(str(data.get("cif")), str(data.get("name") or "Crystal"))
                if not isinstance(struct, dict):
                    self._send_json({"error": "Missing structure or cif"}, HTTPStatus.BAD_REQUEST)
                    return
                html = render_viewer_html(struct, server_mode=False, initial_file="")
                self._send_html(html)
                return

            self._send_json({"error": "Not found"}, HTTPStatus.NOT_FOUND)

    return CifRequestHandler


def main():
    parser = argparse.ArgumentParser(description="SNote external CIF -> HTML 3D viewer server")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--vault", default="")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), create_handler(args.vault))
    print(f"[cif-viewer] Listening on http://{args.host}:{args.port} (vault={args.vault or 'none'})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
