"""add allocation_targets

Revision ID: d4e7b2c9a1f6
Revises: c8d3a1f5e2b9
Create Date: 2026-11-13 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd4e7b2c9a1f6'
down_revision: Union[str, Sequence[str], None] = 'c8d3a1f5e2b9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Metas de alocação por segmento, definidas pelo usuário na tela
    Alocação. Começa vazia (sem metas). Tabela nova, nenhuma existente é
    tocada."""
    op.create_table(
        "allocation_targets",
        sa.Column("bucket", sa.String(length=20), nullable=False),
        sa.Column("target_pct", sa.Numeric(12, 8), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("bucket"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("allocation_targets")
