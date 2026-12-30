"""Exact quantities for Avenue trades.

Avenue trades fractions but prints the quantity with two decimals, next to
the cash that really moved. Cash / price is the quantity that was traded:
summed that way a position sold out reaches zero, while the printed figures
can leave a hundredth of a share behind.

Imported rows are never rewritten, so each trade gets a manual correction leg
of (exact - printed) at the same price. The legs are derived: `sync` can run
any number of times and in any import order.
"""

import hashlib
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal
from typing import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import Operation, Source
from app.models.transaction import Transaction
from app.services.adjustments import EXACT_QUANTITY, TRADES
from app.services.portfolio import _engine_order

ZERO = Decimal("0")
HALF_CENT = Decimal("0.005")  # rounding of the cash and of the price
HALF_PRINTED = Decimal("0.005")  # rounding of the quantity
PLACES = Decimal("1e-10")  # the column's scale
QUANTITY_OPS = (Operation.split, Operation.bonus, Operation.transfer)


@dataclass
class SyncSummary:
    added: int = 0
    changed: int = 0


def is_exact_leg(tx: Transaction) -> bool:
    return tx.source is Source.manual and (tx.notes or "").startswith(EXACT_QUANTITY)


def exact_deltas(rows: Iterable[Transaction]) -> dict[str, Decimal]:
    """(exact - printed) by transaction id, for the Avenue trades that need
    it. `rows` is the whole ledger or any set of complete tickers."""
    held: dict[str, Decimal] = {}
    # How far off `held` can be: the cents rounded away in every trade.
    slack: dict[str, Decimal] = {}
    deltas: dict[str, Decimal] = {}
    for tx in sorted((r for r in rows if not is_exact_leg(r)), key=_engine_order):
        before = held.get(tx.ticker, ZERO)
        if tx.operation in QUANTITY_OPS:
            held[tx.ticker] = max(before + tx.quantity, ZERO)
            if tx.operation is Operation.split and before > 0:
                slack[tx.ticker] = slack.get(tx.ticker, ZERO) * held[tx.ticker] / before
            continue
        if tx.operation not in TRADES:
            continue
        quantity = tx.quantity
        if tx.source is Source.avenue and tx.unit_price > 0 and tx.total_value:
            exact = (tx.total_value / tx.unit_price).quantize(PLACES)
            error = HALF_CENT * (1 + exact) / tx.unit_price
            # Further apart than rounding explains: not ours to correct.
            if abs(exact - quantity) <= HALF_PRINTED + error:
                quantity = exact
                slack[tx.ticker] = slack.get(tx.ticker, ZERO) + error
                if tx.operation is Operation.sell and abs(before - exact) <= slack[tx.ticker]:
                    quantity = before  # sold everything: leave no dust
                if quantity != tx.quantity:
                    deltas[tx.id] = quantity - tx.quantity
        signed = quantity if tx.operation is Operation.buy else -quantity
        held[tx.ticker] = max(before + signed, ZERO)
        if held[tx.ticker] == 0:
            slack[tx.ticker] = ZERO
    return deltas


def sync_exact_quantities(db: Session) -> SyncSummary:
    """Create, update or drop the correction legs so they match the ledger."""
    tickers = select(Transaction.ticker).where(Transaction.source == Source.avenue)
    rows = list(
        db.execute(select(Transaction).where(Transaction.ticker.in_(tickers))).scalars()
    )
    legs = {tx.import_hash: tx for tx in rows if is_exact_leg(tx)}
    deltas = exact_deltas(rows)
    summary = SyncSummary()
    for tx in rows:
        delta = deltas.get(tx.id)
        if delta is None:
            continue
        key = hashlib.sha256(f"avenue-exact|{tx.import_hash}".encode()).hexdigest()
        leg = legs.pop(key, None)
        if leg is not None:
            if leg.quantity != delta:
                leg.quantity, leg.total_value = delta, delta * tx.unit_price
                summary.changed += 1
            continue
        db.add(
            Transaction(
                source=Source.manual,
                date=tx.date,
                ticker=tx.ticker,
                asset_name=tx.asset_name,
                asset_class=tx.asset_class,
                market=tx.market,
                institution=tx.institution,
                currency=tx.currency,
                operation=tx.operation,
                quantity=delta,
                unit_price=tx.unit_price,
                fees=ZERO,
                total_value=delta * tx.unit_price,
                import_hash=key,
                # Just before its trade: a total sale printed above what is
                # held would be clamped if the correction came after it.
                created_at=tx.created_at - timedelta(milliseconds=1),
                notes=(
                    f"{EXACT_QUANTITY} a Avenue informa {tx.quantity.normalize():f} com duas "
                    f"casas; o valor de US$ {tx.total_value:.2f} a US$ {tx.unit_price:.2f} "
                    f"dá {(tx.quantity + delta):.5f}"
                ),
            )
        )
        summary.added += 1
    for orphan in legs.values():
        db.delete(orphan)
        summary.changed += 1
    db.commit()
    return summary
