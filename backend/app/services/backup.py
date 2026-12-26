"""SQLite database backup with daily rotation.

Uses SQLite's online backup API (not a raw file copy) so the snapshot is
consistent even if the app is mid-write. Backups are named
`portfolio-YYYY-MM-DD.db`; the ISO date makes lexicographic order match
chronological order, so rotation just keeps the newest N filenames.
Only exact `portfolio-YYYY-MM-DD.db` names belong to the rotation: manual
snapshots like `portfolio-pre-reimport-....db` share the prefix but must
neither be deleted by it nor take one of the N slots.

Manual snapshots have their own rule, by age: each daily backup deletes
the ones older than `backup_manual_keep_days` (60). They exist to undo a
change while it is fresh; months later the daily rotation and the mirror
cover that, and 75 of them had piled up to 1.75 GB. Only *.db files
directly in the local backup dir; the mirror holds daily backups only.
"""

import re
import shutil
import sqlite3
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from app.core.config import settings

BACKUP_PREFIX = "portfolio-"
STALE_AFTER = timedelta(hours=48)
SAO_PAULO = ZoneInfo("America/Sao_Paulo")
_DAILY_NAME = re.compile(r"portfolio-\d{4}-\d{2}-\d{2}\.db")


class BackupError(Exception):
    pass


@dataclass
class BackupResult:
    path: Path
    size_bytes: int
    total_backups: int
    deleted: list[str]
    mirror_path: Path | None = None
    mirror_error: str | None = None
    manual_deleted: list[str] = field(default_factory=list)


def sqlite_path() -> Path:
    url = settings.database_url
    if not url.startswith("sqlite:///"):
        raise BackupError("Backup automático só é suportado para SQLite.")
    return Path(url.split("sqlite:///", 1)[1])


def create_backup(
    db_path: Path | None = None,
    backup_dir: Path | None = None,
    keep: int | None = None,
    on: date | None = None,
    mirror_dir: Path | None = None,
) -> BackupResult:
    db_path = db_path or sqlite_path()
    backup_dir = backup_dir or settings.backup_dir
    keep = settings.backup_keep if keep is None else keep
    if not db_path.exists():
        raise BackupError(f"Banco de dados não encontrado: {db_path}")

    backup_dir.mkdir(parents=True, exist_ok=True)
    dest = backup_path_for(on or _today(), backup_dir)

    _sqlite_snapshot(db_path, dest)
    deleted = _rotate(backup_dir, keep)
    result = BackupResult(
        path=dest,
        size_bytes=dest.stat().st_size,
        total_backups=len(_list_backups(backup_dir)),
        deleted=deleted,
        manual_deleted=expire_manual_backups(backup_dir),
    )
    mirror_dir = mirror_dir or configured_mirror_dir()
    if mirror_dir is not None:
        # A failed mirror never undoes the local backup: it is reported and
        # the local file stands.
        try:
            mirror_dir.mkdir(parents=True, exist_ok=True)
            result.mirror_path = Path(shutil.copy2(dest, mirror_dir / dest.name))
            _rotate(mirror_dir, keep)
        except OSError as exc:
            result.mirror_error = str(exc)
    return result


def configured_mirror_dir() -> Path | None:
    raw = settings.backup_mirror_dir.strip()
    return Path(raw) if raw else None


def _today() -> date:
    return datetime.now(timezone.utc).date()


def backup_path_for(day: date, backup_dir: Path | None = None) -> Path:
    return (backup_dir or settings.backup_dir) / f"{BACKUP_PREFIX}{day.isoformat()}.db"


def backup_exists_for(day: date | None = None, backup_dir: Path | None = None) -> bool:
    return backup_path_for(day or _today(), backup_dir).exists()


def _sqlite_snapshot(src: Path, dest: Path) -> None:
    """Copy into a temporary file, check it, and only then take the name of
    the day's backup: an interrupted copy (the machine going to sleep half
    way) must not replace a good file with a truncated one."""
    partial = dest.with_name(dest.name + ".partial")
    partial.unlink(missing_ok=True)
    try:
        source = sqlite3.connect(str(src))
        try:
            target = sqlite3.connect(str(partial))
            try:
                source.backup(target)
                # The copy inherits the source's write-ahead mode; a backup
                # must be a single self-contained file.
                target.execute("PRAGMA journal_mode=DELETE").close()
                verdict = target.execute("PRAGMA quick_check").fetchone()[0]
            finally:
                target.close()
        finally:
            source.close()
        if verdict != "ok":
            raise BackupError(f"A cópia de segurança saiu corrompida: {verdict}")
        partial.replace(dest)
    finally:
        partial.unlink(missing_ok=True)


def _list_backups(backup_dir: Path) -> list[Path]:
    return sorted(
        p for p in backup_dir.glob(f"{BACKUP_PREFIX}*.db") if _DAILY_NAME.fullmatch(p.name)
    )


def _rotate(backup_dir: Path, keep: int) -> list[str]:
    if keep <= 0:
        return []
    backups = _list_backups(backup_dir)
    stale = backups[:-keep] if len(backups) > keep else []
    deleted: list[str] = []
    for old in stale:
        old.unlink()
        deleted.append(old.name)
    return deleted


def expire_manual_backups(
    backup_dir: Path,
    keep_days: int | None = None,
    now: datetime | None = None,
) -> list[str]:
    """Delete manual snapshots (any *.db directly in `backup_dir` that is
    not a daily backup) last modified more than `keep_days` ago."""
    keep_days = settings.backup_manual_keep_days if keep_days is None else keep_days
    if keep_days <= 0 or not backup_dir.is_dir():
        return []
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=keep_days)
    deleted: list[str] = []
    for path in sorted(backup_dir.glob("*.db")):
        if not path.is_file() or _DAILY_NAME.fullmatch(path.name):
            continue
        if datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc) < cutoff:
            path.unlink()
            deleted.append(path.name)
    return deleted


@dataclass
class BackupFileInfo:
    filename: str
    saved_at: datetime  # file mtime, UTC


@dataclass
class BackupStatus:
    latest: BackupFileInfo | None
    mirror_configured: bool
    mirror_latest: BackupFileInfo | None
    warnings: list[str]


def _newest(backup_dir: Path) -> BackupFileInfo | None:
    if not backup_dir.is_dir():
        return None
    backups = _list_backups(backup_dir)
    if not backups:
        return None
    # Newest by mtime, not by name: the cron overwrites today's file, and a
    # manual run keeps the name of its UTC day.
    newest = max(backups, key=lambda p: p.stat().st_mtime)
    saved = datetime.fromtimestamp(newest.stat().st_mtime, tz=timezone.utc)
    return BackupFileInfo(filename=newest.name, saved_at=saved)


def _age_warning(label: str, info: BackupFileInfo | None, now: datetime) -> str | None:
    if info is None:
        return f"Nenhum backup {label} encontrado."
    age = now - info.saved_at
    if age <= STALE_AFTER:
        return None
    local = info.saved_at.astimezone(SAO_PAULO)
    return (
        f"O backup {label} mais recente tem {age.days} dias "
        f"({local:%d/%m/%Y %H:%M}). O backup diário não está rodando."
    )


def backup_status(
    backup_dir: Path | None = None,
    mirror_dir: Path | None = None,
    now: datetime | None = None,
) -> BackupStatus:
    now = now or datetime.now(timezone.utc)
    latest = _newest(backup_dir or settings.backup_dir)
    mirror_dir = mirror_dir or configured_mirror_dir()
    mirror_latest = _newest(mirror_dir) if mirror_dir is not None else None
    warnings = [_age_warning("local", latest, now)]
    if mirror_dir is not None:
        warnings.append(_age_warning("externo", mirror_latest, now))
    return BackupStatus(
        latest=latest,
        mirror_configured=mirror_dir is not None,
        mirror_latest=mirror_latest,
        warnings=[w for w in warnings if w],
    )
