"""The figure check that keeps generated text honest."""

from llm_api.grounding import dollar_amounts_in, extract_json, figures_in, ungrounded_amounts


def test_dollar_amounts_are_read_in_cents():
    assert dollar_amounts_in("Spent $1,250.50 and $ 40, not 30 or 12%") == [125050, 4000]


def test_figures_within_a_dollar_are_grounded():
    assert ungrounded_amounts("You spent $1,251 and $500.", {125050}) == [50000]


def test_only_numbers_under_dollar_keys_count():
    doc = {"netWorthDollars": 10.5, "linkedAccounts": 2, "isDollars": True, "budgets": [{"limitDollars": 300}], "nested": {"totalDollars": 0}}
    assert figures_in(doc) == {1050, 30000, 0}


def test_json_is_cut_out_of_surrounding_text():
    assert extract_json('Sure! ```json\n{"a": {"b": 1}}\n``` Done.') == '{"a": {"b": 1}}'
    assert extract_json("no json here") == "no json here"


def test_figures_written_without_a_plain_dollar_sign_are_checked_too():
    """A reply can't slip an invented amount past the check by writing it in words or with a scale."""
    assert dollar_amounts_in("1,200 dollars, 500 USD, USD 75, US$80") == [120000, 50000, 7500, 8000]
    assert dollar_amounts_in("about $1.2k, then $3 million, then $2.5bn") == [120000, 300000000, 250000000000]
    assert dollar_amounts_in("In 2025 you had 3 accounts and $5 more than last month.") == [500]


def test_a_scaled_figure_is_grounded_within_its_precision():
    allowed = {125100}  # $1,251
    assert ungrounded_amounts("about $1.3k", allowed) == []  # $1,251 rounds to $1.3k
    assert ungrounded_amounts("about $1.2k", allowed) == [120000]  # that would be $1,150 to $1,250
    assert ungrounded_amounts("about 1,251 dollars", allowed) == []
    assert ungrounded_amounts("about 1,900 dollars", allowed) == [190000]
