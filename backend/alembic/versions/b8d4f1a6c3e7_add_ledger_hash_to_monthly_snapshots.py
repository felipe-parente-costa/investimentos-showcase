"""add ledger_hash to monthly_snapshots

Revision ID: b8d4f1a6c3e7
Revises: a7c2e9f4b1d8
Create Date: 2026-12-25 20:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b8d4f1a6c3e7'
down_revision: Union[str, Sequence[str], None] = 'a7c2e9f4b1d8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Fingerprint of the transactions a snapshot was computed from. Null on
    the existing rows: the reconciler recomputes each once and fills it."""
    with op.batch_alter_table("monthly_snapshots") as batch:
        batch.add_column(sa.Column("ledger_hash", sa.String(length=64), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table("monthly_snapshots") as batch:
        batch.drop_column("ledger_hash")
