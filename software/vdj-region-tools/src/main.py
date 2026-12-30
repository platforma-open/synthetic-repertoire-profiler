"""VDJ region auto-annotation glue for synthetic-repertoire-profiler.

Two file-content steps that bracket repseqio (which does the germline inference):

  split    parent FASTA -> per-domain V-half / J-half FASTA (+ split offsets),
           cutting each domain at mid-CDR3. Mirrors the mixcr-amplicon-alignment
           client-side `parseFasta.ts` split so repseqio sees clean V and J genes.

  assemble repseqio's compiled library (anchor points) + the split offsets ->
           mitool's `--parent-regions` overlay JSON, reassembling FR1..FR4 onto the
           whole parent (V anchors as-is; J anchors shifted by the split offset;
           CDR3 = the span between the V-side CDR3Begin and the shifted FR4Begin).

Two modes:

  No `--scheme`: the whole parent is one V-domain. The overlay names its regions
  FR1..FR4 on the `vdj` scheme with a `VDJRegion` complete feature. This is the
  whole-dataset `vdjAutoDetect` path. `--assembling-feature` (a `FIRST:LAST` preset such
  as `CDR1:FR4`, or MiXCR-syntax pieces such as `CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End`)
  marks every region it does not reach `imputed`, and writes the unread positions inside the
  other regions as `imputedWindows`. mitool fills both from the parent and does not require
  reads to cover them.

  With `--scheme` (per-parent region list, each region's `autoDetect` / `ignored`
  flagged): only the auto-detect V-domains are subdivided by germline. Each one becomes
  a container region (the whole-domain VH / VL sequence column) whose FR/CDR children,
  reassembled inside that domain's own span (anchors shifted by the domain's parent
  offset) and prefixed with the domain name (`VH_FR1`…), tile it exactly. Non-auto
  regions (manual spans, ignored linkers/hinges) pass through as drawn. The overlay uses
  the `custom` scheme with no complete feature — an scFv construct spans two chains, so
  there is no single whole-variant feature. This is the per-domain scFv path. Chain is
  not in the overlay (mitool's reader rejects unknown fields); the model carries it.

A third step, `apply-feature`, serves a manually drawn scheme: it resolves the assembling
feature against each parent's real length, so the part of the parent past the last region is
filled from the parent unless the feature reaches into it.

A parent that cannot be annotated (no CDR3 motif, anchors repseqio did not place, a region off
the reading frame) never fails `split`: it is recorded in splits.json, and `assemble` decides.
By default `assemble` stops the run and names every such parent. With `--report` it writes them
to a JSON file instead and succeeds, which is how the block checks the parents before Run.
"""

import argparse
import json
import re
import sys

# Standard codon table (frame 0). '*' = stop.
CODON = {
    "TTT": "F", "TTC": "F", "TTA": "L", "TTG": "L", "CTT": "L", "CTC": "L",
    "CTA": "L", "CTG": "L", "ATT": "I", "ATC": "I", "ATA": "I", "ATG": "M",
    "GTT": "V", "GTC": "V", "GTA": "V", "GTG": "V", "TCT": "S", "TCC": "S",
    "TCA": "S", "TCG": "S", "CCT": "P", "CCC": "P", "CCA": "P", "CCG": "P",
    "ACT": "T", "ACC": "T", "ACA": "T", "ACG": "T", "GCT": "A", "GCC": "A",
    "GCA": "A", "GCG": "A", "TAT": "Y", "TAC": "Y", "TAA": "*", "TAG": "*",
    "CAT": "H", "CAC": "H", "CAA": "Q", "CAG": "Q", "AAT": "N", "AAC": "N",
    "AAA": "K", "AAG": "K", "GAT": "D", "GAC": "D", "GAA": "E", "GAG": "E",
    "TGT": "C", "TGC": "C", "TGA": "*", "TGG": "W", "CGT": "R", "CGC": "R",
    "CGA": "R", "CGG": "R", "AGT": "S", "AGC": "S", "AGA": "R", "AGG": "R",
    "GGT": "G", "GGC": "G", "GGA": "G", "GGG": "G",
}

# CDR3 anchor motif: conserved Cys ... conserved aromatic ... W/F-G-x-G (FR4 start).
# Same regex the amplicon block uses client-side (parseFasta.ts); searched from aa 80.
MOTIF = re.compile(
    r"C([ACDEFGHIKLMNPQRSTVWYX]{4,50}[FWYLIX])[ACDEFGHIKLMNPQRSTVWYX]{0,5}G[ACDEFGHIKLMNPQRSTVWYX]G"
)
SEARCH_START_AA = 80

# What mitool's nucleotide alphabet reads: the bases and the IUPAC ambiguity codes.
NOT_NUCLEOTIDE = re.compile(r"[^ACGTNRYSWKMBDHV]")

# Anchor points repseqio's inferPoints places on the V and J genes. VEnd/JBegin are
# germline-contribution markers we don't need for the region partition.
V_REQUIRED = ["FR1Begin", "CDR1Begin", "FR2Begin", "CDR2Begin", "FR3Begin", "CDR3Begin"]
J_REQUIRED = ["FR4Begin", "FR4End"]

# The seven canonical FR/CDR names, in order. The model (buildRegionChains) and the
# workflow (region-config scfvAuto) expand the same list with the same `<domain>_<name>`
# prefix, so the scFv column names, their chain tags and this overlay all agree.
VDJ_REGIONS_NAMES = ["FR1", "CDR1", "FR2", "CDR2", "FR3", "CDR3", "FR4"]


def die(msg):
    print(f"vdj-region-tools: {msg}", file=sys.stderr)
    sys.exit(1)


class AnnotationError(Exception):
    """Why one parent, or one domain of it, cannot be annotated: a few words, because the block
    lists the parents with their reasons in one line."""


def failure(pid, message, domain=None):
    """A parent that cannot be annotated, as splits.json and the report carry it. Without a
    [pid] the message is about the FASTA itself."""
    f = {"message": message}
    if pid:
        f["parentId"] = pid
    if domain is not None:
        f["domain"] = domain
    return f


def failure_text(f):
    where = f"\"{f['parentId']}\"" if "parentId" in f else "FASTA"
    if "domain" in f:
        where += f", {f['domain']}"
    return f"{where}: {f['message']}."


def check_parents(parents):
    """The parents no annotation can be made for, whatever their regions: mitool cannot read
    them, or cannot tell them apart."""
    if not parents:
        return [failure(None, "no parent sequences")]
    failures, seen, repeated = [], set(), set()
    for pid, seq in parents:
        if pid in seen:
            if pid not in repeated:
                failures.append(failure(pid, "the name is used more than once"))
            repeated.add(pid)
            continue
        seen.add(pid)
        bases = re.sub(r"\s", "", seq.upper())
        wrong = sorted(set(NOT_NUCLEOTIDE.findall(bases)))
        if not pid:
            failures.append(failure(None, "a header has no name"))
        elif not bases:
            failures.append(failure(pid, "the sequence is empty"))
        elif wrong:
            failures.append(failure(pid, f"contains letters that are not nucleotides ({', '.join(wrong)})"))
    return failures


def translate(nt):
    """Frame-0 translation; stops at the first stop codon (matches parseFasta.ts)."""
    out = []
    for i in range(0, len(nt) - 2, 3):
        aa = CODON.get(nt[i:i + 3], "X")
        if aa == "*":
            break
        out.append(aa)
    return "".join(out)


def parse_fasta(text):
    """[(id, sequence)]; id = first whitespace token of the header (mitool parent id)."""
    records = []
    header = None
    body = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith(">"):
            if header is not None:
                records.append((header, "".join(body)))
            header = line[1:].strip().split()[0] if line[1:].strip() else ""
            body = []
        elif header is not None:
            body.append(line)
    if header is not None:
        records.append((header, "".join(body)))
    return records


def split_domain(seq):
    """Return (v_seq, j_seq, split_offset). Raise on a missing/short CDR3 motif."""
    clean = re.sub(r"[^ACGT]", "N", seq.upper().replace(" ", ""))  # IUPAC/unknown -> N
    # repseqio fromFasta rejects wildcard nucleotides, so N -> A for the gene sequences
    # (only affects flanking bases; anchor inference is amino-acid based).
    no_n = clean.replace("N", "A")
    aa = translate(clean)
    m = MOTIF.search(aa[SEARCH_START_AA:])
    if not m:
        raise AnnotationError("no CDR3 found")
    pattern_start = SEARCH_START_AA + m.start()
    cdr3_aa_len = len(m.group(1)) + 1  # include leading Cys
    cdr3_start_nt = pattern_start * 3
    cdr3_end_nt = (pattern_start + cdr3_aa_len) * 3
    v_end = cdr3_start_nt + (cdr3_end_nt - cdr3_start_nt) // 2  # split at mid-CDR3
    return no_n[:v_end], no_n[v_end:], v_end


# An anchor is "placed" only if present AND non-negative: repseqio inferPoints run with
# --force leaves a key present with value -1 when it can't confidently place that point,
# which would otherwise slip past a bare presence check and surface later as a misleading
# "not codon-aligned" error.
def placed(anchors, keys):
    return anchors is not None and all(k in anchors and int(anchors[k]) >= 0 for k in keys)


def missing(anchors, keys):
    if anchors is None:
        return list(keys)
    return [k for k in keys if k not in anchors or int(anchors[k]) < 0]


def domain_regions(v, j, v_len, shift):
    """FR1..FR4 for one V-domain, in parent coordinates. [v]/[j] are the domain's V/J
    anchor maps (J in the J-half frame, so offset by [v_len]); [shift] moves the whole
    domain into the parent frame. Every region must be codon-aligned at frame 0 — mitool
    emits aaSeq{region} only then, and the block declares all FR/CDR aa columns
    statically — so a misframed span fails here rather than dropping a column at import."""
    if not placed(v, V_REQUIRED) or not placed(j, J_REQUIRED):
        # Name the anchors, so the cause is readable. A missing V anchor usually means the
        # domain really is an engineered scaffold. A missing J anchor more often means the
        # J half scored below the inferPoints threshold, which is easy to retune.
        gaps = ([f"V:{k}" for k in missing(v, V_REQUIRED)]
                + [f"J:{k}" for k in missing(j, J_REQUIRED)])
        print(f"vdj-region-tools: anchors not placed: {', '.join(gaps)}", file=sys.stderr)
        raise AnnotationError("not similar to any known antibody or TCR gene")
    # V anchors start at 0 of the V-half; J anchors shift by the V length. CDR3 spans
    # CDR3Begin (V) -> FR4Begin (J). Then the whole domain shifts into the parent frame.
    cdr3_end = v_len + int(j["FR4Begin"])
    regions = [
        {"name": "FR1", "begin": int(v["FR1Begin"]), "end": int(v["CDR1Begin"])},
        {"name": "CDR1", "begin": int(v["CDR1Begin"]), "end": int(v["FR2Begin"])},
        {"name": "FR2", "begin": int(v["FR2Begin"]), "end": int(v["CDR2Begin"])},
        {"name": "CDR2", "begin": int(v["CDR2Begin"]), "end": int(v["FR3Begin"])},
        {"name": "FR3", "begin": int(v["FR3Begin"]), "end": int(v["CDR3Begin"])},
        {"name": "CDR3", "begin": int(v["CDR3Begin"]), "end": cdr3_end},
        {"name": "FR4", "begin": cdr3_end, "end": v_len + int(j["FR4End"])},
    ]
    for r in regions:
        r["begin"] += shift
        r["end"] += shift
        if r["begin"] % 3 != 0 or r["end"] % 3 != 0:
            raise AnnotationError(f"the length of {r['name']} is not a multiple of 3")
    return regions


POINT = re.compile(r"^([A-Za-z0-9_]+?)(Begin|End)(?:\(([+-]?\d+)\))?$")
REGION = re.compile(r"^[A-Za-z0-9_]+$")


def feature_pieces(feature):
    """The pieces of a feature in MiXCR's syntax, as (text, (region, edge, offset), (...)).
    `FIRSTBegin(+n):LASTEnd(-m)` pieces are joined by commas; a preset `FIRST:LAST` is the
    piece `FIRSTBegin:LASTEnd`. None for `Full`. Mirrors the model's assemblingFeaturePieces."""
    text = re.sub(r"\s+", "", feature)
    if text == "Full":
        return None

    def fail(part):
        raise ValueError(f'Assembling feature "{feature}": cannot read "{part}". Write pieces like '
                         f"CDR1Begin:FR3Begin(+16), joined by commas.")

    def point(part, t):
        m = POINT.match(t)
        if not m:
            fail(part)
        return (t, m.group(1), m.group(2), int(m.group(3) or 0))

    pieces = []
    for part in text.split(","):
        ends = part.split(":")
        if len(ends) != 2:
            fail(part)
        if all(REGION.match(e) and not POINT.match(e) for e in ends):
            ends = [f"{ends[0]}Begin", f"{ends[1]}End"]
        pieces.append((part, point(part, ends[0]), point(part, ends[1])))
    return pieces


def resolve_coverage(feature, regions, length):
    """Resolves a feature against one parent's top-level regions: (imputed region names,
    unread windows as [begin, end) pairs). A region no piece reaches is imputed; every other
    unread position is part of a window. Raises ValueError like the model's resolveCoverage."""
    pieces = feature_pieces(feature)
    if pieces is None:
        return [], []

    def err(msg):
        return ValueError(f'Assembling feature "{feature}": {msg}')

    by_name = {r["name"]: r for r in regions}

    def pos(p):
        text, name, edge, offset = p
        r = by_name.get(name)
        if r is None:
            raise err(f"reference point {text}: the parent has no region named {name}.")
        at = (r["begin"] if edge == "Begin" else r["end"]) + offset
        if at < 0 or at > length:
            raise err(f"reference point {text} falls outside the parent (0..{length}).")
        return at

    spans = []
    for text, a, b in pieces:
        begin, end = pos(a), pos(b)
        if begin >= end:
            raise err(f"piece {text} is empty or reversed.")
        spans.append((begin, end, text))
    spans.sort()
    for x, y in zip(spans, spans[1:]):
        if x[1] > y[0]:
            raise err(f"pieces {x[2]} and {y[2]} overlap.")

    covered = [False] * length
    for begin, end, _ in spans:
        for i in range(begin, end):
            covered[i] = True
    imputed = [r for r in regions if not any(covered[r["begin"]:r["end"]])]
    unread = [not covered[i] and not any(r["begin"] <= i < r["end"] for r in imputed)
              for i in range(length)]
    windows, i = [], 0
    while i < length:
        if not unread[i]:
            i += 1
            continue
        j = i
        while j < length and unread[j]:
            j += 1
        windows.append([i, j])
        i = j
    ignored = [r for r in regions if r.get("ignored")] + \
        [c for r in regions for c in r.get("children", []) if c.get("ignored")]
    for b, e in windows:
        cut = next((r for r in ignored if r["begin"] < e and b < r["end"]), None)
        if cut:
            raise err(f"the unread window [{b}, {e}) cuts the ignored region {cut['name']}, "
                      f"which reads must cover.")
    return [r["name"] for r in imputed], windows


def split_names(regions, imputed, windows):
    """The regions, not imputed, that an unread window cuts."""
    return [r["name"] for r in regions if r["name"] not in imputed
            and any(b < r["end"] and r["begin"] < e for b, e in windows)]


def apply_assembling_feature(label, parent_obj, length, feature, expected=None):
    """Marks the imputed regions of [parent_obj] and adds its unread windows, if any.
    [expected] is (imputed, split) as the workflow declared its columns, from the region names
    alone; the real coordinates must give the same, or a column would be missing or mislabelled."""
    try:
        imputed, windows = resolve_coverage(feature, parent_obj["regions"], length)
    except ValueError as e:
        die(f"{label}: {e}")
    if expected is not None:
        got = (imputed, split_names(parent_obj["regions"], imputed, windows))
        if [sorted(x) for x in got] != [sorted(x) for x in expected]:
            die(f"{label}: assembling feature '{feature}' imputes {got[0] or 'nothing'} and cuts "
                f"{got[1] or 'nothing'}, but from its names it should impute {expected[0] or 'nothing'} "
                f"and cut {expected[1] or 'nothing'}. An offset reaches past the next region border; "
                f"name the point from the region it falls in.")
    for r in parent_obj["regions"]:
        if r["name"] in imputed:
            r["imputed"] = True
    if windows:
        parent_obj["imputedWindows"] = [{"begin": b, "end": e} for b, e in windows]
    return parent_obj


def write_fasta(path, records):
    with open(path, "w", encoding="utf-8") as fh:
        for name, seq in records:
            fh.write(f">{name}\n{seq}\n")


def read_scheme(path):
    """parentId -> parent dict (regions plus completeFeatureName and any other settings)."""
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    return data.get("parents", {})


def copy_manual_region(r):
    """A drawn (non-auto) region passed through verbatim, keeping its ignored flag and any
    sub-regions — dropping them would lose a manual graft's columns in a run that also
    auto-detects another parent."""
    span = {"name": r["name"], "begin": int(r["begin"]), "end": int(r["end"])}
    if r.get("ignored"):
        span["ignored"] = True
    children = r.get("children")
    if children:
        span["children"] = [copy_manual_region(c) for c in children]
    return span


def cmd_split(args):
    with open(args.input, encoding="utf-8") as fh:
        parents = parse_fasta(fh.read())
    failures = check_parents(parents)
    unreadable = {f.get("parentId", "") for f in failures}
    v_records, j_records, domains = [], [], {}

    def add_domain(pid, seq, record, domain=None):
        # Gene names are sequential, not the parent id: repseqio cuts a gene name at `|`, and
        # refuses the V and J gene of one parent as the same gene.
        try:
            v_seq, j_seq, offset = split_domain(seq)
        except AnnotationError as e:
            failures.append(failure(pid, str(e), domain))
            return
        key = f"g{len(domains)}"
        v_records.append((f"{key}_Vgene", v_seq))
        j_records.append((f"{key}_Jgene", j_seq))
        domains[key] = {"pid": pid, "vLen": offset, **record}

    if args.scheme:
        # scFv: subdivide only the auto-detect domains, each within its own drawn span.
        scheme = read_scheme(args.scheme)
        by_id = dict(parents)
        marked = [(pid, r) for pid, ps in scheme.items() for r in ps.get("regions", [])
                  if r.get("autoDetect")]
        if not marked:
            die("the region scheme marks no domain for auto-detect.")
        for pid, r in marked:
            if pid in unreadable:
                continue
            if pid not in by_id:
                failures.append(failure(pid, "missing from the parents FASTA"))
                unreadable.add(pid)
                continue
            begin, end = int(r["begin"]), int(r["end"])
            add_domain(pid, by_id[pid][begin:end], {"domain": r["name"], "domainBegin": begin},
                       r["name"])
    else:
        for pid, seq in parents:
            if pid not in unreadable:
                add_domain(pid, seq, {"length": len(seq)})

    write_fasta(args.v_out, v_records)
    write_fasta(args.j_out, j_records)
    with open(args.splits_out, "w", encoding="utf-8") as fh:
        json.dump({"domains": domains, "failures": failures}, fh)


def load_anchors(path):
    """Compiled library -> (v_anchors, j_anchors), each gene key -> anchor-point map."""
    with open(path, encoding="utf-8") as fh:
        library = json.load(fh)
    v_anchors, j_anchors = {}, {}
    for entry in library:
        for gene in entry.get("genes", []):
            name = gene.get("name", "")
            ap = gene.get("anchorPoints", {})
            if name.endswith("_Vgene"):
                v_anchors[name[:-len("_Vgene")]] = ap
            elif name.endswith("_Jgene"):
                j_anchors[name[:-len("_Jgene")]] = ap
    return v_anchors, j_anchors


def expected_names(args):
    """(imputed, split) the workflow expects, or None when it passed none."""
    imp = getattr(args, "expect_imputed", None)
    spl = getattr(args, "expect_split", None)
    if imp is None and spl is None:
        return None
    names = lambda v: [n for n in (v or "").split(",") if n]
    return names(imp), names(spl)


def cmd_assemble(args):
    if args.scheme and args.assembling_feature:
        die("--assembling-feature applies to a single V-domain; it cannot be used with --scheme (scFv).")
    v_anchors, j_anchors = load_anchors(args.library)
    with open(args.splits, encoding="utf-8") as fh:
        splits = json.load(fh)

    failures = splits["failures"]
    annotated = {}  # (parent id, domain name or None) -> (domain record, regions)
    for key, s in splits["domains"].items():
        domain = s.get("domain")
        try:
            regions = domain_regions(v_anchors.get(key), j_anchors.get(key),
                                     int(s["vLen"]), int(s.get("domainBegin", 0)))
        except AnnotationError as e:
            failures.append(failure(s["pid"], str(e), domain))
            continue
        annotated[(s["pid"], domain)] = (s, regions)

    if args.report:
        with open(args.report, "w", encoding="utf-8") as fh:
            json.dump({"failures": failures}, fh)
        return
    if failures:
        die("There are problems with the parent sequences. "
            + " ".join(failure_text(f) for f in failures)
            + " Correct the sequences, or set their VDJ regions manually.")

    parents = {}
    if args.scheme:
        # scFv: each auto-detect domain's FR/CDR reassembled inside its own span (prefixed
        # with the domain name); every other region passes through as drawn. The `custom`
        # scheme tolerates the gaps between a germline FR4 and the next drawn region, and
        # there is no single complete feature across two chains.
        for pid, ps in read_scheme(args.scheme).items():
            out = []
            for r in ps.get("regions", []):
                if not r.get("autoDetect"):
                    out.append(copy_manual_region(r))
                    continue
                _, sub = annotated[(pid, r["name"])]
                # The domain is one container region (the whole-domain VH / VL sequence
                # column) holding its FR/CDR as children, prefixed and unique across the
                # parent. The children tile the container exactly, which mitool requires.
                children = [{"name": f"{r['name']}_{g['name']}",
                             "begin": g["begin"], "end": g["end"]} for g in sub]
                out.append({"name": r["name"],
                            "begin": children[0]["begin"], "end": children[-1]["end"],
                            "children": children})
            parent_obj = {"scheme": "custom", "regions": out}
            # Keep a manual parent's whole-feature name so mitool still emits its whole-variant
            # column; an scFv parent has none (its two domains span two chains).
            af = ps.get("completeFeatureName")
            if af:
                parent_obj["completeFeatureName"] = af
            parents[pid] = parent_obj
    else:
        for (pid, _), (split, regions) in annotated.items():
            parents[pid] = {
                "scheme": "vdj",
                "completeFeatureName": "VDJRegion",
                "regions": regions,
            }
            if args.assembling_feature:
                apply_assembling_feature(f"parent '{pid}'", parents[pid], int(split["length"]),
                                         args.assembling_feature, expected_names(args))

    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump({"version": 1, "parents": parents}, fh)


def cmd_apply_feature(args):
    """A manual scheme: the overlay as the model drew it, its imputed flags and windows resolved
    against the regions alone, since the model does not know an uploaded parent's length. Here
    each parent's real length is known, so positions past the last region that the feature does
    not reach become a window too: reads need not cover them."""
    with open(args.input, encoding="utf-8") as fh:
        seqs = dict(parse_fasta(fh.read()))
    with open(args.regions, encoding="utf-8") as fh:
        overlay = json.load(fh)
    for pid, parent_obj in overlay.get("parents", {}).items():
        if parent_obj.get("scheme") != "vdj":
            continue
        seq = seqs.get(pid)
        if seq is None:
            die(f"parent '{pid}': in the region scheme but not in the parents FASTA.")
        regions = parent_obj["regions"]
        imputed = [r["name"] for r in regions if r.get("imputed")]
        windows = [[w["begin"], w["end"]] for w in parent_obj.get("imputedWindows", [])]
        parent_obj.pop("imputedWindows", None)
        apply_assembling_feature(f"parent '{pid}'", parent_obj, len(seq), args.assembling_feature,
                                 (imputed, split_names(regions, imputed, windows)))
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(overlay, fh)


def cmd_expand_regions_nt(args):
    """Per-nt region band for the nucleotide composition map, from the resolved overlay.

    mitool's aa region-annotation drops every region not codon-aligned at the parent frame
    (such a region has no aa column), so deriving the nt band from it would lose any region whose
    nt boundaries are not codon-aligned — exactly the data the nt map exists to show. Reading the
    overlay's own nt spans keeps every region at its exact boundaries, codon-aligned or not, and needs no
    frame. region = the widest span over a position, subRegion = the narrowest (a graft inside
    its region); where nothing nests the two are equal. This is mitool's own rule at nt
    resolution (RepertoireTsvExporter writes the aa table the same way)."""
    with open(args.regions, encoding="utf-8") as fh:
        overlay = json.load(fh)
    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write("parentId\tposition\tregion\tsubRegion\n")
        for pid, ps in overlay.get("parents", {}).items():
            outer, inner = {}, {}
            for r in ps.get("regions", []):
                for sp in [r] + r.get("children", []):
                    begin, end = int(sp["begin"]), int(sp["end"])
                    width = end - begin
                    for pos in range(begin, end):
                        o = outer.get(pos)
                        if o is None or width > o[0]:
                            outer[pos] = (width, sp["name"])
                        i = inner.get(pos)
                        if i is None or width < i[0]:
                            inner[pos] = (width, sp["name"])
            for pos in sorted(outer):
                # 1-based positions, matching the nt state-matrix / nt-parent-residues axis.
                fh.write(f"{pid}\t{pos + 1}\t{outer[pos][1]}\t{inner[pos][1]}\n")


def main():
    parser = argparse.ArgumentParser(description="VDJ region auto-annotation glue.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_split = sub.add_parser("split", help="split parent FASTA at mid-CDR3 into V/J genes")
    p_split.add_argument("--input", required=True)
    p_split.add_argument("--v-out", dest="v_out", required=True)
    p_split.add_argument("--j-out", dest="j_out", required=True)
    p_split.add_argument("--splits-out", dest="splits_out", required=True)
    p_split.add_argument("--scheme", help="scFv region scheme; subdivide only its auto-detect domains")
    p_split.set_defaults(func=cmd_split)

    p_asm = sub.add_parser("assemble", help="compiled library + splits -> mitool overlay JSON")
    p_asm.add_argument("--library", required=True)
    p_asm.add_argument("--splits", required=True)
    p_out = p_asm.add_mutually_exclusive_group(required=True)
    p_out.add_argument("--out", help="the overlay; stops if a parent cannot be annotated")
    p_out.add_argument("--report", help="only list the parents that cannot be annotated, as JSON")
    p_asm.add_argument("--scheme", help="scFv region scheme; pass through non-auto regions")
    p_asm.add_argument("--assembling-feature", dest="assembling_feature",
                       help="a FIRST:LAST preset or MiXCR-syntax pieces; what it does not cover is imputed "
                            "(no --scheme only)")
    p_asm.add_argument("--expect-imputed", dest="expect_imputed",
                       help="comma-separated regions the workflow declared imputed")
    p_asm.add_argument("--expect-split", dest="expect_split",
                       help="comma-separated regions the workflow declared cut by a window")
    p_asm.set_defaults(func=cmd_assemble)

    p_app = sub.add_parser("apply-feature",
                           help="manual overlay + parent FASTA -> overlay resolved on the real lengths")
    p_app.add_argument("--input", required=True)
    p_app.add_argument("--regions", required=True)
    p_app.add_argument("--assembling-feature", dest="assembling_feature", required=True)
    p_app.add_argument("--out", required=True)
    p_app.set_defaults(func=cmd_apply_feature)

    p_exp = sub.add_parser("expand-regions-nt",
                           help="resolved overlay -> per-nt region band for the nt composition map")
    p_exp.add_argument("--regions", required=True)
    p_exp.add_argument("--out", required=True)
    p_exp.set_defaults(func=cmd_expand_regions_nt)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
