---
"@platforma-open/milaboratories.synthetic-repertoire-profiler.model": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.ui": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.workflow": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.vdj-region-tools": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.block": minor
---

Check the parents before the run: with VDJ auto-detect on, the block names the parents whose regions cannot be found and blocks the run, also while the check is running. A pasted FASTA with a repeated name, an empty sequence or characters that are not nucleotides is reported too. Auto-detect no longer fails on a parent name that contains "|".
