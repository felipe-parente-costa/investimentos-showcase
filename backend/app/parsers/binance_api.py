"""Binance account history read from the API, as rows for the importer.

The spot exports only ever carried trades on the order book. The account
also moved through three things they never showed, found on 2026-11-13
when the API was first read: purchases by Convert (BRL -> crypto, 2023),
purchases by "Comprar cripto" (fiat payments, 2024-2025) and the
withdrawals to the cold wallet, with their network fees. With them the
book's crypto positions match the account and the cold wallet to the
satoshi.

Each function takes the API's own JSON (lists of dicts, fields as Binance
names them) and returns ParsedTransactions, so everything goes through the
same importer and hash as the file imports:

- trades (/api/v3/myTrades) mirror a Trade History row exactly — UTC date,
  price, quantity net of a fee paid in the base asset, the fee in the quote
  currency — so a fill already imported from a file hashes the same and is
  not imported twice;
- a Convert or a fiat payment from BRL is a purchase at the BRL it cost;
- a withdrawal of a tracked coin is a custody transfer of the amount sent
  (hot -> cold) plus a sale of the network fee at price zero: the fee is a
  loss in the result, not money taken out.

What has no real sample yet is reported, never guessed: crypto deposits,
staking/Earn rewards, conversions between two cryptos or out to BRL.
"""

from datetime import date, datetime, timezone
from decimal import Decimal

from app.models.enums import AssetClass, Custody, Operation
from app.parsers.base import ParseResult, ParsedTransaction, SkippedRow

ZERO = Decimal("0")
TRACKED = {"BTC", "ETH"}
STABLE = {"USDT", "FDUSD", "BUSD", "USDC"}
QUOTES = ("BRL", "USDT")
WITHDRAWAL_DONE = 6  # Binance status code for a completed withdrawal
FIAT_DONE = "Completed"
CONVERT_DONE = "SUCCESS"


def _utc_date(milliseconds: int) -> date:
    return datetime.fromtimestamp(int(milliseconds) / 1000, tz=timezone.utc).date()


def _split_symbol(symbol: str) -> tuple[str, str] | None:
    for quote in QUOTES:
        if symbol.endswith(quote) and len(symbol) > len(quote):
            return symbol[: -len(quote)], quote
    return None


def parse_trades(symbol: str, trades: list[dict]) -> ParseResult:
    result = ParseResult(transactions=[], skipped=[])
    pair = _split_symbol(symbol)
    if pair is None:
        result.skipped.append(SkippedRow(0, symbol, "par sem cotação em BRL ou USDT"))
        return result
    base, quote = pair
    for index, trade in enumerate(trades):
        if base not in TRACKED:
            result.skipped.append(SkippedRow(index, symbol, f"{base} não rastreado"))
            continue
        quantity = Decimal(trade["qty"])
        price = Decimal(trade["price"])
        commission = Decimal(trade["commission"])
        fee_asset = trade["commissionAsset"]
        notes = f"Binance API {symbol} {'BUY' if trade['isBuyer'] else 'SELL'} trade {trade['id']} order {trade['orderId']}"
        fees = ZERO
        if fee_asset == base:
            quantity -= commission
            fees = commission * price
        elif fee_asset == quote:
            fees = commission
        elif commission:
            notes += f"; fee {commission}{fee_asset} not converted"
        result.transactions.append(
            ParsedTransaction(
                row=index,
                date=_utc_date(trade["time"]),
                ticker=base,
                asset_name=None,
                asset_class=AssetClass.crypto,
                operation=Operation.buy if trade["isBuyer"] else Operation.sell,
                quantity=quantity,
                unit_price=price,
                total_value=Decimal(trade["quoteQty"]),
                notes=notes,
                currency=quote,
                fees=fees,
                institution="Binance",
                custody=Custody.binance,
            )
        )
    return result


def parse_converts(rows: list[dict]) -> ParseResult:
    result = ParseResult(transactions=[], skipped=[])
    for index, row in enumerate(rows):
        source, target = row["fromAsset"], row["toAsset"]
        if row.get("orderStatus") != CONVERT_DONE:
            continue
        if source in STABLE and target in STABLE:
            continue  # stablecoin to stablecoin: no tracked position moves
        if source != "BRL" or target not in TRACKED:
            result.skipped.append(
                SkippedRow(index, f"Convert {source}->{target}", "conversão fora de BRL->cripto: lançar manualmente")
            )
            continue
        spent = Decimal(row["fromAmount"])
        received = Decimal(row["toAmount"])
        result.transactions.append(
            ParsedTransaction(
                row=index,
                date=_utc_date(row["createTime"]),
                ticker=target,
                asset_name=None,
                asset_class=AssetClass.crypto,
                operation=Operation.buy,
                quantity=received,
                unit_price=spent / received,
                total_value=spent,
                notes=f"Binance API Convert {source}->{target} order {row['orderId']}",
                currency="BRL",
                institution="Binance",
                custody=Custody.binance,
            )
        )
    return result


def parse_fiat_payments(rows: list[dict]) -> ParseResult:
    """"Comprar cripto" with BRL: `sourceAmount` is what left the account,
    `totalFee` the part of it that was a fee."""
    result = ParseResult(transactions=[], skipped=[])
    for index, row in enumerate(rows):
        if row.get("status") != FIAT_DONE:
            continue
        coin, fiat = row["cryptoCurrency"], row["fiatCurrency"]
        if coin not in TRACKED or fiat != "BRL":
            result.skipped.append(SkippedRow(index, f"Comprar cripto {fiat}->{coin}", "fora de BRL->cripto rastreada"))
            continue
        spent = Decimal(row["sourceAmount"])
        fee = Decimal(row.get("totalFee") or "0")
        received = Decimal(row["obtainAmount"])
        result.transactions.append(
            ParsedTransaction(
                row=index,
                date=_utc_date(row["createTime"]),
                ticker=coin,
                asset_name=None,
                asset_class=AssetClass.crypto,
                operation=Operation.buy,
                quantity=received,
                unit_price=(spent - fee) / received,
                total_value=spent,
                notes=f"Binance API Comprar cripto {fiat}->{coin} order {row['orderNo']}",
                currency="BRL",
                fees=fee,
                institution="Binance",
                custody=Custody.binance,
            )
        )
    return result


def parse_withdrawals(rows: list[dict]) -> ParseResult:
    result = ParseResult(transactions=[], skipped=[])
    for index, row in enumerate(rows):
        if int(row.get("status", -1)) != WITHDRAWAL_DONE:
            continue
        coin = row["coin"]
        if coin not in TRACKED:
            result.skipped.append(SkippedRow(index, f"Saque {coin}", f"{coin} não rastreado"))
            continue
        day = (
            datetime.strptime(row["applyTime"], "%Y-%m-%d %H:%M:%S")
            .replace(tzinfo=timezone.utc)
            .date()
        )
        sent = Decimal(row["amount"])
        fee = Decimal(row.get("transactionFee") or "0")
        label = f"Binance API saque {coin} {row.get('network', '')} {row['applyTime']} UTC"
        result.transactions.append(
            ParsedTransaction(
                row=index,
                date=day,
                ticker=coin,
                asset_name=None,
                asset_class=AssetClass.crypto,
                operation=Operation.custody_transfer,
                quantity=sent,
                unit_price=ZERO,
                total_value=ZERO,
                notes=f"{label}: envio para a carteira fria",
                currency="BRL",
                institution="Binance",
                custody_from=Custody.binance,
                custody_to=Custody.cold_wallet,
            )
        )
        if fee > 0:
            result.transactions.append(
                ParsedTransaction(
                    row=index,
                    date=day,
                    ticker=coin,
                    asset_name=None,
                    asset_class=AssetClass.crypto,
                    operation=Operation.sell,
                    quantity=fee,
                    unit_price=ZERO,
                    total_value=ZERO,
                    notes=f"{label}: taxa de rede (perda)",
                    currency="BRL",
                    institution="Binance",
                    custody=Custody.binance,
                )
            )
    return result


def unsupported(deposits: list[dict], rewards: list[dict]) -> list[SkippedRow]:
    """Movements with no real sample to map from: reported, not imported."""
    rows = [
        SkippedRow(index, f"Depósito {d.get('coin')}", "depósito de cripto: origem a confirmar, lançar manualmente")
        for index, d in enumerate(deposits)
    ]
    rows += [
        SkippedRow(index, f"Rendimento {r.get('asset')}", "staking/Earn: sem amostra real ainda, lançar manualmente")
        for index, r in enumerate(rewards)
    ]
    return rows
