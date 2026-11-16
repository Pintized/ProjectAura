"""The tip shown under a budget at 95% or more (UC-BUD-01 step 4).

A tip is only an add-on: if the model is down, slow, or says something that doesn't match the numbers,
the budget is returned with `recommendation: null`. A model problem never fails a budget request.
"""

import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from llm_api import LLMGateway, LLMUnavailable
from llm_api.grounding import AI_DISCLAIMER, SYSTEM_RULES, money, ungrounded_amounts
from sqlalchemy.orm import Session as DbSession

from app.db import utcnow
from app.models import Budget, BudgetTip
from app.schemas import AiText
from app.services.finance import BudgetFigures, days_left_in_month, month_of

log = logging.getLogger("aura_economics.tips")

CATEGORY_LABEL = {
    "housing": "housing", "groceries": "groceries", "dining": "dining out", "transportation": "transportation",
    "utilities": "utilities", "subscriptions": "subscriptions", "shopping": "shopping", "health": "health",
    "entertainment": "entertainment", "travel": "travel", "other": "other spending",
}  # fmt: skip

_COOLDOWN_SECONDS = 60
_MAX_PARALLEL_TIPS = 4  # model calls in flight at once for one budgets request


def days_left_phrase(days_left: int) -> str:
    """Worded exactly as the budget card words it, because the tip is shown right under it."""
    if days_left <= 0:
        return "on the last day of the month"
    return "with 1 day left this month" if days_left == 1 else f"with {days_left} days left this month"


class TipSession:
    """Per-request helper. After one model failure, the rest of the request skips the model entirely."""

    def __init__(self, db: DbSession, llm: LLMGateway, today: date):
        self.db, self.llm, self.today = db, llm, today
        self._failed = time.monotonic() < getattr(llm, "_tips_down_until", 0)

    def tip_for(self, budget: Budget, month: str, figures: BudgetFigures) -> AiText | None:
        return self.tips_for([(budget, month, figures)])[0]

    def tips_for(self, entries: list[tuple[Budget, str, BudgetFigures]]) -> list[AiText | None]:
        """The tip for each budget, in order. Cached tips are reused. Missing ones are generated with the first one
        alone (if the model is down, that is the only call this request makes) and the rest in parallel, so a page with
        several budgets near their limits waits for about two model calls rather than one per budget."""
        results: list[AiText | None] = [None] * len(entries)
        missing: list[tuple[int, Budget, str, BudgetFigures, BudgetTip | None]] = []
        for i, (budget, month, figures) in enumerate(entries):
            if figures.level == "ok":
                continue
            cached = self.db.get(BudgetTip, (budget.id, month))
            if cached and (cached.spent_cents, cached.limit_cents, cached.level) == (figures.spent_cents, budget.limit_cents, figures.level):
                results[i] = AiText(text=cached.text, generated_at=cached.generated_at, disclaimer=AI_DISCLAIMER)
            else:
                missing.append((i, budget, month, figures, cached))
        if not missing or self._failed:
            return results

        texts: dict[int, str | None] = {}
        first, rest = missing[0], missing[1:]
        try:
            texts[first[0]] = self._generate(first[1], first[2], first[3])
        except LLMUnavailable:
            self._trip()
            return results
        if rest:
            with ThreadPoolExecutor(max_workers=min(_MAX_PARALLEL_TIPS, len(rest))) as pool:
                futures = {i: pool.submit(self._generate, budget, month, figures) for i, budget, month, figures, _ in rest}
            for i, future in futures.items():
                try:
                    texts[i] = future.result()
                except LLMUnavailable:
                    self._trip()
                    texts[i] = None

        now = utcnow()
        for i, budget, month, figures, cached in missing:
            text = texts.get(i)
            if text is None:
                continue
            if cached:
                cached.spent_cents, cached.limit_cents, cached.level, cached.text, cached.generated_at = (
                    figures.spent_cents, budget.limit_cents, figures.level, text, now,
                )  # fmt: skip
            else:
                self.db.add(BudgetTip(budget_id=budget.id, month=month, spent_cents=figures.spent_cents, limit_cents=budget.limit_cents,
                                      level=figures.level, text=text, generated_at=now))  # fmt: skip
            results[i] = AiText(text=text, generated_at=now, disclaimer=AI_DISCLAIMER)
        self.db.commit()
        return results

    def _trip(self) -> None:
        self._failed = True
        try:
            self.llm._tips_down_until = time.monotonic() + _COOLDOWN_SECONDS  # type: ignore[attr-defined]
        except AttributeError:
            pass

    def _generate(self, budget: Budget, month: str, f: BudgetFigures) -> str | None:
        remaining = budget.limit_cents - f.spent_cents
        typical = round(f.spent_cents / f.purchases) if f.purchases else 0
        percent_used = (f.spent_cents * 100) // budget.limit_cents  # rounded down, so no label reaches 95% before the status does
        facts = {
            "category": CATEGORY_LABEL.get(budget.category, budget.category),
            "monthlyLimit": money(budget.limit_cents),
            "spentThisMonth": money(f.spent_cents),
            "percentUsed": f"{percent_used}%",
            "level": f.level,
            "typicalPurchase": money(typical),
            "purchasesThisMonth": f.purchases,
            "daysLeftPhrase": days_left_phrase(days_left_in_month(self.today)) if month == month_of(self.today) else None,
        }
        allowed = {budget.limit_cents, f.spent_cents, typical}
        if remaining >= 0:
            facts["remainingBudget"] = money(remaining)
            allowed.add(remaining)
        else:
            facts["amountOverBudget"] = money(-remaining)
            allowed.add(-remaining)
        prompt = (
            "Write a 2 to 3 sentence tip for a user whose budget is "
            + ("over its limit" if f.level == "exceeded" else "close to its limit")
            + ". Use the facts below. State the percent used and the days-left phrase exactly as given (omit days left if the phrase is null). "
            "Suggest one concrete way to stay on track. No greeting, no bullet points.\n\nFACTS:\n" + json.dumps(facts)
        )
        text = self.llm.complete(system=SYSTEM_RULES, messages=[{"role": "user", "content": prompt}], max_tokens=300).strip()
        if not text or ungrounded_amounts(text, allowed):
            log.warning("Discarded a budget tip that did not match its figures")
            return None
        return text
