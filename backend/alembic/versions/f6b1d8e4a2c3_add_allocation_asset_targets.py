"""add allocation_asset_targets

Revision ID: f6b1d8e4a2c3
Revises: e5a9c3d7f1b2
Create Date: 2026-11-13 14:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f6b1d8e4a2c3'
down_revision: Union[str, Sequence[str], None] = 'e5a9c3d7f1b2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Metas por ativo dentro de cada segmento da alocação. Começa vazia.
    Tabela nova, nenhuma existente é tocada."""
    op.create_table(
        "allocation_asset_targets",
        sa.Column("bucket", sa.String(length=20), nullable=False),
        sa.Column("ticker", sa.String(length=40), nullable=False),
        sa.Column("target_pct", sa.Numeric(12, 8), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("bucket", "ticker"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("allocation_asset_targets")
