"""Admin operations: trigger a database backup on demand, report backup age."""

from datetime import datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.services.backup import BackupError, BackupFileInfo, backup_status, create_backup

router = APIRouter(prefix="/admin")


class BackupOut(BaseModel):
    filename: str
    size_bytes: int
    total_backups: int
    deleted: list[str]
    mirror_path: str | None = None
    mirror_error: str | None = None


@router.post("/backup", response_model=BackupOut)
def trigger_backup() -> BackupOut:
    try:
        result = create_backup()
    except BackupError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return BackupOut(
        filename=result.path.name,
        size_bytes=result.size_bytes,
        total_backups=result.total_backups,
        deleted=result.deleted,
        mirror_path=str(result.mirror_path) if result.mirror_path else None,
        mirror_error=result.mirror_error,
    )


class BackupFileOut(BaseModel):
    filename: str
    saved_at: datetime


class BackupStatusOut(BaseModel):
    latest: BackupFileOut | None
    mirror_configured: bool
    mirror_latest: BackupFileOut | None
    warnings: list[str]


def _file_out(info: BackupFileInfo | None) -> BackupFileOut | None:
    return BackupFileOut(filename=info.filename, saved_at=info.saved_at) if info else None


@router.get("/backup/status", response_model=BackupStatusOut)
def get_backup_status() -> BackupStatusOut:
    status = backup_status()
    return BackupStatusOut(
        latest=_file_out(status.latest),
        mirror_configured=status.mirror_configured,
        mirror_latest=_file_out(status.mirror_latest),
        warnings=status.warnings,
    )
