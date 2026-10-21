"""Maps Plaid's personal-finance categories onto the app's 13 category ids."""

import re

# Statement-payment lines that banks label as a generic loan payment. Paying your own card moves money
# between your accounts, so it is a transfer, not spending.
_CARD_PAYMENT_NAME = re.compile(
    r"payment\W*thank|credit\s*card\b.*\bpayment|\bcard\s+payment\b|\bautopay\b|\bautomatic\s+payment\b",
    re.IGNORECASE,
)

# Detailed codes win over the primary group when they say something more specific.
_DETAILED: dict[str, str] = {
    "FOOD_AND_DRINK_GROCERIES": "groceries",
    "RENT_AND_UTILITIES_RENT": "housing",
    "HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE": "housing",
    "LOAN_PAYMENTS_MORTGAGE_PAYMENT": "housing",
    "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT": "transfer",  # paying your own card is not spending
    "TRANSPORTATION_GAS": "transportation",
    "TRAVEL_FLIGHTS": "travel",
    "TRAVEL_LODGING": "travel",
    "ENTERTAINMENT_TV_AND_MOVIES": "subscriptions",
    "ENTERTAINMENT_MUSIC_AND_AUDIO": "subscriptions",
    "GENERAL_SERVICES_INSURANCE": "other",
    "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS": "health",
}

_PRIMARY: dict[str, str] = {
    "INCOME": "income",
    "TRANSFER_IN": "transfer",
    "TRANSFER_OUT": "transfer",
    "LOAN_PAYMENTS": "other",
    "BANK_FEES": "other",
    "ENTERTAINMENT": "entertainment",
    "FOOD_AND_DRINK": "dining",
    "GENERAL_MERCHANDISE": "shopping",
    "HOME_IMPROVEMENT": "shopping",
    "MEDICAL": "health",
    "PERSONAL_CARE": "health",
    "GENERAL_SERVICES": "other",
    "GOVERNMENT_AND_NON_PROFIT": "other",
    "TRANSPORTATION": "transportation",
    "TRAVEL": "travel",
    "RENT_AND_UTILITIES": "utilities",
}


def map_category(primary: str | None, detailed: str | None, name: str | None = None) -> str:
    if detailed and detailed in _DETAILED:
        return _DETAILED[detailed]
    category = _PRIMARY.get(primary or "", "other")
    # Only a generic loan payment (or an uncategorized line) is reinterpreted by its wording.
    if category == "other" and primary in (None, "LOAN_PAYMENTS") and name and _CARD_PAYMENT_NAME.search(name):
        return "transfer"
    return category


def map_asset_class(security_type: str | None, is_cash_equivalent: bool) -> str:
    if is_cash_equivalent or security_type == "cash":
        return "cash"
    if security_type in {"equity", "etf", "mutual fund"}:
        return "stocks"
    if security_type == "fixed income":
        return "bonds"
    return "other"


def map_account_type(plaid_type: str, subtype: str | None) -> str | None:
    """None means the account kind isn't represented in the API (loans, for example) and is skipped."""
    if plaid_type == "depository":
        return "checking" if subtype in {"checking", "prepaid", "paypal"} else "savings"
    if plaid_type == "credit":
        return "credit"
    if plaid_type == "investment":
        return "investment"
    return None
