# GridLens project report

This folder holds the mini-project report: the LaTeX source, the compiled PDF, and everything needed to rebuild them.

The report source (`GridLens_Project_Report.tex`) and PDF contain the team's names and USNs, so they are kept locally and are **not** in the public GitHub repository. Everything else they use (bibliography, diagrams, figures, results and scripts) is here.

| Path | What it is |
|---|---|
| `GridLens_Project_Report.tex` | Report source, built on the supplied BMSCE template (`../MiniProject (2)/main.tex`) |
| `GridLens_Project_Report.pdf` | Compiled report (118 pages) |
| `references.bib` | Bibliography: the reference paper, its cited works, method references and tool documentation |
| `diagrams/GridLens.mdj` | Editable StarUML project containing all 25 diagrams |
| `diagrams/svg/` | SVG export of every diagram |
| `diagrams/build_uml.py`, `layout.py`, `staruml.py` | Scripts that generate `GridLens.mdj` |
| `diagrams/render.py` | Script that draws the SVG and PNG figures from the `.mdj` geometry |
| `figures/uml/` | PNG diagrams used in the report |
| `figures/screens/` | Screenshots taken by the end-to-end check |
| `figures/results/` | Result charts |
| `figures/logos/` | VTU and BMSCE logos, copied from the template folder |
| `figures/earlier_captures/` | Screenshots from an earlier build, kept but not used in the report |
| `data/uci-household-hourly-2007-2008.csv` | Second dataset: the public UCI household (2007–2008) converted to 17,544 hourly rows by `../scripts/prepare-uci-data.mjs` |
| `results/` | The app's own exports (bundled, 15-minute and UCI uploads), the end-to-end log, derived metrics, the context ablation, the original-versus-improved comparisons (`improvements-household.json`, `improvements-uci.json`) and the UCI preparation summary (`uci-preparation.json`) |
| `scripts/` | `e2e_check.py`, `result_figures.py`, `ablation.mjs` and `improvements.mjs` |

## Rebuilding

```sh
# 1. Diagrams
python3 report/diagrams/build_uml.py   # writes diagrams/GridLens.mdj
python3 report/diagrams/render.py      # writes diagrams/svg/*.svg and figures/uml/*.png (needs Playwright + Chrome)

# 2. Second dataset (UCI). Download household_power_consumption.zip from
#    https://doi.org/10.24432/C58K54 (CC BY 4.0), unzip it, then:
node scripts/prepare-uci-data.mjs path/to/household_power_consumption.txt

# 3. App screenshots and exports (also uploads the UCI file)
npm run build
npx vite preview --port 4317 --strictPort &
python3 report/scripts/e2e_check.py http://localhost:4317

# 4. Result charts, ablation and the original-versus-improved comparison
python3 report/scripts/result_figures.py
node report/scripts/ablation.mjs
node report/scripts/improvements.mjs household   # bundled data, about 2 minutes
node report/scripts/improvements.mjs uci         # UCI household, about 1.5 minutes

# 5. PDF
cd report && tectonic GridLens_Project_Report.tex
```

The PDF can also be built with `pdflatex` → `bibtex` → `pdflatex` ×2, or by uploading this folder to Overleaf.

## Notes

- **Where the numbers come from.** Every number in the results chapter comes from files in `results/`, which the app itself exported or which `improvements.mjs` and `ablation.mjs` wrote by running the same engine in Node.js, or from `npm test`. `ORIGINAL_OPTIONS` in `lib/engine.mjs` reproduces the earlier version's numbers exactly, so the before/after tables are like for like. The reference paper's figures appear only in Table 2.1, clearly labelled as the paper's own.
- **StarUML images.** The unlicensed StarUML command-line export stamps an "UNREGISTERED" watermark on images. To avoid it, `render.py` draws the figures directly from the view geometry in `GridLens.mdj`. Opening the `.mdj` in StarUML shows the same diagrams for editing. A licensed copy can export them officially.
- **Code under every formula.** Each formula in Chapter 5 is followed by the exact source lines that implement it (Code 5.x listings, copied line-for-line from `lib/engine.mjs` with their real line numbers). Appendix E indexes every formula against its file, lines and function, and lists the three items that have no direct implementation (a mathematical property, a theoretical guarantee and report arithmetic). After editing `lib/engine.mjs`, re-check that every listing still matches the source and update its line numbers.
- **Guide and HOD.** Project guide: Dr. Sheela S V, Professor. HOD: Dr. Selva Kumar S, Professor & HOD.
- **Still to add by hand:**
  - all signatures;
  - the similarity report and the AI-generated-content report (Appendix A placeholders).
