---
"@platforma-open/milaboratories.synthetic-repertoire-profiler.vdj-region-tools": patch
"@platforma-open/milaboratories.synthetic-repertoire-profiler.workflow": patch
"@platforma-open/milaboratories.synthetic-repertoire-profiler.block": patch
---

Build the nucleotide map's region band from the region overlay, not from the amino-acid band.

mitool writes region membership at amino-acid positions only, and it drops any region that is not codon-aligned at the parent frame. So a region whose nucleotide boundaries are not codon-aligned had no band on the nucleotide composition map. The band now reads the overlay's exact nucleotide spans. Every region appears at its real boundaries, whether or not it is codon-aligned, and the nucleotide band no longer depends on the amino-acid one.
