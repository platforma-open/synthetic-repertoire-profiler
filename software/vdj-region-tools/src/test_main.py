"""Unit tests for the VDJ region glue. Run with `python3 -I test_main.py` — no deps.

Covers the pure logic (motif split, anchor reassembly, the scheme expansion) without
repseqio: the anchor maps are hand-built, so the test owns every offset it checks.
"""

import json
import os
import sys
import tempfile
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import main  # noqa: E402

CODON = {"A": "GCT", "C": "TGT", "F": "TTT", "G": "GGT", "W": "TGG"}


def nt(aa):
    return "".join(CODON[c] for c in aa)


# An in-frame V-domain whose aa matches the CDR3 motif after position 80.
VDOM_AA = "A" * 85 + "C" + "AAAA" + "F" + "G" + "A" + "G"
VDOM = nt(VDOM_AA)  # 282 nt
LINK = nt("WWW")  # 9 nt


def test_split_domain_cuts_at_mid_cdr3():
    v, j, off = main.split_domain(VDOM)
    assert off == 264, off
    assert v + j == VDOM.replace("N", "A")
    assert len(v) == off


def test_split_domain_missing_motif_raises():
    try:
        main.split_domain(nt("A" * 90))
    except main.AnnotationError as e:
        assert "no CDR3" in str(e), e
        return
    raise AssertionError("expected AnnotationError on a missing CDR3 motif")


def v_anchors():
    return {"FR1Begin": 0, "CDR1Begin": 30, "FR2Begin": 60,
            "CDR2Begin": 90, "FR3Begin": 120, "CDR3Begin": 252}


def j_anchors():
    return {"FR4Begin": 6, "FR4End": 18}


def test_domain_regions_shifts_into_parent_frame():
    regions = main.domain_regions(v_anchors(), j_anchors(), 264, 291)
    names = [r["name"] for r in regions]
    assert names == ["FR1", "CDR1", "FR2", "CDR2", "FR3", "CDR3", "FR4"], names
    assert regions[0] == {"name": "FR1", "begin": 291, "end": 321}
    # CDR3 = CDR3Begin(252)+shift .. vLen(264)+FR4Begin(6)+shift; FR4 ends at vLen+FR4End+shift.
    assert regions[5] == {"name": "CDR3", "begin": 291 + 252, "end": 291 + 270}
    assert regions[6] == {"name": "FR4", "begin": 291 + 270, "end": 291 + 282}


def test_domain_regions_unplaced_anchor_raises():
    bad = dict(v_anchors(), CDR3Begin=-1)  # inferPoints leaves -1 when unsure
    try:
        main.domain_regions(bad, j_anchors(), 264, 0)
    except main.AnnotationError as e:
        assert "not similar" in str(e), e
        return
    raise AssertionError("expected AnnotationError on an unplaced anchor")


def write(path, text):
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)


def run_scheme_roundtrip(tmp):
    scfv = VDOM + LINK + VDOM
    write(f"{tmp}/parents.fa", f">P1\n{scfv}\n")
    scheme = {"version": 1, "parents": {"P1": {"scheme": "custom", "regions": [
        {"name": "VH", "begin": 0, "end": 282, "autoDetect": True},
        {"name": "LINK", "begin": 282, "end": 291, "ignored": True},
        {"name": "VL", "begin": 291, "end": 573, "autoDetect": True},
    ]}}}
    write(f"{tmp}/scheme.json", json.dumps(scheme))
    main.cmd_split(SimpleNamespace(
        input=f"{tmp}/parents.fa", v_out=f"{tmp}/v.fa", j_out=f"{tmp}/j.fa",
        splits_out=f"{tmp}/splits.json", scheme=f"{tmp}/scheme.json"))
    splits = json.load(open(f"{tmp}/splits.json"))["domains"]
    assert {s["domain"] for s in splits.values()} == {"VH", "VL"}, splits

    # Hand-build the compiled library the assemble step would read.
    keys = {s["domain"]: k for k, s in splits.items()}
    genes = []
    for dom in ("VH", "VL"):
        genes.append({"name": f"{keys[dom]}_Vgene", "anchorPoints": v_anchors()})
        genes.append({"name": f"{keys[dom]}_Jgene", "anchorPoints": j_anchors()})
    write(f"{tmp}/lib.json", json.dumps([{"genes": genes}]))
    main.cmd_assemble(SimpleNamespace(
        library=f"{tmp}/lib.json", splits=f"{tmp}/splits.json",
        out=f"{tmp}/overlay.json", report=None, scheme=f"{tmp}/scheme.json", assembling_feature=None))
    return json.load(open(f"{tmp}/overlay.json"))


def test_scheme_overlay_shape():
    with tempfile.TemporaryDirectory() as tmp:
        overlay = run_scheme_roundtrip(tmp)
    p = overlay["parents"]["P1"]
    assert p["scheme"] == "custom", p["scheme"]
    assert "completeFeatureName" not in p  # two chains, no single whole-variant feature
    # Three top-level regions: the two whole-domain containers (O9) and the ignored linker.
    names = [r["name"] for r in p["regions"]]
    assert names == ["VH", "LINK", "VL"], names
    link = next(r for r in p["regions"] if r["name"] == "LINK")
    assert link == {"name": "LINK", "begin": 282, "end": 291, "ignored": True}, link
    # Each container holds its seven prefixed FR/CDR children, tiling it exactly.
    for dom in ("VH", "VL"):
        c = next(r for r in p["regions"] if r["name"] == dom)
        kids = c["children"]
        assert [k["name"] for k in kids] == [f"{dom}_{n}" for n in main.VDJ_REGIONS_NAMES], kids
        assert kids[0]["begin"] == c["begin"] and kids[-1]["end"] == c["end"], (c, kids)
        assert all(kids[i]["end"] == kids[i + 1]["begin"] for i in range(len(kids) - 1)), kids
    # Top-level regions are non-overlapping and sorted, as mitool's custom scheme requires.
    offs = [(r["begin"], r["end"]) for r in p["regions"]]
    assert all(offs[i][1] <= offs[i + 1][0] for i in range(len(offs) - 1)), offs


def test_mixed_run_preserves_manual_parent():
    # A run with one auto-detect parent (P1) and one manual parent (P2) that has a grafted
    # region and a complete-feature name. Both must survive assemble — the scheme path must not
    # drop P2's children or its completeFeatureName just because P1 auto-detects.
    with tempfile.TemporaryDirectory() as tmp:
        scfv = VDOM + LINK + VDOM
        write(f"{tmp}/parents.fa", f">P1\n{scfv}\n>P2\n{VDOM}\n")
        scheme = {"version": 1, "parents": {
            "P1": {"scheme": "custom", "regions": [
                {"name": "VH", "begin": 0, "end": 282, "autoDetect": True},
                {"name": "LINK", "begin": 282, "end": 291, "ignored": True},
                {"name": "VL", "begin": 291, "end": 573, "autoDetect": True},
            ]},
            "P2": {"scheme": "custom", "completeFeatureName": "VDJRegion", "regions": [
                {"name": "FR1", "begin": 0, "end": 30, "children": [
                    {"name": "FR1a", "begin": 0, "end": 15},
                    {"name": "FR1b", "begin": 15, "end": 30},
                ]},
            ]},
        }}
        write(f"{tmp}/scheme.json", json.dumps(scheme))
        main.cmd_split(SimpleNamespace(
            input=f"{tmp}/parents.fa", v_out=f"{tmp}/v.fa", j_out=f"{tmp}/j.fa",
            splits_out=f"{tmp}/splits.json", scheme=f"{tmp}/scheme.json"))
        splits = json.load(open(f"{tmp}/splits.json"))["domains"]
        keys = {s["domain"]: k for k, s in splits.items()}
        genes = []
        for dom in ("VH", "VL"):
            genes.append({"name": f"{keys[dom]}_Vgene", "anchorPoints": v_anchors()})
            genes.append({"name": f"{keys[dom]}_Jgene", "anchorPoints": j_anchors()})
        write(f"{tmp}/lib.json", json.dumps([{"genes": genes}]))
        main.cmd_assemble(SimpleNamespace(
            library=f"{tmp}/lib.json", splits=f"{tmp}/splits.json",
            out=f"{tmp}/overlay.json", report=None, scheme=f"{tmp}/scheme.json", assembling_feature=None))
        p2 = json.load(open(f"{tmp}/overlay.json"))["parents"]["P2"]
    assert p2["completeFeatureName"] == "VDJRegion", p2
    fr1 = next(r for r in p2["regions"] if r["name"] == "FR1")
    assert [k["name"] for k in fr1["children"]] == ["FR1a", "FR1b"], fr1


def test_no_scheme_keeps_whole_parent():
    with tempfile.TemporaryDirectory() as tmp:
        write(f"{tmp}/parents.fa", f">P1\n{VDOM}\n")
        main.cmd_split(SimpleNamespace(
            input=f"{tmp}/parents.fa", v_out=f"{tmp}/v.fa", j_out=f"{tmp}/j.fa",
            splits_out=f"{tmp}/splits.json", scheme=None))
        splits = json.load(open(f"{tmp}/splits.json"))["domains"]
        assert [s["pid"] for s in splits.values()] == ["P1"], splits
        genes = [{"name": "g0_Vgene", "anchorPoints": v_anchors()},
                 {"name": "g0_Jgene", "anchorPoints": j_anchors()}]
        write(f"{tmp}/lib.json", json.dumps([{"genes": genes}]))
        main.cmd_assemble(SimpleNamespace(
            library=f"{tmp}/lib.json", splits=f"{tmp}/splits.json",
            out=f"{tmp}/overlay.json", report=None, scheme=None, assembling_feature=None))
        p = json.load(open(f"{tmp}/overlay.json"))["parents"]["P1"]
    assert p["scheme"] == "vdj", p
    assert p["completeFeatureName"] == "VDJRegion", p
    assert [r["name"] for r in p["regions"]] == main.VDJ_REGIONS_NAMES, p


def annotate(tmp, fasta, v=None, scheme=None, report=False):
    """Runs split and assemble on [fasta]. Every domain gets the hand-built anchors, with the V
    anchors of gene n taken from v[n] when given. Returns the overlay's parents, or the failures."""
    write(f"{tmp}/parents.fa", fasta)
    if scheme:
        write(f"{tmp}/scheme.json", json.dumps({"version": 1, "parents": scheme}))
    scheme_path = f"{tmp}/scheme.json" if scheme else None
    main.cmd_split(SimpleNamespace(
        input=f"{tmp}/parents.fa", v_out=f"{tmp}/v.fa", j_out=f"{tmp}/j.fa",
        splits_out=f"{tmp}/splits.json", scheme=scheme_path))
    genes = []
    for n, key in enumerate(json.load(open(f"{tmp}/splits.json"))["domains"]):
        genes.append({"name": f"{key}_Vgene", "anchorPoints": (v or {}).get(n, v_anchors())})
        genes.append({"name": f"{key}_Jgene", "anchorPoints": j_anchors()})
    write(f"{tmp}/lib.json", json.dumps([{"genes": genes}]))
    main.cmd_assemble(SimpleNamespace(
        library=f"{tmp}/lib.json", splits=f"{tmp}/splits.json", scheme=scheme_path,
        out=None if report else f"{tmp}/overlay.json",
        report=f"{tmp}/report.json" if report else None, assembling_feature=None))
    if report:
        return json.load(open(f"{tmp}/report.json"))["failures"]
    return json.load(open(f"{tmp}/overlay.json"))["parents"]


def report_of(fasta, **kw):
    with tempfile.TemporaryDirectory() as tmp:
        return annotate(tmp, fasta, report=True, **kw)


def test_report_is_empty_for_good_parents():
    assert report_of(f">P1\n{VDOM}\n>P2\n{VDOM}\n") == []


def test_report_names_every_failing_parent_once():
    unplaced = dict(v_anchors(), CDR1Begin=-1)
    failures = report_of(
        f">good\n{VDOM}\n>nomotif\n{nt('A' * 90)}\n>far\n{VDOM}\n", v={1: unplaced})
    by_id = {f["parentId"]: f["message"] for f in failures}
    assert len(failures) == 2 and set(by_id) == {"nomotif", "far"}, failures
    assert "no CDR3" in by_id["nomotif"], failures
    assert "not similar" in by_id["far"], failures


def test_report_names_the_failing_domain():
    scheme = {"P1": {"scheme": "custom", "regions": [
        {"name": "VH", "begin": 0, "end": 282, "autoDetect": True},
        {"name": "VL", "begin": 282, "end": 552, "autoDetect": True}]}}
    failures = report_of(f">P1\n{VDOM}{nt('A' * 90)}\n", scheme=scheme)
    assert [(f["parentId"], f["domain"]) for f in failures] == [("P1", "VL")], failures


def test_report_names_unreadable_parents():
    failures = report_of(f">dup\n{VDOM}\n>dup\n{VDOM}\n>dup\n{VDOM}\n>empty\n>\n{VDOM}\n>prot\nEVQL\n")
    messages = {f.get("parentId"): f["message"] for f in failures}
    assert len(failures) == 4, failures
    assert "more than once" in messages["dup"], failures
    assert "empty" in messages["empty"], failures
    assert "no name" in messages[None], failures
    assert "E, L, Q" in messages["prot"], failures


def test_report_says_when_the_fasta_has_no_parents():
    failures = report_of(f"{VDOM}\n")
    assert len(failures) == 1 and "parentId" not in failures[0], failures


def test_report_accepts_ambiguity_codes_and_lowercase():
    assert report_of(f">P1\nNNK{VDOM[3:].lower()}\n") == []


def test_scheme_parent_missing_from_fasta_is_reported():
    scheme = {"P9": {"scheme": "custom", "regions": [
        {"name": "VH", "begin": 0, "end": 282, "autoDetect": True},
        {"name": "VL", "begin": 282, "end": 564, "autoDetect": True}]}}
    failures = report_of(f">P1\n{VDOM}\n", scheme=scheme)
    assert [f["parentId"] for f in failures] == ["P9"], failures


def test_without_report_a_failing_parent_stops_the_run():
    with tempfile.TemporaryDirectory() as tmp:
        try:
            annotate(tmp, f">P1\n{VDOM}\n>P2\n{nt('A' * 90)}\n")
        except SystemExit as e:
            assert e.code == 1
            assert not os.path.exists(f"{tmp}/overlay.json")
            return
    raise AssertionError("expected SystemExit on a parent without a CDR3 motif")


def test_gene_names_do_not_carry_the_parent_id():
    with tempfile.TemporaryDirectory() as tmp:
        parents = annotate(tmp, f">p|1*01/x\n{VDOM}\n")
        assert "|" not in open(f"{tmp}/v.fa").read() + open(f"{tmp}/j.fa").read()
    assert list(parents) == ["p|1*01/x"], parents


def assemble_whole_parent(tmp, assembling_feature, expect=None):
    write(f"{tmp}/parents.fa", f">P1\n{VDOM}\n")
    main.cmd_split(SimpleNamespace(
        input=f"{tmp}/parents.fa", v_out=f"{tmp}/v.fa", j_out=f"{tmp}/j.fa",
        splits_out=f"{tmp}/splits.json", scheme=None))
    genes = [{"name": "g0_Vgene", "anchorPoints": v_anchors()},
             {"name": "g0_Jgene", "anchorPoints": j_anchors()}]
    write(f"{tmp}/lib.json", json.dumps([{"genes": genes}]))
    main.cmd_assemble(SimpleNamespace(
        library=f"{tmp}/lib.json", splits=f"{tmp}/splits.json",
        out=f"{tmp}/overlay.json", report=None, scheme=None, assembling_feature=assembling_feature,
        expect_imputed=expect[0] if expect else None, expect_split=expect[1] if expect else None))
    return json.load(open(f"{tmp}/overlay.json"))["parents"]["P1"]["regions"]


def test_assembling_feature_imputes_regions_outside_the_range():
    with tempfile.TemporaryDirectory() as tmp:
        regions = assemble_whole_parent(tmp, "CDR1:CDR3")
    assert [r["name"] for r in regions if r.get("imputed")] == ["FR1", "FR4"], regions


def test_no_assembling_feature_writes_no_imputed_flag():
    with tempfile.TemporaryDirectory() as tmp:
        regions = assemble_whole_parent(tmp, None)
    assert not any("imputed" in r for r in regions), regions


def test_assembling_feature_writes_windows():
    with tempfile.TemporaryDirectory() as tmp:
        assemble_whole_parent(tmp, "FR1Begin:FR3Begin(+3),FR3Begin(+6):FR4End")
        p = json.load(open(f"{tmp}/overlay.json"))["parents"]["P1"]
    fr3 = next(r for r in p["regions"] if r["name"] == "FR3")
    assert p["imputedWindows"] == [{"begin": fr3["begin"] + 3, "end": fr3["begin"] + 6}], p
    assert not any(r.get("imputed") for r in p["regions"]), p


def test_expected_names_must_match_the_coordinates():
    # FR3Begin(+3) and FR3Begin(+6) both lie inside FR3, so by name FR3 is cut and nothing imputed.
    feature = "FR1Begin:FR3Begin(+3),FR3Begin(+6):FR4End"
    with tempfile.TemporaryDirectory() as tmp:
        assemble_whole_parent(tmp, feature, expect=("", "FR3"))
    with tempfile.TemporaryDirectory() as tmp:
        try:
            assemble_whole_parent(tmp, feature, expect=("", "FR2"))
        except SystemExit:
            return
    raise AssertionError("a mismatch with the declared names was accepted")


# The model's assemblingFeature.test.ts runs the same cases, so both resolve a feature alike.
CASES = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                     "../../../model/src/assemblingFeature.cases.json")


def test_shared_cases():
    shared = json.load(open(CASES, encoding="utf-8"))
    for c in shared["cases"]:
        regions = shared["regions"][c["regions"]]
        try:
            imputed, windows = main.resolve_coverage(c["feature"], regions, c["length"])
        except ValueError as e:
            assert "error" in c, f"{c['name']}: {e}"
            assert c["error"] in str(e), f"{c['name']}: {e}"
            continue
        assert "error" not in c, f"{c['name']}: accepted"
        assert imputed == c["imputed"], f"{c['name']}: {imputed}"
        assert windows == c["windows"], f"{c['name']}: {windows}"


# A manual scheme of 30 nt drawn on a 36 nt parent, as the model sends it: resolved on the regions.
MANUAL = [{"name": "FR1", "begin": 0, "end": 9}, {"name": "CDR1", "begin": 9, "end": 21},
          {"name": "FR4", "begin": 21, "end": 30}]


def apply_feature(tmp, feature, imputed=(), windows=(), seq_len=36):
    regions = [dict(r, **({"imputed": True} if r["name"] in imputed else {})) for r in MANUAL]
    parent = {"scheme": "vdj", "completeFeatureName": "VDJRegion", "regions": regions}
    if windows:
        parent["imputedWindows"] = [{"begin": b, "end": e} for b, e in windows]
    write(f"{tmp}/parents.fa", ">P1\n" + "A" * seq_len + "\n")
    write(f"{tmp}/in.json", json.dumps({"version": 1, "parents": {"P1": parent}}))
    main.cmd_apply_feature(SimpleNamespace(input=f"{tmp}/parents.fa", regions=f"{tmp}/in.json",
                                           assembling_feature=feature, out=f"{tmp}/out.json"))
    return json.load(open(f"{tmp}/out.json"))["parents"]["P1"]


def test_apply_feature_leaves_the_tail_to_the_parent():
    with tempfile.TemporaryDirectory() as tmp:
        p = apply_feature(tmp, "FR1Begin:FR4End")
    assert p["imputedWindows"] == [{"begin": 30, "end": 36}], p
    assert not any(r.get("imputed") for r in p["regions"]), p


def test_apply_feature_reads_a_point_past_the_last_region():
    with tempfile.TemporaryDirectory() as tmp:
        p = apply_feature(tmp, "FR1Begin:FR4End(+3)")
    assert p["imputedWindows"] == [{"begin": 33, "end": 36}], p


def test_apply_feature_keeps_imputed_regions_and_windows():
    with tempfile.TemporaryDirectory() as tmp:
        p = apply_feature(tmp, "CDR1Begin:CDR1Begin(+3),CDR1Begin(+6):FR4End",
                          imputed=["FR1"], windows=[[12, 15]])
    assert [r["name"] for r in p["regions"] if r.get("imputed")] == ["FR1"], p
    assert p["imputedWindows"] == [{"begin": 12, "end": 15}, {"begin": 30, "end": 36}], p


def test_apply_feature_without_a_tail_changes_nothing():
    with tempfile.TemporaryDirectory() as tmp:
        p = apply_feature(tmp, "FR1Begin:FR4End", seq_len=30)
    assert "imputedWindows" not in p, p


def test_apply_feature_stops_on_a_point_past_the_parent():
    with tempfile.TemporaryDirectory() as tmp:
        try:
            apply_feature(tmp, "FR1Begin:FR4End(+9)")
        except SystemExit:
            return
    raise AssertionError("a point past the parent was accepted")


def test_apply_feature_window_may_not_cut_an_ignored_sub_region():
    regions = [{"name": "FR1", "begin": 0, "end": 9},
               {"name": "CDR1", "begin": 9, "end": 21,
                "children": [{"name": "a", "begin": 9, "end": 15, "ignored": True},
                             {"name": "b", "begin": 15, "end": 21}]}]
    try:
        main.resolve_coverage("FR1Begin:CDR1Begin(+3),CDR1Begin(+9):CDR1End", regions, 21)
    except ValueError as e:
        assert "ignored region a" in str(e), e
        return
    raise AssertionError("a window across an ignored sub-region was accepted")


def test_bad_assembling_feature_exits():
    for bad in ("CDR1", "FR4:CDR1", "CDR1:XYZ"):
        with tempfile.TemporaryDirectory() as tmp:
            try:
                assemble_whole_parent(tmp, bad)
            except SystemExit:
                continue
            raise AssertionError(f"'{bad}' was accepted")


def test_assembling_feature_with_scheme_exits():
    try:
        main.cmd_assemble(SimpleNamespace(library="x", splits="y", out="z", scheme="s",
                                          assembling_feature="CDR1:FR4"))
    except SystemExit:
        return
    raise AssertionError("a range with an scFv scheme was accepted")


def test_expand_regions_nt_keeps_out_of_frame_and_nests():
    with tempfile.TemporaryDirectory() as tmp:
        overlay = {"version": 1, "parents": {"P1": {"scheme": "custom", "regions": [
            {"name": "A", "begin": 0, "end": 30,
             "children": [{"name": "GRAFT", "begin": 9, "end": 21}]},
            {"name": "B", "begin": 30, "end": 32},  # length 2: not codon-aligned
        ]}}}
        write(f"{tmp}/overlay.json", json.dumps(overlay))
        main.cmd_expand_regions_nt(SimpleNamespace(
            regions=f"{tmp}/overlay.json", out=f"{tmp}/nt.tsv"))
        lines = open(f"{tmp}/nt.tsv").read().splitlines()
    assert lines[0] == "parentId\tposition\tregion\tsubRegion", lines[0]
    rows = [ln.split("\t") for ln in lines[1:]]
    by_pos = {int(r[1]): (r[2], r[3]) for r in rows}
    # 1-based, one row per nt position of every region (30 + 2 = 32).
    assert len(rows) == 32, rows
    assert min(by_pos) == 1 and max(by_pos) == 32, (min(by_pos), max(by_pos))
    # region = widest span, subRegion = narrowest (the graft).
    assert by_pos[1] == ("A", "A"), by_pos[1]
    assert by_pos[10] == ("A", "GRAFT"), by_pos[10]   # nt 9: first graft base
    assert by_pos[21] == ("A", "GRAFT"), by_pos[21]   # nt 20: last graft base
    assert by_pos[22] == ("A", "A"), by_pos[22]       # nt 21: back to the container
    # The out-of-frame region B (length 2, mid-codon end) is kept — the whole reason to
    # read the overlay instead of mitool's codon-aligned-only aa table.
    assert by_pos[31] == ("B", "B"), by_pos[31]
    assert by_pos[32] == ("B", "B"), by_pos[32]


def main_run():
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
        print(f"PASS: {t.__name__}")
    print(f"{len(tests)} tests passed")


if __name__ == "__main__":
    main_run()
