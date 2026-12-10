"""Use the same work and database cues as the local draft preview."""

import json
import re
import unicodedata
from ..config import settings

RULES = {
    k: re.compile(v, re.I)
    for k, v in json.loads(
        (settings.root / "data/composer-intent.json").read_text(encoding="utf8")
    ).items()
}
FORMATS = {
    "pdf": "pdf",
    "word": "docx",
    "docx": "docx",
    "markdown": "md",
    "md": "md",
    "txt": "txt",
    "纯文本": "txt",
}
FORMAT_RE = re.compile(
    r"(?:docx|word|pdf|markdown|(?<![a-z])md(?![a-z])|txt|纯文本)", re.I
)


def classify(text):
    q = unicodedata.normalize("NFKC", text).strip()
    envelope = re.split(r"(?:正文|原文|内容)\s*[:：]", q, 1)[0]
    positive = RULES["neg"].sub("", envelope)
    clauses = [
        s.strip()
        for s in re.split(r"[，,。；;！!\n]|(?:而是|但请|然后请)", positive)
        if s.strip() and not RULES["concept"].search(s)
    ]
    text = "，".join(clauses)
    doc = bool(RULES["document"].search(text))
    drive = bool(RULES["drive"].search(text))
    db = bool(RULES["database"].search(text))
    if not (doc or drive or db):
        return {}
    formats = (
        list(
            dict.fromkeys(FORMATS[m.group().lower()] for m in FORMAT_RE.finditer(text))
        )
        if doc
        else []
    )
    return {
        "document": doc,
        "formats": formats or (["docx"] if doc else []),
        "drive": drive,
        "database": db,
        "positive": text,
        "mode": "work" if doc or drive else "retrieval",
    }
