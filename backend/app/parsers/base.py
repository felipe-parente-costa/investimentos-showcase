"""Shared types for broker/exchange file parsers."""

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from app.models.enums import AssetClass, Custody, Indexer, Operation


@dataclass
class ParsedTransaction:
    row: int
    date: date
    ticker: str
    asset_name: str | None
    asset_class: AssetClass
    operation: Operation
    quantity: Decimal
    unit_price: Decimal
    total_value: Decimal
    notes: str
    # Quote currency of the row when the file mixes currencies (e.g. Binance
    # pairs); None means "use the import default".
    currency: str | None = None
    fees: Decimal = Decimal("0")
    institution: str | None = None
    custody: Custody | None = None
    indexer: Indexer | None = None
    # custody_transfer only: where the quantity leaves and lands.
    custody_from: Custody | None = None
    custody_to: Custody | None = None


@dataclass
class SkippedRow:
    row: int
    movement_type: str
    reason: str


@dataclass
class ParserWarning:
    """A row the parser keeps as-is but flags for manual reconciliation.

    Used when the source data is insufficient to resolve a case
    deterministically (e.g. a priced stock-lending return leg that is
    indistinguishable from a real trade) — the parser signals, it does not
    guess.
    """

    row: int
    ticker: str
    date: date
    quantity: Decimal
    message: str
    # "lending": a priced leg the lending reconciler may still explain away.
    # "unmapped": a movement type the parser does not know, so the row was
    # NOT imported — it stands whatever the reconciler concludes.
    kind: str = "lending"


@dataclass
class PositionAssertion:
    """What the source claims a position was on a date — never a movement.

    B3 states these as `Atualização` rows. They restate a holding instead of
    changing it (checked against the broker: the rows assert exactly the
    positions the account holds), so importing one
    as a credit invents shares. Kept out of the ledger and compared with the
    book instead, which turns them into a drift detector.
    """

    row: int
    ticker: str
    date: date
    quantity: Decimal
    # The same file carries `Empréstimo` rows for this ticker, where the
    # assertion is the lent lot rather than the whole position (part of the
    # shares held) — not comparable, so not worth a warning.
    lending_ticker: bool = False


@dataclass
class ParseResult:
    transactions: list[ParsedTransaction]
    skipped: list[SkippedRow]
    warnings: list[ParserWarning] = field(default_factory=list)
    assertions: list[PositionAssertion] = field(default_factory=list)


class ParseError(Exception):
    pass
