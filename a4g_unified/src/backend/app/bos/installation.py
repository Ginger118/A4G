"""Choose one coherent, installation-wide BOS data source per process."""
import os
from pathlib import Path

from ..config import settings


def private_directory() -> Path | None:
    directory = os.environ.get("A4G_BOS_PRIVATE_DIR", "").strip()
    return Path(directory).expanduser().resolve() if directory else None


def asset(name: str, teaching_path: str) -> Path:
    """Callers supply fixed filenames. A configured private profile is authoritative."""
    directory = private_directory()
    return directory / name if directory else settings.root / teaching_path


def sections_path() -> Path:
    directory = private_directory()
    if directory and (directory / "sections.sqlite3").is_file():
        return directory / "sections.sqlite3"
    return asset("sections.json", "data/demo-sections/sections.json")


def business_path() -> Path:
    return asset("section_business.json", "data/section_business.json")
