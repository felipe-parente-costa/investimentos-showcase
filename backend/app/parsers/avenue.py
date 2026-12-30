"""Parser for the Avenue account statement CSV export.

Layout: UTF-8 with BOM, header "Data transação,Data liquidação,Descrição,
Valor", plus "Saldo" in exports made before December 2026. Dates are dd/mm/yyyy; the Valor/Saldo columns use dot
decimals (USD), while quantities and prices inside the Portuguese
descriptions use comma decimals.

Mapping decisions (from the real statements):
- "Compra/Venda de {qty} {TICKER} a $ {price} cada" -> buy/sell. The
  Valor column is the actual settled cash and becomes total_value.
- "Cobrança de taxa de corretagem de {TICKER}" is a separate row; it is
  merged into the same-day trade of that ticker (fees belong in the cost
  basis). A fee without a matching trade is skipped with a reason.
- "Dividendos", "Imposto sobre dividendo" and "Estorno de imposto" are
  recorded as individual dividend rows with signed total_value, so the
  position's income nets out without fragile row pairing.
- Cash-only rows (câmbio, transferência para conta corrente, aluguel de
  ativo sem ticker) do not affect positions and are skipped.

Statements are newest-first and overlap between exports; rows are
reversed to chronological order and deduplicated by the import hash.
"""

import csv
import io
import re
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import BinaryIO

from app.models.enums import AssetClass, Operation
from app.parsers.base import ParseError, ParseResult, ParsedTransaction, SkippedRow

EXPECTED_HEADER = ["Data transação", "Data liquidação", "Descrição", "Valor"]
# The running balance was dropped from the export in December 2026; nothing
# here ever read it.
HEADERS = (EXPECTED_HEADER, [*EXPECTED_HEADER, "Saldo"])

TICKER = r"([A-Z][A-Z0-9.]{0,9})"
NUMBER = r"([\d.,]+)"

BUY_RE = re.compile(rf"^Compra de {NUMBER} {TICKER} a \$ {NUMBER} cada$")
SELL_RE = re.compile(rf"^Venda de {NUMBER} {TICKER} a \$ {NUMBER} cada$")
DIVIDEND_RE = re.compile(rf"^Dividendos de {TICKER}$")
TAX_RE = re.compile(rf"^Imposto sobre dividendo de {TICKER}$")
REFUND_RE = re.compile(rf"^Estorno de imposto sobre dividendo de {TICKER}$")
FEE_RE = re.compile(rf"^Cobrança de taxa de corretagem de {TICKER}$")

SKIP_DESCRIPTIONS = {
    "câmbio de real para dólar": "câmbio (dinheiro em conta), não muda a posição",
    "câmbio de dólar para real": "câmbio (dinheiro em conta), não muda a posição",
    "transferência para conta corrente": "retirada de dinheiro, não muda a posição",
    "rentabilidade de aluguel de ativo": "aluguel de ativo sem o ticker, não dá para atribuir",
    "estorno de imposto sobre dividendo de": "estorno de imposto sem o ticker, não dá para atribuir",
}


class AvenueParseError(ParseError):
    pass


@dataclass
class CashLine:
    date: date
    settled: date
    description: str
    amount: Decimal


def parse_avenue_cash(content: bytes) -> list[CashLine]:
    """Every line of the statement: the account balance is their sum."""
    return [line for _, line in _lines(content)]


def _lines(content: bytes) -> Iterator[tuple[int, CashLine]]:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise AvenueParseError("File is not UTF-8 text; expected the Avenue CSV") from exc

    reader = csv.reader(io.StringIO(text))
    header = next(reader, None)
    if header is None or [h.strip() for h in header] not in HEADERS:
        raise AvenueParseError(
            f"Colunas inesperadas: {', '.join(header or []) or 'arquivo vazio'}. "
            f"O extrato da Avenue traz {', '.join(EXPECTED_HEADER)}."
        )
    for row_number, row in enumerate(reader, start=2):
        if not row or all(not cell.strip() for cell in row):
            continue
        yield row_number, CashLine(
            date=datetime.strptime(row[0].strip(), "%d/%m/%Y").date(),
            settled=datetime.strptime(row[1].strip(), "%d/%m/%Y").date(),
            # Descriptions use a non-breaking space after "$" — not always.
            description=row[2].replace("\xa0", " ").strip(),
            amount=Decimal(row[3].strip()),
        )


def parse_avenue_csv(file: BinaryIO | bytes) -> ParseResult:
    if not isinstance(file, bytes):
        file = file.read()

    transactions: list[ParsedTransaction] = []
    skipped: list[SkippedRow] = []
    fees: list[tuple[int, str, Decimal, str]] = []  # row, ticker, amount, date key

    for row_number, line in _lines(file):
        trade_date, description, amount = line.date, line.description, line.amount
        key = description.lower()

        if key in SKIP_DESCRIPTIONS:
            skipped.append(SkippedRow(row_number, description, SKIP_DESCRIPTIONS[key]))
            continue

        if match := FEE_RE.match(description):
            fees.append((row_number, match.group(1), abs(amount), trade_date.isoformat()))
            continue

        if match := BUY_RE.match(description) or SELL_RE.match(description):
            operation = Operation.buy if description.startswith("Compra") else Operation.sell
            quantity = _pt_decimal(match.group(1))
            ticker = match.group(2)
            unit_price = _pt_decimal(match.group(3))
            transactions.append(
                ParsedTransaction(
                    row=row_number,
                    date=trade_date,
                    ticker=ticker,
                    asset_name=None,
                    asset_class=AssetClass.stock,
                    operation=operation,
                    quantity=quantity,
                    unit_price=unit_price,
                    total_value=abs(amount),
                    notes=f"Avenue: {description}",
                    currency="USD",
                    institution="Avenue",
                )
            )
            continue

        income_match = (
            DIVIDEND_RE.match(description)
            or TAX_RE.match(description)
            or REFUND_RE.match(description)
        )
        if income_match:
            transactions.append(
                ParsedTransaction(
                    row=row_number,
                    date=trade_date,
                    ticker=income_match.group(1),
                    asset_name=None,
                    asset_class=AssetClass.stock,
                    operation=Operation.dividend,
                    quantity=Decimal("0"),
                    unit_price=Decimal("0"),
                    total_value=amount,  # signed: taxes net against dividends
                    notes=f"Avenue: {description}",
                    currency="USD",
                    institution="Avenue",
                )
            )
            continue

        skipped.append(
            SkippedRow(row_number, description, "descrição não reconhecida")
        )

    _attach_fees(transactions, fees, skipped)
    # Statements are newest-first; reverse to chronological order.
    transactions.reverse()
    return ParseResult(transactions=transactions, skipped=skipped)


def _attach_fees(
    transactions: list[ParsedTransaction],
    fees: list[tuple[int, str, Decimal, str]],
    skipped: list[SkippedRow],
) -> None:
    trades = [
        t
        for t in transactions
        if t.operation in (Operation.buy, Operation.sell)
    ]
    for row_number, ticker, amount, date_key in fees:
        match = next(
            (
                t
                for t in trades
                if t.ticker == ticker and t.date.isoformat() == date_key and t.fees == 0
            ),
            None,
        )
        if match is None:
            skipped.append(
                SkippedRow(
                    row_number,
                    f"Cobrança de taxa de corretagem de {ticker}",
                    "taxa de corretagem sem negócio no mesmo dia",
                )
            )
            continue
        match.fees = amount
        match.notes += f"; corretagem $ {amount}"


def _pt_decimal(value: str) -> Decimal:
    # "1.234,56" -> 1234.56; quantities/prices inside descriptions use
    # Brazilian formatting even though the Valor column is dot-decimal.
    return Decimal(value.replace(".", "").replace(",", "."))
