"""Money sitting in the brokers' accounts.

Part of the patrimony on screen, never of the returns: TWR, TIR, risk and
targets measure what is invested. Mixing the balance in would turn every
deposit and withdrawal into a flow the ledger does not have.
"""

import hashlib
from collections import Counter
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.cash import CashBalance, CashEntry
from app.models.enums import Operation, Source
from app.models.transaction import Transaction
from app.parsers.avenue import CashLine

ZERO = Decimal("0")


@dataclass
class Cash:
    brl: Decimal | None  # None: no balance was ever given
    brl_as_of: date | None
    usd: Decimal | None
    usd_as_of: date | None


def store_avenue_cash(db: Session, lines: list[CashLine]) -> int:
    """Add the statement lines not seen yet. Exports overlap, and one day can
    hold identical lines, so the hash carries the occurrence index within the
    file — the same rule the transaction importer uses."""
    seen: Counter[tuple] = Counter()
    fresh: dict[str, CashLine] = {}
    for line in lines:
        key = (line.date, line.settled, line.description, line.amount)
        payload = "|".join(
            [line.date.isoformat(), line.settled.isoformat(), line.description,
             f"{line.amount:.2f}", str(seen[key])]
        )
        seen[key] += 1
        fresh[hashlib.sha256(payload.encode()).hexdigest()] = line
    known = set(db.execute(select(CashEntry.entry_hash)).scalars())
    added = 0
    for entry_hash, line in fresh.items():
        if entry_hash in known:
            continue
        db.add(
            CashEntry(
                date=line.date, description=line.description[:200],
                amount=line.amount, entry_hash=entry_hash,
            )
        )
        added += 1
    db.commit()
    return added


def store_brl_balance(db: Session, as_of: date, amount: Decimal, typed: bool) -> None:
    db.add(CashBalance(as_of=as_of, amount=amount, typed=typed))
    db.commit()


def current_cash(db: Session) -> Cash:
    balance = db.execute(
        select(CashBalance).order_by(CashBalance.as_of.desc(), CashBalance.id.desc()).limit(1)
    ).scalar()
    amounts = list(db.execute(select(CashEntry.amount)).scalars())
    return Cash(
        brl=balance.amount if balance else None,
        brl_as_of=balance.as_of if balance else None,
        usd=sum(amounts, ZERO) if amounts else None,
        usd_as_of=db.execute(select(func.max(CashEntry.date))).scalar(),
    )


def cash_warnings(db: Session) -> list[str]:
    """A B3 trade newer than the XP balance: the same money would count as
    cash and as shares (or, on a sale, not at all)."""
    cash = current_cash(db)
    if cash.brl_as_of is None:
        return []
    newest = db.execute(
        select(func.max(Transaction.date)).where(
            Transaction.source == Source.cei,
            Transaction.operation.in_((Operation.buy, Operation.sell)),
        )
    ).scalar()
    if newest is None or newest <= cash.brl_as_of:
        return []
    return [
        f"Caixa: o saldo em reais é de {cash.brl_as_of:%d/%m/%Y} e há negócio na B3 em "
        f"{newest:%d/%m/%Y}. Atualize o saldo da XP em Importar."
    ]
