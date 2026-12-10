"""Quickly verify direct runtime requirements without contacting package indexes."""

import importlib.metadata
from pathlib import Path
import sys

from packaging.requirements import Requirement


def main():
    if sys.version_info[:2] != (3, 12):
        raise SystemExit("A4G 需要 Python 3.12")
    root = Path(__file__).resolve().parents[1]
    for line in (root / "requirements.txt").read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        requirement = Requirement(line)
        if requirement.marker and not requirement.marker.evaluate():
            continue
        version = importlib.metadata.version(requirement.name)
        if not requirement.specifier.contains(version):
            raise SystemExit(f"{requirement.name} 版本与本包不匹配")
    from cryptography.hazmat.primitives.asymmetric import rsa
    import fitz
    import jwt

    if not (rsa and fitz and jwt):
        raise SystemExit("缺少文档或身份认证依赖")


if __name__ == "__main__":
    main()
