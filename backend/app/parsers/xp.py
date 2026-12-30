"""Parser for the XP account statement ("Extrato da conta", .xlsx).

Only the balance is read: trades and income come from the B3 export. Layout:
a few header lines ("De: dd/mm/yyyy Até: dd/mm/yyyy"), then a table headed
Movimentação / Liquidação / Lançamento / Valor (R$) / Saldo (R$), newest line
first, each balance being the one below it plus the line's own value.
"""

import io
import re
import zipfile
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal

import openpyxl
from openpyxl.utils.exceptions import InvalidFileException

from app.parsers.base import ParseError

UNTIL_RE = re.compile(r"Até:\s*(\d{2}/\d{2}/\d{4})")
COLUMNS = ("Movimentação", "Valor (R$)", "Saldo (R$)")
CENTS = Decimal("0.01")


class XpParseError(ParseError):
    pass


@dataclass
class StatementBalance:
    as_of: date
    amount: Decimal


def parse_xp_balance(content: bytes) -> StatementBalance:
    try:
        sheet = openpyxl.load_workbook(io.BytesIO(content), data_only=True).worksheets[0]
    except (InvalidFileException, zipfile.BadZipFile, KeyError, OSError) as exc:
        raise XpParseError("O arquivo não é uma planilha .xlsx válida.") from exc

    until: date | None = None
    columns: list[int] | None = None
    lines: list[tuple[date, Decimal, Decimal]] = []
    for row in sheet.iter_rows(values_only=True):
        if columns is None:
            for cell in row:
                if isinstance(cell, str) and (match := UNTIL_RE.search(cell)):
                    until = datetime.strptime(match.group(1), "%d/%m/%Y").date()
            names = [cell.strip() if isinstance(cell, str) else cell for cell in row]
            if all(name in names for name in COLUMNS):
                columns = [names.index(name) for name in COLUMNS]
            continue
        moved, value, balance = (row[index] for index in columns)
        if not isinstance(moved, datetime) or value is None or balance is None:
            continue
        lines.append((moved.date(), _money(value), _money(balance)))

    if columns is None or until is None:
        raise XpParseError(
            "Este arquivo não parece o extrato de conta da XP: faltam o período "
            "ou as colunas Movimentação, Valor (R$) e Saldo (R$)."
        )
    if not lines:
        raise XpParseError("O extrato não tem movimentação no período; exporte um período maior.")
    for (_, value, balance), (_, _, below) in zip(lines, lines[1:]):
        if below + value != balance:
            raise XpParseError(
                "O saldo do extrato não fecha linha a linha; nada foi gravado. "
                "Exporte o extrato de novo, sem filtro, ou digite o saldo."
            )
    return StatementBalance(as_of=until, amount=lines[0][2])


def _money(value: object) -> Decimal:
    return Decimal(str(value)).quantize(CENTS)
