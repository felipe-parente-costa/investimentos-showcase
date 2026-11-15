"""add import_runs

Revision ID: b7e2d4a9c1f3
Revises: a1c4e9f6b2d7
Create Date: 2026-10-19 14:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7e2d4a9c1f3'
down_revision: Union[str, Sequence[str], None] = 'a1c4e9f6b2d7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Um registro por upload de arquivo de corretora, inserisse ou não
    linhas novas — base do card de frescor do razão. Começa vazio: até o
    primeiro import de cada fonte, o card cai no max(created_at)."""
    op.create_table(
        "import_runs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("imported_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("covers_until", sa.Date(), nullable=True),
        sa.Column("imported", sa.Integer(), nullable=False),
        sa.Column("duplicates", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_import_runs_source", "import_runs", ["source"])


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_import_runs_source", table_name="import_runs")
    op.drop_table("import_runs")
