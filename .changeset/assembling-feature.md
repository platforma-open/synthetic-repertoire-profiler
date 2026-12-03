---
"@platforma-open/milaboratories.synthetic-repertoire-profiler.block": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.kind": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.model": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.ui": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.workflow": minor
"@platforma-open/milaboratories.synthetic-repertoire-profiler.vdj-region-tools": minor
---

New "Assembling feature" setting for VDJ runs, like Amplicon Alignment's. Variants are built from a range of FR/CDR regions, for example CDR1:FR4. The regions outside it are set to the parent, and reads do not need to cover them. With "Impute non-covered parts from germline", those regions and the whole sequence are also shown as "Imputed" columns, with the parent's letters in lowercase. The QC table shows how many reads were completed this way.

A "Custom (advanced)" choice takes the feature in MiXCR syntax, for example `CDR1Begin:FR3Begin(+16),FR3Begin(+29):CDR3End`. Read pairs whose mates do not overlap are joined across an unread window between the pieces, filled from the parent; the QC table shows these as "Gap-Filled Reads".
