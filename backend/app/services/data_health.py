"""What the data says about itself, grouped and in Portuguese.

The Dashboard used to show two things side by side: an amber banner with
operational problems, and a collapsed list of the engine's raw warnings —
English, one line per row, the same nine accepted historical clamps every
day. The user stopped reading both. Here each warning is sorted into a
group that says what it means and whether anything needs doing:

- warning (act on it): a stale broker statement, a backup that stopped,
  quotes not updating, a position left out of the total for lack of FX;
- info (known and accepted): a position valued at cost because no source
  prices it, and historical adjustments the engine absorbed (a sale older
  than the statements, a custody move a hair over the balance) that do not
  touch today's patrimony.

The alerts job reads the warning groups, so a problem pops up once when it
starts instead of sitting in a banner.
"""

import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

WARNING = "warning"
INFO = "info"

_CLAMPED_SELL = re.compile(
    r"^(\d{4}-\d{2}-\d{2}) (.+?): sell of (\S+) exceeds held quantity (\S+); clamped"
)
_CLAMPED_TRANSFER = re.compile(
    r"^(\d{4}-\d{2}-\d{2}) (.+?): transfer out of (\S+) exceeds held quantity (\S+); clamped"
)
_CLAMPED_CUSTODY = re.compile(
    r"^(\d{4}-\d{2}-\d{2}) (.+?): custody transfer of (\S+) exceeds (\S+) held in (\S+); clamped"
)
_UNPRICED = re.compile(r"^(.+?): (sem cotação em nenhuma fonte; valorado a custo|título do Tesouro sem preço na fonte; valorado a custo)$")
_NO_FX = re.compile(r"^(.+?): (sem câmbio USD/BRL|sem fonte de câmbio para \S+); fora do total em R\$$")

GROUPS = {
    "ledger": (WARNING, "Extrato desatualizado", "Importe o extrato da corretora para as quantidades refletirem a conta."),
    "backup": (WARNING, "Backup", "O backup automático diário não está em dia."),
    "quotes": (WARNING, "Cotações sem atualizar", "A fonte não respondeu; os valores usam a última cotação conhecida."),
    "no_fx": (WARNING, "Fora do total", "Sem câmbio para converter; a posição não entra no patrimônio em R$."),
    "unpriced": (INFO, "Valorados a custo", "Nenhuma fonte gratuita cota estes ativos; entram pelo que custaram."),
    "historical": (INFO, "Ajustes históricos absorvidos", "O motor ajustou estas linhas antigas do extrato; não mudam o patrimônio de hoje."),
    "other": (INFO, "Outros avisos", "Mensagens do cálculo sem classificação."),
}
ORDER = list(GROUPS)


@dataclass
class HealthIssue:
    key: str
    severity: str
    title: str
    explanation: str
    items: list[str] = field(default_factory=list)


@dataclass
class DataHealth:
    issues: list[HealthIssue] = field(default_factory=list)

    @property
    def warnings(self) -> int:
        return sum(len(i.items) for i in self.issues if i.severity == WARNING)


def _number(text: str) -> str:
    try:
        value = Decimal(text)
    except InvalidOperation:
        return text
    plain = f"{value.normalize():f}" if value != 0 else "0"
    return plain.replace(".", ",")


def _date(iso: str) -> str:
    year, month, day = iso.split("-")
    return f"{day}/{month}/{year}"


def classify(warning: str) -> tuple[str, str]:
    """(group, Portuguese text) for one engine warning."""
    if m := _CLAMPED_SELL.match(warning):
        day, ticker, quantity, held = m.groups()
        return "historical", (
            f"{ticker}: venda de {_number(quantity)} em {_date(day)} maior que a posição "
            f"registrada ({_number(held)}) — histórico anterior aos extratos"
        )
    if m := _CLAMPED_TRANSFER.match(warning):
        day, ticker, quantity, held = m.groups()
        return "historical", (
            f"{ticker}: saída de {_number(quantity)} em {_date(day)} maior que a posição "
            f"registrada ({_number(held)})"
        )
    if m := _CLAMPED_CUSTODY.match(warning):
        day, ticker, quantity, held, _custody = m.groups()
        return "historical", (
            f"{ticker}: transferência de custódia de {_number(quantity)} em {_date(day)} "
            f"acima do saldo ({_number(held)}); ajustada ao saldo"
        )
    if m := _UNPRICED.match(warning):
        return "unpriced", m.group(1)
    if m := _NO_FX.match(warning):
        return "no_fx", m.group(1)
    return "other", warning


def readable(warning: str) -> str:
    """An engine warning as a sentence for a screen that lists them raw."""
    group, text = classify(warning)
    return text if group == "historical" else warning


def build_data_health(
    engine_warnings: list[str],
    stale_quote_tickers: list[str],
    ledger_warnings: list[str],
    backup_warnings: list[str],
) -> DataHealth:
    grouped: dict[str, list[str]] = {key: [] for key in GROUPS}
    grouped["ledger"].extend(ledger_warnings)
    grouped["backup"].extend(backup_warnings)
    grouped["quotes"].extend(sorted(set(stale_quote_tickers)))
    for warning in engine_warnings:
        group, text = classify(warning)
        if text not in grouped[group]:
            grouped[group].append(text)
    issues = []
    for key in ORDER:
        if not grouped[key]:
            continue
        severity, title, explanation = GROUPS[key]
        issues.append(HealthIssue(key, severity, title, explanation, grouped[key]))
    return DataHealth(issues)
