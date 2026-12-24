from itertools import combinations

import numpy as np
import pytest

from prism.separability import covered, select, separation_table

# Conditions: healthy, database, redis, payment
OUTAGES = np.array([
    [0, 1, 1, 1],   # API latency
    [0, 1, 1, 1],   # checkout errors
    [0, 0, 0, 1],   # payment errors
    [0, 0, 1, 0],   # redis connection wait
])


def test_lookalike_failures_are_reported():
    assert select(OUTAGES[:3]).unresolved == [(1, 2)]


def test_recommends_the_signal_that_resolves_them():
    r = select(OUTAGES, owned=[0, 1, 2])
    assert r.signals == [0, 1, 2, 3] and r.unresolved == []


def test_redundant_signal_is_not_selected():
    r = select(OUTAGES)
    assert r.unresolved == [] and len(r.signals) == 3


def test_undetected_failure_is_a_pair_with_healthy():
    assert (0, 2) in select([[0, 1, 0]]).unresolved


def test_flaky_signal_does_not_count():
    assert select([[0.2, 0.6]]).coverage == 0


def test_expensive_signal_beats_cheap_trap():
    # Signal 0 separates one pair for 1; signal 1 separates three for 10.
    weights = [1, 1, 1, 1, 1, 1]
    rates = [[0.0, 0.8, 0.4, 0.4], [0, 1, 1, 1]]
    assert select(rates, [1, 10], budget=10, weights=weights).signals == [1]


def test_missing_data_is_rejected():
    with pytest.raises(ValueError):
        select([[0, np.nan]])


def test_against_brute_force():
    rng = np.random.default_rng(0)
    ratios = []
    for _ in range(300):
        rates = rng.integers(0, 6, (8, 5)) / 5
        costs = rng.integers(1, 6, 8).astype(float)
        budget = float(rng.integers(3, 12))
        r = select(rates, costs, budget)
        table = separation_table(rates)
        assert r.cost <= budget
        best = max(
            covered(table, c).mean()
            for k in range(9) for c in combinations(range(8), k)
            if costs[list(c)].sum() <= budget
        )
        ratios.append(r.coverage / best if best else 1.0)
    print(f"\noptimal in {np.mean(np.isclose(ratios, 1)):.0%}, "
          f"mean {np.mean(ratios):.3f}, worst {min(ratios):.3f}")
    assert min(ratios) > 0.39


def test_false_separations_from_pure_noise():
    """30 coin-flip signals, 9 conditions, 5 runs: every separation is false."""
    rng = np.random.default_rng(0)
    train, fresh = [], []
    for _ in range(200):
        a, b = rng.binomial(5, 0.5, (2, 30, 9)) / 5
        r = select(a)
        train.append(r.coverage)
        fresh.append(covered(separation_table(b), r.signals).mean())
    print(f"\nnoise coverage: selection runs {np.mean(train):.0%}, "
          f"fresh runs {np.mean(fresh):.0%}")
    assert np.mean(fresh) < np.mean(train)
