"""add cleared_at to alert_conditions

Revision ID: a7c2e9f4b1d8
Revises: f6b1d8e4a2c3
Create Date: 2026-11-13 16:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a7c2e9f4b1d8'
down_revision: Union[str, Sequence[str], None] = 'f6b1d8e4a2c3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Quando uma condição já avisada deixou de valer; nula enquanto vale.
    Coluna nova e nula: as linhas existentes continuam valendo como antes."""
    with op.batch_alter_table("alert_conditions") as batch:
        batch.add_column(sa.Column("cleared_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table("alert_conditions") as batch:
        batch.drop_column("cleared_at")
