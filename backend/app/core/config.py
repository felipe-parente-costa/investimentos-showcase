from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(BASE_DIR / ".env"), env_prefix="APP_")

    database_url: str = f"sqlite:///{BASE_DIR / 'investimentos.db'}"
    brapi_token: str = ""
    scheduler_enabled: bool = True
    backup_dir: Path = BASE_DIR / "backups"
    backup_keep: int = 30
    # Manual snapshots (any other *.db in backup_dir, e.g. the one taken
    # before a data change) are kept this many days, then deleted by the
    # daily backup. 0 = keep forever.
    backup_manual_keep_days: int = 60
    # Second copy of each backup outside the WSL virtual disk (e.g. a
    # /mnt/c path), so losing the ext4.vhdx does not take the backups with
    # it. Empty = off.
    backup_mirror_dir: str = ""
    # Binance read-only API key (Gerenciamento de API -> só "Habilitar
    # leitura"). Empty = the daily sync is off and the file import is the
    # only way in.
    binance_api_key: str = ""
    binance_api_secret: str = ""


settings = Settings()
