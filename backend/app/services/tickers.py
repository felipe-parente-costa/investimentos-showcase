"""What a B3 code says about itself."""

import re

# B3 numbers its codes: 3-8 shares, 11 units/ETFs/FIIs, 31-39 BDRs, and 12 to
# 29 the provisional ones (subscription rights, receipts, classes segregated
# for redemption). A trailing G marks the same paper in some
# exports. No free source has a series, a quote or a profile for them.
_PROVISIONAL = re.compile(r"^[A-Z]{4}(1[2-9]|2\d)G?$")


def is_provisional_code(ticker: str) -> bool:
    return _PROVISIONAL.match(ticker) is not None
