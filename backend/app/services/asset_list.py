"""Every asset the book ever held, open or closed, with what selling it
earned. Feeds the search box and the list of closed positions.

Realized profit is the plain result against the Brazilian average price, in
the asset's own currency, the same figure its page shows. No tax is worked
out of it. Reads the ledger only: no quotes, so it answers fast."""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import AssetClass, Market
from app.models.transaction import Transaction
from app.services.history import _holding_windows, today_sp
from app.services.portfolio import _engine_order, compute_positions, resolve_asset_class
from app.services.segments import segment_of

ZERO = Decimal("0")


@dataclass
class ListedAsset:
    ticker: str
    asset_name: str | None
    asset_class: AssetClass
    market: Market
    section: str | None  # br | us | crypto | rf
    currency: str
    is_open: bool
    first_date: date
    last_held: date | None  # None while open
    realized_pnl: Decimal
    income: Decimal


def list_assets(db: Session) -> list[ListedAsset]:
    """Open assets first, then the closed ones, latest exit on top."""
    ordered = sorted(db.execute(select(Transaction)).scalars(), key=_engine_order)
    if not ordered:
        return []
    windows = _holding_windows(ordered, today_sp())
    assets: dict[str, ListedAsset] = {}
    for position in compute_positions(ordered).positions.values():
        # One row per ticker: custodies are summed, as on the asset's page.
        asset = assets.get(position.ticker)
        if asset is None:
            asset_class = resolve_asset_class(position.ticker, position.asset_class)
            asset = assets[position.ticker] = ListedAsset(
                ticker=position.ticker,
                asset_name=position.asset_name,
                asset_class=asset_class,
                market=position.market,
                section=segment_of(position.market, asset_class),
                currency=position.currency,
                is_open=False,
                first_date=windows[position.ticker][0],
                last_held=windows[position.ticker][1],
                realized_pnl=ZERO,
                income=ZERO,
            )
        asset.asset_name = asset.asset_name or position.asset_name
        asset.is_open = asset.is_open or position.quantity != 0
        asset.realized_pnl += position.realized_pnl
        asset.income += position.income
    for asset in assets.values():
        if asset.is_open:
            asset.last_held = None
    listed = list(assets.values())
    return sorted((a for a in listed if a.is_open), key=lambda a: a.ticker) + sorted(
        (a for a in listed if not a.is_open),
        key=lambda a: (-(a.last_held or a.first_date).toordinal(), a.ticker),
    )
