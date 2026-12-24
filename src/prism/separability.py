"""Domain-agnostic selection core. It knows nothing about evals, metrics or services.

Input: rates[s, c] = fraction of repeated runs in which signal s fired under
condition c. Column 0 is always the healthy baseline; the rest are failures.

Treating "healthy" as just another condition makes detection and isolation the
same problem: detecting F means separating (healthy, F); isolating F from G
means separating (F, G).
"""
from dataclasses import dataclass
from itertools import combinations

import numpy as np

EPS = 1e-9


@dataclass(frozen=True)
class Selection:
    signals: list[int]                  # chosen rows, including any already owned
    cost: float                         # cost of the added signals only
    coverage: float                     # weighted share of ALL pairs separated
    unresolved: list[tuple[int, int]]   # condition pairs still confused


def condition_pairs(n_conditions):
    return list(combinations(range(n_conditions), 2))


def separation_table(rates, min_gap=0.8):
    """table[s, p] is True when signal s tells the two conditions in pair p apart."""
    rates = np.asarray(rates, dtype=float)
    if rates.ndim != 2 or rates.shape[1] < 2:
        raise ValueError("rates must be signals x conditions, with 2+ conditions")
    if not np.all((rates >= 0) & (rates <= 1)):   # also rejects NaN
        raise ValueError("rates must be between 0 and 1, with no missing values")
    if not 0 < min_gap <= 1:
        raise ValueError("min_gap must be in (0, 1]")
    a, b = np.array(condition_pairs(rates.shape[1])).T
    return np.abs(rates[:, a] - rates[:, b]) >= min_gap - EPS


def covered(table, signals):
    """Which pairs does this set of signals separate between them?"""
    return table[list(signals)].any(axis=0)


def select(rates, costs=None, budget=np.inf, owned=(), weights=None, min_gap=0.8):
    """Cheaply separate as many condition pairs as possible within budget.

    owned:   signals you already have; free, and never removed.
    weights: importance of each pair, in condition_pairs() order.
    """
    table = separation_table(rates, min_gap)
    n_signals, n_pairs = table.shape
    costs = np.ones(n_signals) if costs is None else np.asarray(costs, dtype=float)
    weights = np.ones(n_pairs) if weights is None else np.asarray(weights, dtype=float)
    if costs.shape != (n_signals,) or not np.all(costs > 0):
        raise ValueError("need one positive cost per signal")
    if weights.shape != (n_pairs,) or not np.all(weights > 0):
        raise ValueError("need one positive weight per condition pair")

    owned = list(dict.fromkeys(owned))
    value = lambda added: weights[covered(table, owned + added)].sum()
    spent = lambda added: costs[added].sum() if added else 0.0

    added = []
    while True:
        # 1. Greedy: buy the most newly separated weight per unit cost.
        while True:
            gain = (table & ~covered(table, owned + added)) @ weights
            gain[costs > budget - spent(added) + EPS] = 0
            best = int(np.argmax(gain / costs))
            if gain[best] <= 0:
                break
            added.append(best)

        # 2. Prune: later picks can make earlier ones redundant. Priciest first.
        before = len(added)
        for s in sorted(added, key=lambda s: -costs[s]):
            rest = [t for t in added if t != s]
            if value(rest) >= value(added) - EPS:
                added = rest
        if len(added) == before:   # nothing freed up, so no more to buy
            break

    # 3. Gain-per-cost can spend the budget on cheap signals and miss one
    #    expensive, much better signal. Check that case directly.
    for s in range(n_signals):
        if s not in owned and costs[s] <= budget + EPS and value([s]) > value(added) + EPS:
            added = [s]

    done = covered(table, owned + added)
    pairs = condition_pairs(np.shape(rates)[1])
    return Selection(
        signals=owned + added,
        cost=float(spent(added)),
        coverage=float(weights[done].sum() / weights.sum()),
        unresolved=[p for p, ok in zip(pairs, done) if not ok],
    )
