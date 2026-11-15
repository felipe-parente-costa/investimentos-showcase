"""add dividend_events

Revision ID: c8d3a1f5e2b9
Revises: b7e2d4a9c1f3
Create Date: 2026-11-12 17:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c8d3a1f5e2b9'
down_revision: Union[str, Sequence[str], None] = 'b7e2d4a9c1f3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Proventos em dinheiro como o emissor anunciou à B3 (valor por cota,
    data-com, data de pagamento) — a base da agenda de proventos a receber.
    Começa vazia: o job diário a preenche a partir do suplemento público da
    B3. Tabela nova, nenhuma existente é tocada."""
    op.create_table(
        "dividend_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("ticker", sa.String(length=40), nullable=False),
        sa.Column("isin", sa.String(length=12), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("label", sa.String(length=40), nullable=False),
        sa.Column("rate", sa.Numeric(24, 10), nullable=False),
        sa.Column("approved_on", sa.Date(), nullable=True),
        sa.Column("record_date", sa.Date(), nullable=False),
        sa.Column("payment_date", sa.Date(), nullable=True),
        sa.Column("related_to", sa.String(length=60), nullable=True),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_dividend_events_ticker", "dividend_events", ["ticker"])
    op.create_index(
        "ix_dividend_events_ticker_record", "dividend_events", ["ticker", "record_date"]
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_dividend_events_ticker_record", table_name="dividend_events")
    op.drop_index("ix_dividend_events_ticker", table_name="dividend_events")
    op.drop_table("dividend_events")
