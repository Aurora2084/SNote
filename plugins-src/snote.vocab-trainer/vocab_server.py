#!/usr/bin/env python3
"""
SNote Vocabulary Trainer & Local Dictionary Server
Standalone SQLite database + Local Dictionary + Separate Bidirectional Links
"""
import argparse
import csv
import io
import json
import math
import os
import random
import re
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SERVER_VERSION = "1.1.0"
WIKILINK_RE = re.compile(r"\[\[([^\]|#\r\n]+?)(?:\|([^\]\r\n]+?))?\]\]")

RELATION_TYPES = {
    "note": "笔记双链",
    "synonym": "同义词",
    "antonym": "反义词",
    "cognate": "同根词",
    "confusable": "形近词",
    "collocation": "常见搭配",
}

STARTER_WORDS = [
    ("coherent", "连贯的；相干的。反义词 [[incoherent]]，常与 [[resonance]]、[[monochromatic]] 搭配。"),
    ("incoherent", "不相干的；非相干的。与 [[coherent]] 互为反义双链。"),
    ("converge", "收敛；汇聚。反义词 [[diverge]]，常见于 [[asymptotic]] 分析与 [[rigorous]] 证明。"),
    ("diverge", "发散；分歧。与 [[converge]] 对比记忆；近界点处关联长度发散。"),
    ("discrete", "离散的；分立的。反义词 [[continuous]]，对应量子化 [[quantize]] 谱。"),
    ("continuous", "连续的。与 [[discrete]] 对比；连续对称性 [[symmetry]] 导出守恒量 [[conserve]]。"),
    ("adept", "熟练的；内行的。形近词 [[adapt]] 与 [[adopt]]，注意词根区分。"),
    ("adapt", "适应；改编。形近词 [[adept]]、[[adopt]]。"),
    ("adopt", "采用；收养。形近词 [[adapt]]、[[adept]]。"),
    ("ephemeral", "短暂的；瞬息的。反义词 [[persistent]]；与 [[transient]] 近义。"),
    ("persistent", "持久的；持久化的。反义词 [[ephemeral]]；[[robust]] 系统需要持久化存储。"),
    ("mnemonic", "助记的；助记符。通过 [[mutual]] 双链将孤立词连成网络，[[reinforce]] 记忆。"),
]

STARTER_RELATIONS = [
    ("coherent", "incoherent", "antonym"),
    ("converge", "diverge", "antonym"),
    ("discrete", "continuous", "antonym"),
    ("adept", "adapt", "confusable"),
    ("adapt", "adopt", "confusable"),
    ("ephemeral", "persistent", "antonym"),
    ("ephemeral", "transient", "synonym"),
]


def resolve_db_path(plugin_dir: Path, vault_arg: str, db_arg: str) -> Path:
    if db_arg:
        return Path(db_arg).expanduser().resolve()
    if vault_arg and vault_arg.strip():
        vault_path = Path(vault_arg.strip()).expanduser().resolve()
        if vault_path.exists():
            return vault_path / ".snote-vocab" / "vocab.db"
    return plugin_dir / "data" / "vocab.db"


def format_interval_label(days: float) -> str:
    if days <= 0:
        return "立即"
    if days < 1.0:
        mins = max(1, round(days * 24 * 60))
        if mins < 60:
            return f"{mins}分钟"
        hrs = max(1, round(days * 24))
        return f"{hrs}小时"
    d = round(days)
    if d < 30:
        return f"{d}天"
    if d < 365:
        return f"{round(d / 30, 1)}月"
    return f"{round(d / 365, 1)}年"


def compute_sm2(card: dict, rating: int, now_ts: int | None = None) -> dict:
    """
    SM-2 inspired spaced repetition scheduler.
    rating: 1=Again, 2=Hard, 3=Good, 4=Easy
    """
    now = now_ts if now_ts is not None else int(time.time())
    ef = float(card.get("ease_factor") or 2.5)
    interval = float(card.get("interval_days") or 0.0)
    reps = int(card.get("repetitions") or 0)
    lapses = int(card.get("lapses") or 0)

    if rating == 1:  # Again
        reps = 0
        lapses += 1
        interval = 10.0 / (24.0 * 60.0)  # 10 minutes
        ef = max(1.3, ef - 0.2)
        status = "learning"
    elif rating == 2:  # Hard
        if reps == 0:
            interval = 0.5  # 12 hours
        else:
            interval = max(1.0, interval * 1.2)
        reps = max(1, reps)
        ef = max(1.3, ef - 0.15)
        status = "learning" if interval < 3 else "review"
    elif rating == 3:  # Good
        if reps == 0:
            interval = 1.0
        elif reps == 1:
            interval = 3.0
        else:
            interval = max(1.0, round(interval * ef, 2))
        reps += 1
        status = "mastered" if (interval >= 21 and reps >= 3) else "review"
    else:  # 4 = Easy
        if reps == 0:
            interval = 4.0
        elif reps == 1:
            interval = 7.0
        else:
            interval = max(4.0, round(interval * ef * 1.3, 2))
        reps += 1
        ef = min(3.2, ef + 0.15)
        status = "mastered" if (interval >= 21 and reps >= 2) else "review"

    due_at = now + int(round(interval * 86400))
    return {
        "ease_factor": round(ef, 4),
        "interval_days": round(interval, 4),
        "repetitions": reps,
        "lapses": lapses,
        "due_at": due_at,
        "last_reviewed_at": now,
        "status": status,
        "label": format_interval_label(interval),
    }


def compute_forgetting_metrics(
    srs: dict, link_degree: int = 0, now_ts: int | None = None
) -> dict:
    """
    Ebbinghaus forgetting curve dynamic selection weight:
      R(t) = exp(-t / S)
    where t is elapsed days since last review and S is memory stability in days.
    """
    now = now_ts if now_ts is not None else int(time.time())
    ef = float(srs.get("ease_factor") or 2.5)
    interval = float(srs.get("interval_days") or 0.0)
    lapses = int(srs.get("lapses") or 0)
    last_rev = srs.get("last_reviewed_at")
    status = srs.get("status") or "new"

    if not last_rev or status == "new":
        retention = 0.0
        elapsed_days = 0.0
        stability_days = 0.25
        base_urgency = 0.85
    else:
        elapsed_days = max(0.0, (now - int(last_rev)) / 86400.0)
        stability_days = max(0.25, interval * (ef / 2.5))
        retention = math.exp(-elapsed_days / stability_days)
        overdue_ratio = max(0.0, elapsed_days / stability_days - 1.0)
        base_urgency = (1.0 - retention) + min(1.5, 0.35 * overdue_ratio)

    difficulty_penalty = 0.18 * lapses + 0.15 * max(0.0, 2.5 - ef)
    link_bonus = 0.05 * min(6, max(0, link_degree))
    weight = round(base_urgency + difficulty_penalty + link_bonus, 4)

    reasons = []
    if not last_rev or status == "new":
        reasons.append("未学习新词")
    else:
        risk_pct = round((1.0 - retention) * 100)
        reasons.append(f"遗忘风险 {risk_pct}%")
    if lapses > 0:
        reasons.append(f"遗忘 {lapses} 次")
    if link_degree > 0:
        reasons.append(f"{link_degree} 条双链")

    return {
        "retention": round(retention, 4),
        "forgetting_risk": round(1.0 - retention, 4),
        "stability_days": round(stability_days, 2),
        "elapsed_days": round(elapsed_days, 2),
        "weight": weight,
        "reason": " · ".join(reasons),
    }


def extract_wikilinks(text: str) -> list[tuple[str, str]]:
    """Return list of (target_word, context_line) preserving order, deduplicated by lower(target)."""
    if not text:
        return []
    seen = set()
    results = []
    for line in text.splitlines():
        for m in WIKILINK_RE.finditer(line):
            target = m.group(1).strip()
            if not target:
                continue
            key = target.lower()
            if key in seen:
                continue
            seen.add(key)
            snippet = line.strip()
            if len(snippet) > 140:
                start = max(0, m.start() - 40)
                end = min(len(line), m.end() + 40)
                snippet = ("..." if start > 0 else "") + line[start:end].strip() + ("..." if end < len(line) else "")
            results.append((target, snippet))
    return results


class VocabDatabase:
    def __init__(self, db_path: Path, builtin_dict_path: Path):
        self.db_path = db_path
        self.builtin_dict_path = builtin_dict_path
        self.lock = threading.RLock()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()
        self._seed_if_needed()

    def close(self) -> None:
        with self.lock:
            self.conn.close()

    def _init_schema(self) -> None:
        with self.lock:
            self.conn.executescript(
                """
                PRAGMA foreign_keys = ON;
                PRAGMA journal_mode = WAL;

                CREATE TABLE IF NOT EXISTS meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS local_dict (
                    word TEXT PRIMARY KEY COLLATE NOCASE,
                    phonetic TEXT DEFAULT '',
                    pos TEXT DEFAULT '',
                    meaning_zh TEXT DEFAULT '',
                    meaning_en TEXT DEFAULT '',
                    examples_json TEXT DEFAULT '[]',
                    tags_json TEXT DEFAULT '[]',
                    source TEXT DEFAULT 'builtin'
                );

                CREATE TABLE IF NOT EXISTS words (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    word TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    phonetic TEXT DEFAULT '',
                    pos TEXT DEFAULT '',
                    meaning_zh TEXT DEFAULT '',
                    meaning_en TEXT DEFAULT '',
                    examples_json TEXT DEFAULT '[]',
                    notes TEXT DEFAULT '',
                    tags_json TEXT DEFAULT '[]',
                    source_dict TEXT DEFAULT 'builtin',
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS srs_cards (
                    word_id INTEGER PRIMARY KEY REFERENCES words(id) ON DELETE CASCADE,
                    ease_factor REAL NOT NULL DEFAULT 2.5,
                    interval_days REAL NOT NULL DEFAULT 0.0,
                    repetitions INTEGER NOT NULL DEFAULT 0,
                    lapses INTEGER NOT NULL DEFAULT 0,
                    due_at INTEGER NOT NULL DEFAULT 0,
                    last_reviewed_at INTEGER,
                    status TEXT NOT NULL DEFAULT 'new'
                );

                CREATE TABLE IF NOT EXISTS review_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
                    rating INTEGER NOT NULL,
                    reviewed_at INTEGER NOT NULL,
                    interval_before REAL NOT NULL,
                    interval_after REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS word_links (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    source_word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
                    target_word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
                    relation_type TEXT NOT NULL DEFAULT 'note',
                    context TEXT DEFAULT '',
                    created_at INTEGER NOT NULL,
                    UNIQUE(source_word_id, target_word_id, relation_type)
                );

                CREATE INDEX IF NOT EXISTS idx_local_dict_zh ON local_dict(meaning_zh);
                CREATE INDEX IF NOT EXISTS idx_srs_due ON srs_cards(due_at, status);
                CREATE INDEX IF NOT EXISTS idx_links_source ON word_links(source_word_id);
                CREATE INDEX IF NOT EXISTS idx_links_target ON word_links(target_word_id);
                """
            )
            self.conn.commit()

    def _seed_if_needed(self) -> None:
        with self.lock:
            row = self.conn.execute("SELECT value FROM meta WHERE key = 'builtin_dict_version'").fetchone()
            if (not row or row["value"] != "2.0-kaoyan-toefl") and self.builtin_dict_path.exists():
                entries = json.loads(self.builtin_dict_path.read_text(encoding="utf-8"))
                self._upsert_dict_entries(entries, source="builtin")
                self.conn.execute(
                    "INSERT OR REPLACE INTO meta(key, value) VALUES ('builtin_dict_version', '2.0-kaoyan-toefl')"
                )
                self.conn.commit()

            seeded = self.conn.execute("SELECT value FROM meta WHERE key = 'starter_seeded'").fetchone()
            word_count = self.conn.execute("SELECT COUNT(*) FROM words").fetchone()[0]
            if not seeded and word_count == 0:
                for w, note in STARTER_WORDS:
                    self.add_or_get_word(w, notes=note)
                for src_w, dst_w, rel_type in STARTER_RELATIONS:
                    src = self.get_word_by_name(src_w)
                    dst = self.get_word_by_name(dst_w)
                    if src and dst:
                        self.add_relation_link(src["id"], dst["id"], rel_type, context=f"{src_w} ↔ {dst_w}")
                self.conn.execute(
                    "INSERT OR REPLACE INTO meta(key, value) VALUES ('starter_seeded', '1')"
                )
                self.conn.commit()

    def _upsert_dict_entries(self, entries: list[dict], source: str = "custom") -> int:
        rows = []
        for item in entries:
            w = str(item.get("word", "")).strip()
            if not w:
                continue
            examples = item.get("examples") or []
            if isinstance(examples, str):
                examples = [examples] if examples.strip() else []
            tags = item.get("tags") or []
            if isinstance(tags, str):
                tags = [t.strip() for t in re.split(r"[,;/\s]+", tags) if t.strip()]
            rows.append(
                (
                    w,
                    str(item.get("phonetic") or "").strip(),
                    str(item.get("pos") or "").strip(),
                    str(item.get("meaning_zh") or "").strip(),
                    str(item.get("meaning_en") or "").strip(),
                    json.dumps(examples, ensure_ascii=False),
                    json.dumps(tags, ensure_ascii=False),
                    source,
                )
            )
        if not rows:
            return 0
        with self.lock:
            self.conn.executemany(
                """
                INSERT INTO local_dict(word, phonetic, pos, meaning_zh, meaning_en, examples_json, tags_json, source)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(word) DO UPDATE SET
                    phonetic = CASE WHEN excluded.phonetic != '' THEN excluded.phonetic ELSE local_dict.phonetic END,
                    pos = CASE WHEN excluded.pos != '' THEN excluded.pos ELSE local_dict.pos END,
                    meaning_zh = CASE WHEN excluded.meaning_zh != '' THEN excluded.meaning_zh ELSE local_dict.meaning_zh END,
                    meaning_en = CASE WHEN excluded.meaning_en != '' THEN excluded.meaning_en ELSE local_dict.meaning_en END,
                    examples_json = CASE WHEN excluded.examples_json != '[]' THEN excluded.examples_json ELSE local_dict.examples_json END,
                    tags_json = CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE local_dict.tags_json END,
                    source = excluded.source
                """,
                rows,
            )
            self.conn.commit()
        return len(rows)

    def import_dictionary_text(self, text: str, filename: str, source_label: str = "") -> dict:
        ext = Path(filename).suffix.lower()
        source = source_label.strip() or Path(filename).name
        entries: list[dict] = []

        if ext == ".json":
            data = json.loads(text)
            if isinstance(data, list):
                for item in data:
                    if isinstance(item, dict) and item.get("word"):
                        entries.append(item)
            elif isinstance(data, dict):
                for k, v in data.items():
                    if isinstance(v, dict):
                        entries.append({"word": k, **v})
                    elif isinstance(v, str):
                        entries.append({"word": k, "meaning_zh": v})
        elif ext == ".csv":
            reader = csv.DictReader(io.StringIO(text))
            fieldnames = [f.lower().strip() for f in (reader.fieldnames or [])]
            if "word" in fieldnames:
                for row in reader:
                    norm = {k.lower().strip(): (v or "").strip() for k, v in row.items() if k}
                    w = norm.get("word", "")
                    if not w:
                        continue
                    entries.append(
                        {
                            "word": w,
                            "phonetic": norm.get("phonetic", "") or norm.get("ipa", ""),
                            "pos": norm.get("pos", ""),
                            "meaning_zh": norm.get("translation", "") or norm.get("meaning_zh", "") or norm.get("zh", ""),
                            "meaning_en": norm.get("definition", "") or norm.get("meaning_en", "") or norm.get("en", ""),
                            "tags": norm.get("tag", "") or norm.get("tags", ""),
                        }
                    )
            else:
                raw_reader = csv.reader(io.StringIO(text))
                for row in raw_reader:
                    if not row:
                        continue
                    w = row[0].strip()
                    if not w or w.lower() == "word":
                        continue
                    entries.append(
                        {
                            "word": w,
                            "phonetic": row[1].strip() if len(row) > 2 else "",
                            "meaning_zh": row[2].strip() if len(row) > 2 else (row[1].strip() if len(row) > 1 else ""),
                        }
                    )
        else:  # .tsv, .txt, .dict
            for line in text.splitlines():
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if "\t" in line:
                    parts = [p.strip() for p in line.split("\t")]
                    entries.append(
                        {
                            "word": parts[0],
                            "phonetic": parts[1] if len(parts) > 2 else "",
                            "meaning_zh": parts[2] if len(parts) > 2 else (parts[1] if len(parts) > 1 else ""),
                            "pos": parts[3] if len(parts) > 3 else "",
                        }
                    )
                else:
                    entries.append({"word": line})

        count = self._upsert_dict_entries(entries, source=source)
        return {"imported": count, "source": source}

    def lookup_dict(
        self, query: str, limit: int = 40, tag: str = "", random_order: bool = False
    ) -> list[dict]:
        q = query.strip()
        with self.lock:
            sql = """
                SELECT d.*,
                       w.id AS vocab_id,
                       s.status AS vocab_status
                FROM local_dict d
                LEFT JOIN words w ON LOWER(w.word) = LOWER(d.word)
                LEFT JOIN srs_cards s ON s.word_id = w.id
                WHERE 1=1
            """
            params: list = []
            if q:
                sql += " AND (d.word LIKE ? OR d.meaning_zh LIKE ? OR d.meaning_en LIKE ?)"
                params.extend([f"{q}%", f"%{q}%", f"%{q}%"])
            if tag:
                sql += " AND d.tags_json LIKE ?"
                params.append(f'%"{tag}"%')
            if random_order:
                sql += " ORDER BY RANDOM()"
            elif q:
                sql += " ORDER BY CASE WHEN LOWER(d.word) = LOWER(?) THEN 0 WHEN d.word LIKE ? THEN 1 ELSE 2 END, d.word ASC"
                params.extend([q, f"{q}%"])
            else:
                sql += " ORDER BY d.word ASC"
            sql += " LIMIT ?"
            params.append(limit)
            rows = self.conn.execute(sql, params).fetchall()
            return [self._serialize_dict_row(r) for r in rows]

    def _serialize_dict_row(self, row: sqlite3.Row) -> dict:
        return {
            "word": row["word"],
            "phonetic": row["phonetic"],
            "pos": row["pos"],
            "meaning_zh": row["meaning_zh"],
            "meaning_en": row["meaning_en"],
            "examples": json.loads(row["examples_json"] or "[]"),
            "tags": json.loads(row["tags_json"] or "[]"),
            "source": row["source"],
            "in_vocab": row["vocab_id"] is not None,
            "vocab_id": row["vocab_id"],
            "vocab_status": row["vocab_status"],
        }

    def get_word_by_name(self, word: str) -> dict | None:
        with self.lock:
            row = self.conn.execute(
                """
                SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses, s.due_at, s.last_reviewed_at, s.status
                FROM words w
                LEFT JOIN srs_cards s ON s.word_id = w.id
                WHERE LOWER(w.word) = LOWER(?)
                """,
                (word.strip(),),
            ).fetchone()
            return self._serialize_word_row(row) if row else None

    def get_word_by_id(self, word_id: int) -> dict | None:
        with self.lock:
            row = self.conn.execute(
                """
                SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses, s.due_at, s.last_reviewed_at, s.status
                FROM words w
                LEFT JOIN srs_cards s ON s.word_id = w.id
                WHERE w.id = ?
                """,
                (word_id,),
            ).fetchone()
            return self._serialize_word_row(row) if row else None

    def _serialize_word_row(self, row: sqlite3.Row) -> dict:
        return {
            "id": row["id"],
            "word": row["word"],
            "phonetic": row["phonetic"],
            "pos": row["pos"],
            "meaning_zh": row["meaning_zh"],
            "meaning_en": row["meaning_en"],
            "examples": json.loads(row["examples_json"] or "[]"),
            "notes": row["notes"] or "",
            "tags": json.loads(row["tags_json"] or "[]"),
            "source_dict": row["source_dict"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "srs": {
                "ease_factor": row["ease_factor"] if row["ease_factor"] is not None else 2.5,
                "interval_days": row["interval_days"] if row["interval_days"] is not None else 0.0,
                "repetitions": row["repetitions"] if row["repetitions"] is not None else 0,
                "lapses": row["lapses"] if row["lapses"] is not None else 0,
                "due_at": row["due_at"] if row["due_at"] is not None else 0,
                "last_reviewed_at": row["last_reviewed_at"],
                "status": row["status"] or "new",
            },
        }

    def add_or_get_word(
        self,
        word: str,
        phonetic: str = "",
        pos: str = "",
        meaning_zh: str = "",
        meaning_en: str = "",
        examples: list[str] | None = None,
        notes: str = "",
        tags: list[str] | None = None,
        source_dict: str = "",
    ) -> dict:
        clean_word = word.strip()
        if not clean_word:
            raise ValueError("Word cannot be empty")
        with self.lock:
            existing = self.get_word_by_name(clean_word)
            if existing:
                return existing

            dict_row = self.conn.execute(
                "SELECT * FROM local_dict WHERE LOWER(word) = LOWER(?)", (clean_word,)
            ).fetchone()
            now = int(time.time())
            if dict_row:
                phonetic = phonetic or dict_row["phonetic"]
                pos = pos or dict_row["pos"]
                meaning_zh = meaning_zh or dict_row["meaning_zh"]
                meaning_en = meaning_en or dict_row["meaning_en"]
                if not examples:
                    examples = json.loads(dict_row["examples_json"] or "[]")
                if not tags:
                    tags = json.loads(dict_row["tags_json"] or "[]")
                source_dict = source_dict or dict_row["source"]
            else:
                source_dict = source_dict or "manual"

            cur = self.conn.execute(
                """
                INSERT INTO words(word, phonetic, pos, meaning_zh, meaning_en, examples_json, notes, tags_json, source_dict, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    clean_word,
                    phonetic,
                    pos,
                    meaning_zh,
                    meaning_en,
                    json.dumps(examples or [], ensure_ascii=False),
                    notes,
                    json.dumps(tags or [], ensure_ascii=False),
                    source_dict,
                    now,
                    now,
                ),
            )
            word_id = cur.lastrowid
            self.conn.execute(
                "INSERT INTO srs_cards(word_id, due_at, status) VALUES (?, ?, 'new')",
                (word_id, now),
            )
            if notes:
                self._sync_note_links_unlocked(word_id, notes)
            self.conn.commit()
            return self.get_word_by_id(word_id)  # type: ignore

    def update_word(self, word_id: int, fields: dict) -> dict | None:
        with self.lock:
            existing = self.get_word_by_id(word_id)
            if not existing:
                return None
            now = int(time.time())
            phonetic = fields.get("phonetic", existing["phonetic"])
            pos = fields.get("pos", existing["pos"])
            meaning_zh = fields.get("meaning_zh", existing["meaning_zh"])
            meaning_en = fields.get("meaning_en", existing["meaning_en"])
            examples = fields.get("examples", existing["examples"])
            notes = fields.get("notes", existing["notes"])
            tags = fields.get("tags", existing["tags"])

            self.conn.execute(
                """
                UPDATE words
                SET phonetic = ?, pos = ?, meaning_zh = ?, meaning_en = ?,
                    examples_json = ?, notes = ?, tags_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    phonetic,
                    pos,
                    meaning_zh,
                    meaning_en,
                    json.dumps(examples, ensure_ascii=False),
                    notes,
                    json.dumps(tags, ensure_ascii=False),
                    now,
                    word_id,
                ),
            )
            if "notes" in fields:
                self._sync_note_links_unlocked(word_id, notes)
            self.conn.commit()
            return self.get_word_by_id(word_id)

    def delete_word(self, word_id: int) -> bool:
        with self.lock:
            cur = self.conn.execute("DELETE FROM words WHERE id = ?", (word_id,))
            self.conn.commit()
            return cur.rowcount > 0

    def _sync_note_links_unlocked(self, source_word_id: int, notes: str) -> None:
        self.conn.execute(
            "DELETE FROM word_links WHERE source_word_id = ? AND relation_type = 'note'",
            (source_word_id,),
        )
        now = int(time.time())
        for target_name, snippet in extract_wikilinks(notes):
            target_row = self.conn.execute(
                "SELECT id FROM words WHERE LOWER(word) = LOWER(?)", (target_name,)
            ).fetchone()
            if target_row:
                target_id = target_row["id"]
            else:
                created = self.add_or_get_word(target_name, source_dict="wikilink")
                target_id = created["id"]
            if target_id == source_word_id:
                continue
            self.conn.execute(
                """
                INSERT OR REPLACE INTO word_links(source_word_id, target_word_id, relation_type, context, created_at)
                VALUES (?, ?, 'note', ?, ?)
                """,
                (source_word_id, target_id, snippet, now),
            )

    def add_relation_link(
        self, source_id: int, target_id: int, relation_type: str = "synonym", context: str = ""
    ) -> dict:
        if source_id == target_id:
            raise ValueError("Cannot link a word to itself")
        if relation_type not in RELATION_TYPES:
            relation_type = "synonym"
        now = int(time.time())
        with self.lock:
            self.conn.execute(
                """
                INSERT OR REPLACE INTO word_links(source_word_id, target_word_id, relation_type, context, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (source_id, target_id, relation_type, context, now),
            )
            self.conn.commit()
        return self.get_word_links(source_id)

    def remove_relation_link(self, link_id: int) -> bool:
        with self.lock:
            cur = self.conn.execute("DELETE FROM word_links WHERE id = ?", (link_id,))
            self.conn.commit()
            return cur.rowcount > 0

    def get_word_links(self, word_id: int) -> dict:
        with self.lock:
            word_obj = self.get_word_by_id(word_id)
            if not word_obj:
                return {"outgoing": [], "backlinks": [], "unlinked_mentions": []}

            outgoing_rows = self.conn.execute(
                """
                SELECT l.id AS link_id, l.relation_type, l.context,
                       w.id, w.word, w.phonetic, w.meaning_zh, s.status
                FROM word_links l
                JOIN words w ON w.id = l.target_word_id
                LEFT JOIN srs_cards s ON s.word_id = w.id
                WHERE l.source_word_id = ?
                ORDER BY l.relation_type ASC, w.word ASC
                """,
                (word_id,),
            ).fetchall()

            backlink_rows = self.conn.execute(
                """
                SELECT l.id AS link_id, l.relation_type, l.context,
                       w.id, w.word, w.phonetic, w.meaning_zh, s.status
                FROM word_links l
                JOIN words w ON w.id = l.source_word_id
                LEFT JOIN srs_cards s ON s.word_id = w.id
                WHERE l.target_word_id = ?
                ORDER BY l.relation_type ASC, w.word ASC
                """,
                (word_id,),
            ).fetchall()

            outgoing = [
                {
                    "link_id": r["link_id"],
                    "relation_type": r["relation_type"],
                    "relation_label": RELATION_TYPES.get(r["relation_type"], r["relation_type"]),
                    "context": r["context"],
                    "word_id": r["id"],
                    "word": r["word"],
                    "phonetic": r["phonetic"],
                    "meaning_zh": r["meaning_zh"],
                    "status": r["status"] or "new",
                }
                for r in outgoing_rows
            ]

            backlinks = [
                {
                    "link_id": r["link_id"],
                    "relation_type": r["relation_type"],
                    "relation_label": RELATION_TYPES.get(r["relation_type"], r["relation_type"]),
                    "context": r["context"],
                    "word_id": r["id"],
                    "word": r["word"],
                    "phonetic": r["phonetic"],
                    "meaning_zh": r["meaning_zh"],
                    "status": r["status"] or "new",
                }
                for r in backlink_rows
            ]

            unlinked = self._find_unlinked_mentions_unlocked(word_obj["id"], word_obj["word"])
            return {
                "outgoing": outgoing,
                "backlinks": backlinks,
                "unlinked_mentions": unlinked,
            }

    def _find_unlinked_mentions_unlocked(self, target_id: int, target_word: str) -> list[dict]:
        pattern = re.compile(rf"(?<!\[\[)\b{re.escape(target_word)}\b(?![^\[]*\]\])", re.IGNORECASE)
        rows = self.conn.execute(
            "SELECT id, word, notes FROM words WHERE id != ? AND notes != ''",
            (target_id,),
        ).fetchall()
        mentions = []
        for r in rows:
            notes = r["notes"] or ""
            # Mask existing [[...]] spans before searching
            masked = WIKILINK_RE.sub(lambda m: " " * len(m.group(0)), notes)
            m = pattern.search(masked)
            if m:
                start = max(0, m.start() - 35)
                end = min(len(notes), m.end() + 35)
                snippet = ("..." if start > 0 else "") + notes[start:end].strip() + ("..." if end < len(notes) else "")
                mentions.append(
                    {
                        "source_word_id": r["id"],
                        "source_word": r["word"],
                        "matched_text": notes[m.start() : m.end()],
                        "context": snippet,
                    }
                )
        return mentions

    def link_unlinked_mention(self, source_word_id: int, target_word: str) -> dict | None:
        with self.lock:
            src = self.get_word_by_id(source_word_id)
            if not src:
                return None
            notes = src["notes"] or ""
            pattern = re.compile(rf"\b{re.escape(target_word)}\b", re.IGNORECASE)

            out = []
            last = 0
            replaced = False
            for wl in WIKILINK_RE.finditer(notes):
                seg = notes[last : wl.start()]
                if not replaced:
                    seg, n = pattern.subn(f"[[{target_word}]]", seg, count=1)
                    if n > 0:
                        replaced = True
                out.append(seg)
                out.append(wl.group(0))
                last = wl.end()
            tail = notes[last:]
            if not replaced:
                tail, n = pattern.subn(f"[[{target_word}]]", tail, count=1)
                if n > 0:
                    replaced = True
            out.append(tail)

            if replaced:
                return self.update_word(source_word_id, {"notes": "".join(out)})
            return src

    def list_words(self, query: str = "", status: str = "", tag: str = "", limit: int = 200) -> list[dict]:
        with self.lock:
            sql = """
                SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses, s.due_at, s.last_reviewed_at, s.status,
                       (SELECT COUNT(*) FROM word_links l WHERE l.source_word_id = w.id) AS out_count,
                       (SELECT COUNT(*) FROM word_links l WHERE l.target_word_id = w.id) AS in_count
                FROM words w
                LEFT JOIN srs_cards s ON s.word_id = w.id
                WHERE 1=1
            """
            params: list = []
            if query.strip():
                q = f"%{query.strip()}%"
                sql += " AND (w.word LIKE ? OR w.meaning_zh LIKE ? OR w.notes LIKE ?)"
                params.extend([q, q, q])
            if status.strip():
                sql += " AND s.status = ?"
                params.append(status.strip())
            if tag.strip():
                sql += " AND w.tags_json LIKE ?"
                params.append(f'%"{tag.strip()}"%')
            sql += " ORDER BY w.updated_at DESC, w.word ASC LIMIT ?"
            params.append(limit)
            rows = self.conn.execute(sql, params).fetchall()
            result = []
            for r in rows:
                item = self._serialize_word_row(r)
                item["out_count"] = r["out_count"]
                item["in_count"] = r["in_count"]
                result.append(item)
            return result

    def get_due_cards(self, limit: int = 30, include_ahead: bool = False) -> list[dict]:
        now = int(time.time())
        with self.lock:
            if include_ahead:
                rows = self.conn.execute(
                    """
                    SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses, s.due_at, s.last_reviewed_at, s.status
                    FROM words w
                    JOIN srs_cards s ON s.word_id = w.id
                    ORDER BY s.due_at ASC, w.id ASC
                    LIMIT ?
                    """,
                    (limit,),
                ).fetchall()
            else:
                rows = self.conn.execute(
                    """
                    SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses, s.due_at, s.last_reviewed_at, s.status
                    FROM words w
                    JOIN srs_cards s ON s.word_id = w.id
                    WHERE s.due_at <= ?
                    ORDER BY CASE WHEN s.status = 'learning' THEN 0 WHEN s.status = 'new' THEN 1 ELSE 2 END, s.due_at ASC
                    LIMIT ?
                    """,
                    (now, limit),
                ).fetchall()

            cards = []
            for r in rows:
                w = self._serialize_word_row(r)
                w["links"] = self.get_word_links(w["id"])
                deg = len(w["links"]["outgoing"]) + len(w["links"]["backlinks"])
                w["forgetting"] = compute_forgetting_metrics(w["srs"], deg, now)
                w["preview_intervals"] = {
                    str(rt): compute_sm2(w["srs"], rt, now)["label"] for rt in (1, 2, 3, 4)
                }
                cards.append(w)
            return cards

    def smart_select_words(
        self, count: int = 20, tag: str = "", fill_from_dict: bool = True
    ) -> dict:
        now = int(time.time())
        clean_tag = tag.strip()
        with self.lock:
            sql = """
                SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses, s.due_at, s.last_reviewed_at, s.status,
                       (SELECT COUNT(*) FROM word_links l WHERE l.source_word_id = w.id OR l.target_word_id = w.id) AS link_degree
                FROM words w
                JOIN srs_cards s ON s.word_id = w.id
                WHERE 1=1
            """
            params: list = []
            if clean_tag:
                sql += " AND w.tags_json LIKE ?"
                params.append(f'%"{clean_tag}"%')

            rows = self.conn.execute(sql, params).fetchall()
            scored: list[tuple[float, dict]] = []
            for r in rows:
                w = self._serialize_word_row(r)
                deg = int(r["link_degree"] or 0)
                metrics = compute_forgetting_metrics(w["srs"], deg, now)
                w["forgetting"] = metrics
                scored.append((metrics["weight"], w))

            scored.sort(key=lambda item: (-item[0], item[1]["srs"]["due_at"], item[1]["id"]))
            selected = [item[1] for item in scored[:count]]

            newly_added = 0
            if fill_from_dict and len(selected) < count:
                needed = count - len(selected)
                dict_sql = """
                    SELECT word FROM local_dict
                    WHERE LOWER(word) NOT IN (SELECT LOWER(word) FROM words)
                """
                dict_params: list = []
                if clean_tag:
                    dict_sql += " AND tags_json LIKE ?"
                    dict_params.append(f'%"{clean_tag}"%')
                else:
                    dict_sql += " ORDER BY CASE WHEN tags_json LIKE '%\"英一&托福通用\"%' THEN 0 ELSE 1 END, RANDOM()"
                if clean_tag:
                    dict_sql += " ORDER BY RANDOM()"
                dict_sql += " LIMIT ?"
                dict_params.append(needed)

                for dr in self.conn.execute(dict_sql, dict_params).fetchall():
                    new_w = self.add_or_get_word(dr["word"])
                    new_w["forgetting"] = compute_forgetting_metrics(new_w["srs"], 0, now)
                    selected.append(new_w)
                    newly_added += 1

            for w in selected:
                w["links"] = self.get_word_links(w["id"])
                w["preview_intervals"] = {
                    str(rt): compute_sm2(w["srs"], rt, now)["label"] for rt in (1, 2, 3, 4)
                }

            avg_ret = (
                round(sum(w["forgetting"]["retention"] for w in selected) / len(selected), 4)
                if selected
                else 0.0
            )
            return {
                "cards": selected,
                "summary": {
                    "mode": "smart",
                    "selected_count": len(selected),
                    "newly_added": newly_added,
                    "avg_retention": avg_ret,
                    "tag": clean_tag or "全部",
                },
            }

    def random_select_words(
        self,
        count: int = 20,
        tag: str = "",
        pool: str = "all",
        status: str = "",
    ) -> dict:
        """
        Randomly select study cards across the requested pool:
          - pool == 'all': uniform random sample across words U local_dict (auto-adds new dict words)
          - pool == 'new_dict': random unlearned words from local_dict (falls back to words if needed)
          - pool == 'vocab': random words strictly from existing words table
        """
        now = int(time.time())
        target_count = max(1, min(200, int(count or 20)))
        clean_tag = tag.strip()
        clean_pool = (pool or "all").strip().lower()
        if clean_pool not in ("all", "new_dict", "vocab"):
            clean_pool = "all"
        clean_status = status.strip()

        selected: list[dict] = []
        newly_added = 0

        with self.lock:
            if clean_pool == "vocab":
                sql = """
                    SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses,
                           s.due_at, s.last_reviewed_at, s.status
                    FROM words w
                    JOIN srs_cards s ON s.word_id = w.id
                    WHERE 1=1
                """
                params: list = []
                if clean_tag:
                    sql += " AND w.tags_json LIKE ?"
                    params.append(f'%"{clean_tag}"%')
                if clean_status:
                    sql += " AND s.status = ?"
                    params.append(clean_status)
                sql += " ORDER BY RANDOM() LIMIT ?"
                params.append(target_count)
                for r in self.conn.execute(sql, params).fetchall():
                    selected.append(self._serialize_word_row(r))

            elif clean_pool == "new_dict":
                dict_sql = """
                    SELECT word FROM local_dict
                    WHERE LOWER(word) NOT IN (SELECT LOWER(word) FROM words)
                """
                dict_params: list = []
                if clean_tag:
                    dict_sql += " AND tags_json LIKE ?"
                    dict_params.append(f'%"{clean_tag}"%')
                dict_sql += " ORDER BY RANDOM() LIMIT ?"
                dict_params.append(target_count)

                for dr in self.conn.execute(dict_sql, dict_params).fetchall():
                    selected.append(self.add_or_get_word(dr["word"]))
                    newly_added += 1

                if len(selected) < target_count:
                    needed = target_count - len(selected)
                    picked_ids = [w["id"] for w in selected]
                    fallback_sql = """
                        SELECT w.*, s.ease_factor, s.interval_days, s.repetitions, s.lapses,
                               s.due_at, s.last_reviewed_at, s.status
                        FROM words w
                        JOIN srs_cards s ON s.word_id = w.id
                        WHERE 1=1
                    """
                    fb_params: list = []
                    if clean_tag:
                        fallback_sql += " AND w.tags_json LIKE ?"
                        fb_params.append(f'%"{clean_tag}"%')
                    if picked_ids:
                        placeholders = ",".join("?" for _ in picked_ids)
                        fallback_sql += f" AND w.id NOT IN ({placeholders})"
                        fb_params.extend(picked_ids)
                    fallback_sql += " ORDER BY RANDOM() LIMIT ?"
                    fb_params.append(needed)
                    for r in self.conn.execute(fallback_sql, fb_params).fetchall():
                        selected.append(self._serialize_word_row(r))
                    random.shuffle(selected)

            else:  # clean_pool == "all"
                tag_like = f'%"{clean_tag}"%'
                union_sql = """
                    SELECT word, in_vocab FROM (
                        SELECT word, 1 AS in_vocab
                        FROM words
                        WHERE (? = '' OR tags_json LIKE ?)
                        UNION ALL
                        SELECT word, 0 AS in_vocab
                        FROM local_dict
                        WHERE LOWER(word) NOT IN (SELECT LOWER(word) FROM words)
                          AND (? = '' OR tags_json LIKE ?)
                    )
                    ORDER BY RANDOM()
                    LIMIT ?
                """
                union_params = [clean_tag, tag_like, clean_tag, tag_like, target_count]
                for r in self.conn.execute(union_sql, union_params).fetchall():
                    if r["in_vocab"]:
                        w_obj = self.get_word_by_name(r["word"])
                        if w_obj:
                            selected.append(w_obj)
                    else:
                        selected.append(self.add_or_get_word(r["word"]))
                        newly_added += 1

            for w in selected:
                w["selection_mode"] = "random"
                w["links"] = self.get_word_links(w["id"])
                deg = len(w["links"]["outgoing"]) + len(w["links"]["backlinks"])
                w["forgetting"] = compute_forgetting_metrics(w["srs"], deg, now)
                w["preview_intervals"] = {
                    str(rt): compute_sm2(w["srs"], rt, now)["label"] for rt in (1, 2, 3, 4)
                }

            avg_ret = (
                round(sum(w["forgetting"]["retention"] for w in selected) / len(selected), 4)
                if selected
                else 0.0
            )
            return {
                "cards": selected,
                "summary": {
                    "mode": "random",
                    "pool": clean_pool,
                    "selected_count": len(selected),
                    "newly_added": newly_added,
                    "existing_count": len(selected) - newly_added,
                    "avg_retention": avg_ret,
                    "tag": clean_tag or "全部",
                },
            }

    def submit_review(self, word_id: int, rating: int) -> dict:
        if rating not in (1, 2, 3, 4):
            raise ValueError("Rating must be 1, 2, 3, or 4")
        now = int(time.time())
        with self.lock:
            word = self.get_word_by_id(word_id)
            if not word:
                raise ValueError("Word not found")
            prev = word["srs"]
            nxt = compute_sm2(prev, rating, now)
            self.conn.execute(
                """
                UPDATE srs_cards
                SET ease_factor = ?, interval_days = ?, repetitions = ?, lapses = ?,
                    due_at = ?, last_reviewed_at = ?, status = ?
                WHERE word_id = ?
                """,
                (
                    nxt["ease_factor"],
                    nxt["interval_days"],
                    nxt["repetitions"],
                    nxt["lapses"],
                    nxt["due_at"],
                    nxt["last_reviewed_at"],
                    nxt["status"],
                    word_id,
                ),
            )
            self.conn.execute(
                """
                INSERT INTO review_logs(word_id, rating, reviewed_at, interval_before, interval_after)
                VALUES (?, ?, ?, ?, ?)
                """,
                (word_id, rating, now, prev["interval_days"], nxt["interval_days"]),
            )
            self.conn.commit()
            return {"word": self.get_word_by_id(word_id), "next": nxt}

    def add_deck_by_tag(self, tag: str, limit: int = 25, random_order: bool = False) -> int:
        order_clause = "RANDOM()" if random_order else "word ASC"
        with self.lock:
            rows = self.conn.execute(
                f"""
                SELECT word FROM local_dict
                WHERE tags_json LIKE ?
                  AND LOWER(word) NOT IN (SELECT LOWER(word) FROM words)
                ORDER BY {order_clause}
                LIMIT ?
                """,
                (f'%"{tag}"%', limit),
            ).fetchall()
            added = 0
            for r in rows:
                self.add_or_get_word(r["word"])
                added += 1
            return added

    def get_graph(self, center_id: int | None = None) -> dict:
        with self.lock:
            if center_id is not None:
                edge_rows = self.conn.execute(
                    """
                    SELECT l.*, sw.word AS source_word, tw.word AS target_word
                    FROM word_links l
                    JOIN words sw ON sw.id = l.source_word_id
                    JOIN words tw ON tw.id = l.target_word_id
                    WHERE l.source_word_id = ? OR l.target_word_id = ?
                    """,
                    (center_id, center_id),
                ).fetchall()
                node_ids = {center_id}
                for e in edge_rows:
                    node_ids.add(e["source_word_id"])
                    node_ids.add(e["target_word_id"])
                placeholders = ",".join("?" for _ in node_ids)
                node_rows = self.conn.execute(
                    f"""
                    SELECT w.id, w.word, w.meaning_zh, s.status
                    FROM words w
                    LEFT JOIN srs_cards s ON s.word_id = w.id
                    WHERE w.id IN ({placeholders})
                    """,
                    list(node_ids),
                ).fetchall()
            else:
                node_rows = self.conn.execute(
                    """
                    SELECT w.id, w.word, w.meaning_zh, s.status
                    FROM words w
                    LEFT JOIN srs_cards s ON s.word_id = w.id
                    ORDER BY w.id ASC
                    """
                ).fetchall()
                edge_rows = self.conn.execute(
                    """
                    SELECT l.*, sw.word AS source_word, tw.word AS target_word
                    FROM word_links l
                    JOIN words sw ON sw.id = l.source_word_id
                    JOIN words tw ON tw.id = l.target_word_id
                    """
                ).fetchall()

            nodes = [
                {
                    "id": r["id"],
                    "word": r["word"],
                    "meaning_zh": r["meaning_zh"],
                    "status": r["status"] or "new",
                }
                for r in node_rows
            ]
            edges = [
                {
                    "id": r["id"],
                    "source": r["source_word_id"],
                    "target": r["target_word_id"],
                    "source_word": r["source_word"],
                    "target_word": r["target_word"],
                    "relation_type": r["relation_type"],
                    "relation_label": RELATION_TYPES.get(r["relation_type"], r["relation_type"]),
                }
                for r in edge_rows
            ]
            return {"nodes": nodes, "edges": edges}

    def get_stats(self) -> dict:
        now = int(time.time())
        today_start = now - (now % 86400)
        with self.lock:
            dict_count = self.conn.execute("SELECT COUNT(*) FROM local_dict").fetchone()[0]
            vocab_count = self.conn.execute("SELECT COUNT(*) FROM words").fetchone()[0]
            link_count = self.conn.execute("SELECT COUNT(*) FROM word_links").fetchone()[0]
            due_count = self.conn.execute(
                "SELECT COUNT(*) FROM srs_cards WHERE due_at <= ?", (now,)
            ).fetchone()[0]
            today_reviews = self.conn.execute(
                "SELECT COUNT(*) FROM review_logs WHERE reviewed_at >= ?", (today_start,)
            ).fetchone()[0]
            status_rows = self.conn.execute(
                "SELECT status, COUNT(*) AS cnt FROM srs_cards GROUP BY status"
            ).fetchall()
            statuses = {r["status"]: r["cnt"] for r in status_rows}
            dict_sources = [
                {"source": r["source"], "count": r["cnt"]}
                for r in self.conn.execute(
                    "SELECT source, COUNT(*) AS cnt FROM local_dict GROUP BY source ORDER BY cnt DESC"
                ).fetchall()
            ]
            tag_rows = self.conn.execute("SELECT tags_json FROM local_dict").fetchall()
            tag_counts: dict[str, int] = {}
            for tr in tag_rows:
                for t in json.loads(tr["tags_json"] or "[]"):
                    tag_counts[t] = tag_counts.get(t, 0) + 1

        db_size = self.db_path.stat().st_size if self.db_path.exists() else 0
        return {
            "db_path": str(self.db_path),
            "db_size_bytes": db_size,
            "dict_count": dict_count,
            "vocab_count": vocab_count,
            "link_count": link_count,
            "due_count": due_count,
            "today_reviews": today_reviews,
            "statuses": statuses,
            "dict_sources": dict_sources,
            "dict_tags": sorted(
                [{"tag": k, "count": v} for k, v in tag_counts.items()],
                key=lambda x: (-x["count"], x["tag"]),
            ),
        }

    def export_json(self) -> dict:
        with self.lock:
            words = self.list_words(limit=100000)
            links = [
                dict(r)
                for r in self.conn.execute(
                    """
                    SELECT l.*, sw.word AS source_word, tw.word AS target_word
                    FROM word_links l
                    JOIN words sw ON sw.id = l.source_word_id
                    JOIN words tw ON tw.id = l.target_word_id
                    """
                ).fetchall()
            ]
            return {
                "exported_at": int(time.time()),
                "db_path": str(self.db_path),
                "words": words,
                "links": links,
            }


def make_handler(db: VocabDatabase, static_dir: Path):
    class VocabHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            # Keep stdout quiet unless error
            pass

        def _send_json(self, payload: dict | list, status: int = 200) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _send_bytes(self, data: bytes, content_type: str, download_name: str = "") -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if download_name:
                self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
            self.end_headers()
            self.wfile.write(data)

        def _read_json_body(self) -> dict:
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)

            try:
                if path == "/api/health":
                    return self._send_json(
                        {
                            "ok": True,
                            "service": "snote.vocab-trainer",
                            "version": SERVER_VERSION,
                            "pid": os.getpid(),
                        }
                    )
                if path == "/api/stats":
                    return self._send_json(db.get_stats())
                if path == "/api/dict/search":
                    q = qs.get("q", [""])[0]
                    tag = qs.get("tag", [""])[0]
                    limit = int(qs.get("limit", ["40"])[0])
                    rnd = qs.get("random", ["0"])[0] == "1"
                    return self._send_json(
                        {"items": db.lookup_dict(q, limit=limit, tag=tag, random_order=rnd)}
                    )
                if path == "/api/words":
                    q = qs.get("q", [""])[0]
                    status = qs.get("status", [""])[0]
                    tag = qs.get("tag", [""])[0]
                    return self._send_json({"items": db.list_words(q, status, tag)})
                if path.startswith("/api/words/"):
                    word_id = int(path.split("/")[3])
                    word = db.get_word_by_id(word_id)
                    if not word:
                        return self._send_json({"error": "Not found"}, 404)
                    word["links"] = db.get_word_links(word_id)
                    return self._send_json(word)
                if path == "/api/study/due":
                    ahead = qs.get("ahead", ["0"])[0] == "1"
                    limit = int(qs.get("limit", ["30"])[0])
                    return self._send_json({"cards": db.get_due_cards(limit=limit, include_ahead=ahead)})
                if path in ("/api/study/random", "/api/study/random-select"):
                    count = int(qs.get("count", ["20"])[0])
                    tag = qs.get("tag", [""])[0]
                    pool = qs.get("pool", ["all"])[0]
                    status = qs.get("status", [""])[0]
                    return self._send_json(
                        db.random_select_words(count=count, tag=tag, pool=pool, status=status)
                    )
                if path == "/api/graph":
                    center = qs.get("center", [""])[0]
                    center_id = int(center) if center.isdigit() else None
                    return self._send_json(db.get_graph(center_id=center_id))
                if path == "/api/db/download":
                    db.conn.commit()
                    data = db.db_path.read_bytes()
                    return self._send_bytes(data, "application/octet-stream", "vocab.db")
                if path == "/api/db/export-json":
                    data = json.dumps(db.export_json(), ensure_ascii=False, indent=2).encode("utf-8")
                    return self._send_bytes(data, "application/json; charset=utf-8", "vocab-backup.json")

                # Static assets
                rel = "index.html" if path == "/" else path.lstrip("/")
                target = (static_dir / rel).resolve()
                if not str(target).startswith(str(static_dir.resolve())) or not target.is_file():
                    self.send_error(404)
                    return
                ctype = "text/html; charset=utf-8"
                if target.suffix == ".css":
                    ctype = "text/css; charset=utf-8"
                elif target.suffix == ".js":
                    ctype = "application/javascript; charset=utf-8"
                return self._send_bytes(target.read_bytes(), ctype)
            except Exception as exc:
                return self._send_json({"error": str(exc)}, 400)

        def do_POST(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json_body()
                if path == "/api/words":
                    word = db.add_or_get_word(
                        word=body.get("word", ""),
                        phonetic=body.get("phonetic", ""),
                        pos=body.get("pos", ""),
                        meaning_zh=body.get("meaning_zh", ""),
                        meaning_en=body.get("meaning_en", ""),
                        examples=body.get("examples"),
                        notes=body.get("notes", ""),
                        tags=body.get("tags"),
                        source_dict=body.get("source_dict", ""),
                    )
                    word["links"] = db.get_word_links(word["id"])
                    return self._send_json(word, 201)
                if path == "/api/study/review":
                    res = db.submit_review(int(body["word_id"]), int(body["rating"]))
                    return self._send_json(res)
                if path == "/api/study/smart-select":
                    res = db.smart_select_words(
                        count=int(body.get("count", 20)),
                        tag=str(body.get("tag", "")),
                        fill_from_dict=bool(body.get("fill_from_dict", True)),
                    )
                    return self._send_json(res)
                if path in ("/api/study/random-select", "/api/study/random"):
                    res = db.random_select_words(
                        count=int(body.get("count", 20)),
                        tag=str(body.get("tag", "")),
                        pool=str(body.get("pool", "all")),
                        status=str(body.get("status", "")),
                    )
                    return self._send_json(res)
                if path == "/api/shutdown":
                    self._send_json({"shutting_down": True, "pid": os.getpid()})
                    threading.Thread(target=self.server.shutdown, daemon=True).start()
                    return
                if path == "/api/links":
                    target_id = body.get("target_word_id")
                    if not target_id and body.get("target_word"):
                        target_obj = db.add_or_get_word(body["target_word"])
                        target_id = target_obj["id"]
                    links = db.add_relation_link(
                        int(body["source_word_id"]),
                        int(target_id),
                        str(body.get("relation_type", "synonym")),
                        str(body.get("context", "")),
                    )
                    return self._send_json(links)
                if path == "/api/links/mention":
                    updated = db.link_unlinked_mention(
                        int(body["source_word_id"]), str(body["target_word"])
                    )
                    if not updated:
                        return self._send_json({"error": "Word not found"}, 404)
                    updated["links"] = db.get_word_links(updated["id"])
                    return self._send_json(updated)
                if path == "/api/dict/import-path":
                    file_path = Path(str(body.get("path", "")).strip()).expanduser()
                    if not file_path.is_file():
                        return self._send_json({"error": f"找不到文件：{file_path}"}, 404)
                    text = file_path.read_text(encoding="utf-8-sig", errors="replace")
                    res = db.import_dictionary_text(text, file_path.name, str(body.get("source", "")))
                    return self._send_json(res)
                if path == "/api/dict/import-content":
                    res = db.import_dictionary_text(
                        str(body.get("content", "")),
                        str(body.get("filename", "custom.txt")),
                        str(body.get("source", "")),
                    )
                    return self._send_json(res)
                if path == "/api/deck/add-tag":
                    added = db.add_deck_by_tag(
                        str(body.get("tag", "")),
                        int(body.get("limit", 25)),
                        bool(body.get("random", False)),
                    )
                    return self._send_json({"added": added})
                return self._send_json({"error": "Unknown endpoint"}, 404)
            except Exception as exc:
                return self._send_json({"error": str(exc)}, 400)

        def do_PUT(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                if path.startswith("/api/words/"):
                    word_id = int(path.split("/")[3])
                    body = self._read_json_body()
                    updated = db.update_word(word_id, body)
                    if not updated:
                        return self._send_json({"error": "Word not found"}, 404)
                    updated["links"] = db.get_word_links(word_id)
                    return self._send_json(updated)
                return self._send_json({"error": "Unknown endpoint"}, 404)
            except Exception as exc:
                return self._send_json({"error": str(exc)}, 400)

        def do_DELETE(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                if path.startswith("/api/words/"):
                    word_id = int(path.split("/")[3])
                    ok = db.delete_word(word_id)
                    return self._send_json({"deleted": ok})
                if path.startswith("/api/links/"):
                    link_id = int(path.split("/")[3])
                    ok = db.remove_relation_link(link_id)
                    return self._send_json({"deleted": ok})
                return self._send_json({"error": "Unknown endpoint"}, 404)
            except Exception as exc:
                return self._send_json({"error": str(exc)}, 400)

    return VocabHandler


class ExclusiveThreadingHTTPServer(ThreadingHTTPServer):
    """
    Prevent Windows SO_REUSEADDR multi-process port hijacking where stale and new
    vocab_server.py processes simultaneously listen on 127.0.0.1:8790.
    """

    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def reclaim_stale_port_on_windows(port: int) -> None:
    opener = urllib.parse.urlparse  # keep stdlib reference clean
    import urllib.request

    no_proxy = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/shutdown",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        no_proxy.open(req, timeout=1.2).read()
        time.sleep(0.3)
    except Exception:
        pass

    if os.name != "nt":
        return

    try:
        out = subprocess.check_output(
            ["netstat", "-ano", "-p", "TCP"], text=True, errors="ignore"
        )
        my_pid = os.getpid()
        pids: set[int] = set()
        target_token = f"127.0.0.1:{port}"
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 5 and parts[1] == target_token and parts[3].upper() == "LISTENING":
                if parts[4].isdigit():
                    pid = int(parts[4])
                    if pid > 0 and pid != my_pid:
                        pids.add(pid)
        for pid in pids:
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        if pids:
            time.sleep(0.3)
    except Exception:
        pass


def main():
    parser = argparse.ArgumentParser(description="SNote Vocabulary Trainer Server")
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--vault", default="")
    parser.add_argument("--db", default="")
    args = parser.parse_args()

    plugin_dir = Path(__file__).resolve().parent
    db_path = resolve_db_path(plugin_dir, args.vault, args.db)
    builtin_dict_path = plugin_dir / "builtin_dict.json"
    static_dir = plugin_dir / "static"

    db = VocabDatabase(db_path=db_path, builtin_dict_path=builtin_dict_path)
    handler = make_handler(db, static_dir)
    try:
        server = ExclusiveThreadingHTTPServer(("127.0.0.1", args.port), handler)
    except OSError:
        reclaim_stale_port_on_windows(args.port)
        server = ExclusiveThreadingHTTPServer(("127.0.0.1", args.port), handler)

    print(f"[snote.vocab-trainer v{SERVER_VERSION}] Listening on http://127.0.0.1:{args.port} (pid={os.getpid()})", flush=True)
    print(f"[snote.vocab-trainer] Database: {db_path}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        db.close()


if __name__ == "__main__":
    main()
