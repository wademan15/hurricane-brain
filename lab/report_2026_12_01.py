"""Tables for lab/results/2026-12-01-headset-rmssd-and-sensitivity.md, from the saved results.

    python3 lab/report_2026_12_01.py > tables.md
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run_headset_rmssd as R  # noqa: E402
import run_sensitivity as S  # noqa: E402


def section(title):
    print(f"\n\n<!-- {title} -->\n")


section("P1-9 main")
main = R.load("main")
print(f"(engine == lab detector with peak timing in {sum(r['modes']['_peak_equals_engine'] for r in main)} of {len(main)} recordings)")
print(R.table_main(main, ["engine", "slope", "half", "foot", "rise", "half@8", "slope@8"], "true_heart"))
section("P1-9 sweep")
print(R.table_sweep(R.load("sweep")))
section("P1-9 gate")
print(R.table_gate(R.load("gate")))
section("P1-9 null")
print(R.table_null(R.load("null")))
section("P1-12 sensitivity")
sens = S.merged("sens")
V = ("current", "no_smooth", "two_comp", "two_comp_keff", "all_keff", "all_keff_m20", "all_keff_m40")
for topo in S.TOPOLOGY:
    print(S.table_sens(sens, topo, V))
section("P1-12 location")
print(S.table_location(sens, ("current", "no_smooth", "two_comp", "two_comp_no_smooth", "two_comp_keff", "all_keff")))
section("P1-12 false")
print(S.table_false(S.merged("false"), ("current", "two_comp", "two_comp_keff", "all_keff", "all_keff_m20", "all_keff_m40")))
