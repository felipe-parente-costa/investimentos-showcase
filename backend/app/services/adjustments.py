"""Which ledger rows are bookkeeping and not something the user did.

Three kinds, hidden from the default view and always one click away
(nothing is ever removed from the ledger):
- `transfer` and `custody_transfer`: the legs of a stock loan, a ticker
  conversion, coins moved between wallets;
- manual legs written to correct the book, tagged "[...]" in the notes —
  except a real trade the source omitted, entered with its broker note;
- the imported row such a leg cancels. A loan return read as a purchase is
  undone by a purchase of minus the same quantity: hiding only the undo
  would leave the false purchase on screen, posing as a real one.
"""

from collections.abc import Iterable
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import Operation, Source
from app.models.transaction import Transaction

MOVES = (Operation.transfer, Operation.custody_transfer)
TRADES = (Operation.buy, Operation.sell)
# The broker truncates the average price to cents; a +1/-1 pair reproduces it.
ROUNDING_PAIR = "par de truncagem"
# Avenue prints two decimals of a fractional trade (services/avenue_precision).
EXACT_QUANTITY = "[quantidade-exata-avenue]"


def is_correction_leg(tx: Transaction) -> bool:
    """A manual leg that corrects the book; a trade the user typed in is
    not one, nor a real sale the B3 export omitted (tagged, but with its
    own positive quantity and price)."""
    notes = (tx.notes or "").lstrip()
    if tx.source is not Source.manual or not notes.startswith("["):
        return False
    if tx.operation in TRADES and tx.quantity > 0:
        return ROUNDING_PAIR in notes or notes.startswith(EXACT_QUANTITY)
    return True


def _key(tx: Transaction, quantity: Decimal) -> tuple:
    return (tx.ticker, tx.operation, tx.date, quantity, tx.unit_price)


def adjustment_ids(transactions: Iterable[Transaction]) -> set[str]:
    rows = list(transactions)
    hidden: set[str] = set()
    undone: dict[tuple, int] = {}
    for tx in rows:
        if tx.operation in MOVES:
            hidden.add(tx.id)
        elif is_correction_leg(tx):
            hidden.add(tx.id)
            if tx.operation in TRADES and tx.quantity < 0:
                key = _key(tx, -tx.quantity)
                undone[key] = undone.get(key, 0) + 1
    for tx in rows:
        key = _key(tx, tx.quantity)
        if tx.id not in hidden and undone.get(key):
            undone[key] -= 1
            hidden.add(tx.id)
    return hidden


def load_adjustment_ids(db: Session) -> set[str]:
    return adjustment_ids(db.execute(select(Transaction)).scalars())
