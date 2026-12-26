"""CLI entrypoint: `python -m app.backup` creates a database backup now."""

from app.services.backup import BackupError, create_backup


def main() -> None:
    try:
        result = create_backup()
    except BackupError as exc:
        print(f"Backup falhou: {exc}")
        raise SystemExit(1)
    print(f"Backup criado: {result.path} ({result.size_bytes} bytes)")
    print(f"Total de backups: {result.total_backups}")
    if result.mirror_path:
        print(f"Cópia externa: {result.mirror_path}")
    if result.mirror_error:
        print(f"Cópia externa falhou: {result.mirror_error}")
    if result.deleted:
        print(f"Removidos na rotação: {', '.join(result.deleted)}")
    if result.manual_deleted:
        print(f"Backups manuais expirados: {', '.join(result.manual_deleted)}")


if __name__ == "__main__":
    main()
