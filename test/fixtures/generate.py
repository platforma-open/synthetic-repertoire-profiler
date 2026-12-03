"""Writes the synthetic read sets the block tests run on, and their manifest.

One parent: a V-domain heavy chain (emibetuzumab VH protein, codon-recoded). Germline auto-detect
splits it into FR1 [0,75) CDR1 [75,99) FR2 [99,150) CDR2 [150,174) FR3 [174,285) CDR3 [285,315)
FR4 [315,345).

Three samples, each paired-end, every base Q40, with the same four variants:
  parent 40 pairs, a substitution in FR1 20, one in FR3 10, one in CDR3 30 (100 pairs).
  full     mates overlap and cover the whole parent       R1 [0,200)   R2 [140,345)
  partial  reads start inside FR1                          R1 [40,200)  R2 [140,345)
  gap      mates never meet: a 3 nt gap inside FR3        R1 [20,196)  R2 [199,345)

Every substitution changes the amino acid, so nt and aa variants count the same.
Output: ../assets/<sample>_R1.fastq.gz, ../assets/<sample>_R2.fastq.gz, manifest.json.

Usage: python3 -I generate.py
"""
import gzip
import json
import os

PARENT_ID = "emiVH"
PARENT = (
    "CAAGTTCAACTTGTTCAATCTGGTGCTGAAGTTAAGAAACCAGGTGCTTCTGTTAAAGTTTCTTGTAAAGCTTCTGGTTATACTTTTACTGATTAC"
    "TATATGCATTGGGTTAGACAAGCTCCAGGTCAGGGTTTGGAATGGATGGGTAGGGTTAATCCAAATAGGAGGGGTACTACTTATAATCAAAAGTTT"
    "GAAGGTCGTGTAACTATGACTACTGATACTTCTACGTCTACTGCTTATATGGAATTGCGTTCTCTTAGATCTGATGATACTGCTGTATATTACTGT"
    "GCTAGAGCTAATTGGTTGGACTATTGGGGTCAAGGCACTACCGTTACTGTTTCTTCT"
)
REGIONS = [("FR1", 0, 75), ("CDR1", 75, 99), ("FR2", 99, 150), ("CDR2", 150, 174),
           ("FR3", 174, 285), ("CDR3", 285, 315), ("FR4", 315, 345)]
SITES = {"FR1": 51, "FR3": 231, "CDR3": 300}
COUNTS = {"parent": 40, "FR1": 20, "FR3": 10, "CDR3": 30}
SAMPLES = {"full": ((0, 200), (140, 345)), "partial": ((40, 200), (140, 345)), "gap": ((20, 196), (199, 345))}

CODONS = {}
for i, c in enumerate("FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG"):
    CODONS["TCAG"[i // 16] + "TCAG"[i // 4 % 4] + "TCAG"[i % 4]] = c


def translate(s):
    return "".join(CODONS[s[i:i + 3]] for i in range(0, len(s) - len(s) % 3, 3))


def substitute(seq, pos):
    """The first other base at pos that changes the amino acid and makes no stop."""
    for b in "ACGT":
        if b == seq[pos]:
            continue
        m = seq[:pos] + b + seq[pos + 1:]
        if translate(m) != translate(seq) and "*" not in translate(m):
            return m
    raise ValueError(f"no non-synonymous substitution at {pos}")


def rc(s):
    return s.translate(str.maketrans("ACGT", "TGCA"))[::-1]


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    assets = os.path.join(here, "..", "assets")
    os.makedirs(assets, exist_ok=True)
    variants = {"parent": PARENT, **{name: substitute(PARENT, pos) for name, pos in SITES.items()}}
    for sample, ((a1, b1), (a2, b2)) in SAMPLES.items():
        r1, r2, n = [], [], 0
        for name, count in COUNTS.items():
            v = variants[name]
            for _ in range(count):
                s1, s2 = v[a1:b1], rc(v[a2:b2])
                r1.append(f"@{sample}_{n}\n{s1}\n+\n{'I' * len(s1)}\n")
                r2.append(f"@{sample}_{n}\n{s2}\n+\n{'I' * len(s2)}\n")
                n += 1
        for mate, lines in (("R1", r1), ("R2", r2)):
            # mtime=0 keeps the gzip bytes identical between runs.
            with open(os.path.join(assets, f"{sample}_{mate}.fastq.gz"), "wb") as raw:
                with gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as f:
                    f.write("".join(lines).encode())
    manifest = {
        "parentId": PARENT_ID,
        "parent": PARENT,
        "regions": [{"name": n, "begin": b, "end": e} for n, b, e in REGIONS],
        "sites": SITES,
        "counts": COUNTS,
        "samples": {s: {"r1": list(m1), "r2": list(m2)} for s, (m1, m2) in SAMPLES.items()},
    }
    with open(os.path.join(here, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
