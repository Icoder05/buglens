// Build the BugLens research report (.docx). Numbers come from reports/research/data/*.json/csv.
// Run: node scripts/research/build_report.js   (after collect.py, figures.py, report_numbers.py)
//
// Captions use Word SEQ fields, and the "List of Figures" / "List of Tables" are real Word
// table-of-figures fields (TOC \c ... \h), so every entry is a clickable link. In-text references
// ("Table 7", "Figure 3") are resolved by building the document twice: the first pass records
// the number of every labelled table/figure, the second pass uses them.
const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, WidthType,
  AlignmentType, HeadingLevel, BorderStyle, ShadingType, LevelFormat, PageNumber, Header, Footer,
  TableOfContents, VerticalAlign, SequentialIdentifier,
} = require("docx");

const ROOT = path.resolve(__dirname, "..", "..");
const RES = path.join(ROOT, "reports", "research");
const FIG = path.join(RES, "figures");
const N = JSON.parse(fs.readFileSync(path.join(RES, "data", "report_numbers.json"), "utf8"));
const OUT = path.join(RES, "BugLens_Research_Report.docx");

const AUTHOR = "Kishan Phani Chitakana";
const FONT = "Arial";
const TEXT_W = 9070; // A4 width 11906 - 2 x 1418 (2.5 cm) margins, in DXA
const pct = (x, d = 1) => (100 * x).toFixed(d) + "%";
const pp = (x, d = 1) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(d);
const sys = (s) => N.main.find((r) => r.system === s);

// ------------------------------------------------------------------ numbering registry
let tableNo = 0, figNo = 0;
let REG = {};          // label -> number, filled during a pass
let PREV = {};         // numbers from the previous pass, used in text
const T = (id) => `Table ${PREV["T:" + id] ?? "?"}`;
const F = (id) => `Figure ${PREV["F:" + id] ?? "?"}`;

// ------------------------------------------------------------------ text helpers
function runs(text, base = {}) {
  // **bold**, *italic*
  const out = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(new TextRun({ text: text.slice(last, m.index), ...base }));
    const t = m[0];
    if (t.startsWith("**")) out.push(new TextRun({ text: t.slice(2, -2), bold: true, ...base }));
    else out.push(new TextRun({ text: t.slice(1, -1), italics: true, ...base }));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new TextRun({ text: text.slice(last), ...base }));
  return out;
}
const P = (text, opts = {}) => new Paragraph({ children: runs(text), spacing: { after: 120, line: 276 }, alignment: AlignmentType.JUSTIFIED, ...opts });
const H1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(t)], pageBreakBefore: true });
const H2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(t)] });
const B = (t) => new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: runs(t), spacing: { after: 60, line: 264 } });
const NUM = (t) => new Paragraph({ numbering: { reference: "numbers", level: 0 }, children: runs(t), spacing: { after: 60, line: 264 } });
const gap = () => new Paragraph({ spacing: { after: 120 }, children: [] });

// ------------------------------------------------------------------ captions (SEQ fields)
function caption(kind, id, text) {
  const n = kind === "Table" ? ++tableNo : ++figNo;
  REG[(kind === "Table" ? "T:" : "F:") + id] = n;
  return new Paragraph({
    style: "Caption",
    keepNext: true,
    spacing: { before: kind === "Table" ? 160 : 60, after: kind === "Table" ? 60 : 120 },
    children: [new TextRun({ text: `${kind} ` }), new SequentialIdentifier(kind), new TextRun({ text: ". " }),
      ...runs(text)],
  });
}

// ------------------------------------------------------------------ tables (three-line style)
const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const RULE = (sz) => ({ style: BorderStyle.SINGLE, size: sz, color: "000000" });

function table(id, cap, headers, rows, widths, opts = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const w = widths.map((x) => Math.round(x * TEXT_W / total));
  w[w.length - 1] += TEXT_W - w.reduce((a, b) => a + b, 0);
  const center = new Set(opts.center || []);
  const align = headers.map((_, i) => (center.has(i) ? AlignmentType.CENTER : AlignmentType.LEFT));
  const cell = (text, i, isHead, isLast) => new TableCell({
    width: { size: w[i], type: WidthType.DXA },
    verticalAlign: VerticalAlign.CENTER,
    shading: isHead ? { fill: "EDEDED", type: ShadingType.CLEAR, color: "auto" } : undefined,
    borders: { top: isHead ? RULE(12) : NONE, bottom: isHead ? RULE(6) : (isLast ? RULE(12) : NONE), left: NONE, right: NONE },
    margins: { top: 50, bottom: 50, left: 90, right: 90 },
    children: [new Paragraph({ alignment: isHead ? AlignmentType.CENTER : align[i], keepNext: !isLast || !!opts.note,
      children: runs(String(text), { size: 17, font: FONT, bold: isHead || undefined }) })],
  });
  const t = new Table({
    width: { size: TEXT_W, type: WidthType.DXA }, columnWidths: w,
    borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
    rows: [new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, i, true, false)) }),
      ...rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((v, i) => cell(v, i, false, ri === rows.length - 1)) }))],
  });
  const out = [caption("Table", id, cap), t];
  if (opts.note) out.push(new Paragraph({ spacing: { before: 60, after: 160 }, children: runs(opts.note, { size: 16, italics: true, color: "404040" }) }));
  else out.push(gap());
  return out;
}

// ------------------------------------------------------------------ figures + 5-part explanation
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
function figure(id, file, capText, ex, widthFrac = 1.0) {
  const f = path.join(FIG, file);
  const { w, h } = pngSize(f);
  const px = Math.round(605 * widthFrac); // 6.3 in at 96 dpi
  const img = new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120 },
    children: [new ImageRun({ type: "png", data: fs.readFileSync(f), transformation: { width: px, height: Math.round(px * h / w) },
      altText: { title: capText.slice(0, 60), description: capText, name: file } })] });
  const lab = [["What was measured", ex.measured], ["What it shows", ex.shows], ["Why this happens", ex.why],
    ["What it means", ex.means], ["Limitations", ex.limits]];
  const cw = [1900, TEXT_W - 1900];
  const box = new Table({
    width: { size: TEXT_W, type: WidthType.DXA }, columnWidths: cw,
    borders: { top: RULE(4), bottom: RULE(4), left: NONE, right: NONE, insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: "D9D9D9" }, insideVertical: NONE },
    rows: lab.map(([k, v], ri) => new TableRow({ cantSplit: true, children: [
      new TableCell({ width: { size: cw[0], type: WidthType.DXA }, shading: { fill: "F3F6FA", type: ShadingType.CLEAR, color: "auto" },
        margins: { top: 40, bottom: 40, left: 90, right: 90 },
        children: [new Paragraph({ keepNext: ri < lab.length - 1, children: [new TextRun({ text: k, bold: true, size: 17, font: FONT })] })] }),
      new TableCell({ width: { size: cw[1], type: WidthType.DXA }, margins: { top: 40, bottom: 40, left: 90, right: 90 },
        children: [new Paragraph({ keepNext: ri < lab.length - 1, children: runs(v, { size: 17, font: FONT }) })] })] })),
  });
  return [img, caption("Figure", id, capText), box, gap()];
}

// "In simple words" box at the start of each chapter
const simple = (lines) => [new Table({
  width: { size: TEXT_W, type: WidthType.DXA }, columnWidths: [TEXT_W],
  borders: { top: NONE, bottom: NONE, left: { style: BorderStyle.SINGLE, size: 24, color: "2E7D32" }, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
  rows: [new TableRow({ children: [new TableCell({ width: { size: TEXT_W, type: WidthType.DXA },
    shading: { fill: "EEF6EE", type: ShadingType.CLEAR, color: "auto" }, margins: { top: 90, bottom: 90, left: 180, right: 140 },
    children: [new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: "In simple words", bold: true, size: 19, font: FONT, color: "2E7D32" })] }),
      ...lines.map((l) => new Paragraph({ spacing: { after: 50 }, children: runs(l, { size: 19, font: FONT }) }))] })] })],
}), gap()];

// ------------------------------------------------------------------ numbers used in text
const S1 = sys("S1"), S2 = sys("S2"), S3 = sys("S3"), S4 = sys("S4"), S5 = sys("S5"),
  S6 = sys("S6"), S6b = sys("S6b"), S7 = sys("S7"), S8 = sys("S8"), A1 = sys("A1");
const cmp = (a, b, m) => N.paired.find((r) => r.comparison === `${a} − ${b}` && r.metric === m);
const ci = (r) => `${pp(100 * r.diff)} points [${pp(100 * r.low)}, ${pp(100 * r.high)}]`;
const pv = (p) => (p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);
const rep = N.llm_repeats;
const seeds = N.seeds;
const depth = Object.fromEntries(N.depth.map((d) => [d.depth, d]));
const rrf = Object.fromEntries(N.rrf.map((d) => [d.rrf_k, d]));
const fvl = Object.fromEntries(N.finetune.val.map((d) => [d.metric, d]));
const lat = N.latency;

// ================================================================== CONTENT
function buildContent() {
  tableNo = 0; figNo = 0; REG = {};
  const C = [];

  // ---------- Title page
  C.push(new Paragraph({ spacing: { before: 2200, after: 200 }, children: [new TextRun({ text: "BugLens", font: FONT, size: 56, bold: true, color: "1F3864" })] }));
  C.push(new Paragraph({ spacing: { after: 400 }, children: [new TextRun({
    text: "Finding where to fix a bug from its description: an experimental comparison of search, learning-to-rank and AI reranking on real GitHub issues",
    font: FONT, size: 30, color: "404040" })] }));
  C.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: "1F3864", space: 1 } }, children: [] }));
  C.push(new Paragraph({ spacing: { before: 300, after: 80 }, children: [new TextRun({ text: "Research report", font: FONT, size: 24, bold: true })] }));
  for (const [l, b] of [[`Author: ${AUTHOR}`, true], ["Version 1.1 — December 2026", false],
    ["Code and data: https://github.com/Icoder05/buglens", false],
    ["Companion workbook: BugLens_Research_Analysis.xlsx (all calculations and charts)", false]])
    C.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: l, font: FONT, size: 21, bold: b })] }));
  C.push(new Paragraph({ spacing: { before: 1500 }, children: runs(
    "*Scope.* This report measures how well BugLens **ranks** the files and functions that a bug fix will change, on a fixed public set of 300 real issues. It does not measure automatic bug fixing, developer productivity, or performance on private code.",
    { size: 19, color: "404040" }) }));

  // ---------- Abstract
  C.push(H1("Abstract"));
  C.push(P(`**Problem.** When someone reports a bug on GitHub, a developer first has to find *which code to change*. In a big project this can take a long time. This report tests how well different automatic methods find that code, using SWE-bench Lite [1]: 300 real bug reports from 12 popular Python projects, where the correct fix is known.`));
  C.push(P(`**What was done.** Nine ranking methods ("systems") were built and compared. They range from simple keyword search, to a neural network that understands the meaning of code (before and after extra training), to a small machine-learning model that re-orders the results, to a large language model (Google Gemini) that reads the top 10 results and picks the best ones. Every method was tested on the same 300 issues, and every result is reported with a 95% confidence interval (a range that shows how sure we can be).`));
  C.push(P(`**Main results.** The best method that uses no AI language model (S6) put a correct file in its top five suggestions for ${pct(S6["file_acc@5"].mean)} of issues (95% interval ${pct(S6["file_acc@5"].low)}–${pct(S6["file_acc@5"].high)}). Extra training of the neural network improved results by ${pp(100 * cmp("S4", "S2", "file_acc@5").diff)} percentage points. Adding the Gemini language model did not improve the top-10 list, but it made the **first** suggestion correct much more often (${pct(S6["file_acc@1"].mean)} → ${pct(S8["file_acc@1"].mean)}), at a cost of about ${Math.round(S8.tokens).toLocaleString("en")} tokens per issue. When the Gemini step was repeated three times on the same 50 issues, its first answer changed for ${pct(1 - rep.top1_identical_all, 0)} of them, so its results vary by about ±2 points from run to run.`));
  C.push(P(`**Conclusion.** Simple, cheap methods do most of the work; the AI language model mainly helps to pick the single best answer. Three of the four research hypotheses were supported fully or partly; using onboarding summaries as an extra signal did not give a clear improvement. The results come from one benchmark and one AI model version, so they should not be generalised without further tests.`));

  // ---------- Contents + lists
  C.push(new Paragraph({ pageBreakBefore: true, spacing: { after: 200 }, children: [new TextRun({ text: "Contents", font: FONT, size: 30, bold: true, color: "1F3864" })] }));
  C.push(new TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-2" }));
  C.push(H1("List of Figures"));
  C.push(new TableOfContents("List of Figures", { hyperlink: true, captionLabelIncludingNumbers: "Figure" }));
  C.push(H1("List of Tables"));
  C.push(new TableOfContents("List of Tables", { hyperlink: true, captionLabelIncludingNumbers: "Table" }));

  // ---------- Glossary
  C.push(H1("Key terms (glossary)"));
  C.push(P("This report uses some technical words. They are explained here in everyday language, so the rest of the report can be read without a background in machine learning."));
  C.push(...table("glossary", "Key terms used in this report.",
    ["Term", "Meaning in simple words"],
    [["Bug localization", "Finding which files and functions must be changed to fix a reported bug."],
      ["Issue", "A bug report written by a user on GitHub (the input to every system)."],
      ["Patch / gold fix", "The real code change that fixed the issue. It is used only to check answers, never shown to the systems."],
      ["Gold label", "The correct answer for an issue: the files and functions the real patch changed."],
      ["Chunk", "A small searchable piece of code: one function, one class, or the leftover code of a file."],
      ["BM25 (keyword search)", "A classic search method that scores code by how many rare words it shares with the issue."],
      ["Embedding / dense search", "A neural network turns text and code into lists of numbers; similar meaning gives similar numbers, so it can match ideas even when the words differ."],
      ["Fine-tuning", "Giving a pre-trained neural network extra training on examples from our task so it gets better at it."],
      ["Rank fusion (RRF)", "Combining two ranked lists into one by giving points to items near the top of either list."],
      ["Reranker", "A second step that re-orders the top results of a first search."],
      ["LambdaRank", "A machine-learning method (built from many small decision trees) that learns how to order a list well."],
      ["LLM (large language model)", "An AI model that reads and writes text, here Google Gemini 3.5 Flash-Lite."],
      ["Token", "A small piece of text (about three-quarters of a word) that an LLM reads or writes; more tokens = more cost and time."],
      ["Acc@k (accuracy at k)", "The share of issues where a correct answer appears in the first k suggestions. Acc@5 = 86.7% means: for 86.7% of issues, a right answer was in the top 5."],
      ["MRR (mean reciprocal rank)", "A score that rewards putting the right answer first: 1 if it is first, 1/2 if second, 1/3 if third, and so on, then averaged."],
      ["Percentage point (pp / points)", "The difference between two percentages. 60% → 76% is +16 points (not +16%)."],
      ["Confidence interval (95% CI)", "A range that shows how sure we can be about a result. A narrow range means a precise result."],
      ["Bootstrap", "A way to compute confidence intervals: redo the calculation 1,000 times on random re-samples of the 300 issues and see how much it moves."],
      ["Paired comparison", "Comparing two systems on exactly the same issues, which makes small differences easier to detect."],
      ["McNemar test / p-value", "A test that asks: could the difference between two systems be just luck? A small p-value (below 0.05) means luck is an unlikely explanation."],
      ["Seed", "A starting number for randomness; changing it shows how much results depend on chance."],
      ["Leave-one-repo-out", "Train on 11 projects and test on the 12th, then repeat for each project, so the model is always tested on a project it has never seen."],
      ["Static analysis", "Reading code without running it, e.g. to see which files import which."],
      ["PageRank", "A score that shows how 'central' a file is: files that many important files depend on score high."]],
    [26, 74]));

  // ---------- 1 Introduction
  C.push(H1("1. Introduction and problem statement"));
  C.push(...simple(["When a bug is reported, someone has to find where in the code the problem is. This project builds tools that suggest those places automatically, and tests carefully how well they work, how much they cost, and how reliable the results are."]));
  C.push(H2("1.1 The problem"));
  C.push(P("Fixing a bug starts with *localization*: deciding which files and functions to change. In a large project with thousands of files, this is slow, especially for people new to the code. Researchers have treated this as a search problem since at least BugLocator [3]. SWE-bench [1] made it possible to test such methods on real GitHub issues, because for each issue it provides the real fix."));
  C.push(P("Recent systems often use large AI language models (LLMs) or AI agents for this [2], [6], [7], [9]. They work well but cost money per use and do not always give the same answer twice. This project asks a practical question: **how far can cheaper, repeatable methods go, where does an LLM really help, and what does that help cost?**"));
  C.push(H2("1.2 Objectives"));
  for (const o of ["**O1.** Build a working system that suggests the files and functions to fix for a GitHub issue.",
    "**O2.** Compare several methods fairly: same issues, same settings, same measurements.",
    "**O3.** Measure how certain the results are (confidence intervals, statistical tests, repeated runs).",
    "**O4.** Measure cost: AI tokens, time and computer resources, not only accuracy.",
    "**O5.** Build and evaluate an onboarding tool (diagrams and cited summaries) that helps newcomers understand a project."]) C.push(B(o));
  C.push(H2("1.3 Research questions"));
  C.push(...table("rqs", "The four research questions and the systems used to answer them.",
    ["ID", "Research question", "Systems compared"],
    [["RQ1", "Is combining keyword search and neural search better than using either one alone?", "S1, S2, S3"],
      ["RQ2", "Does extra training of the neural search on other projects help on new, unseen projects?", "S2 vs S4; S3 vs S5"],
      ["RQ3", "Can a small learned reranker do as well as an AI language model reranker, and at what cost?", "S5, S6, S7, S8"],
      ["RQ4", "Do the summaries written for newcomers also help the ranking when used as an extra signal?", "S6 vs S6b"]],
    [8, 70, 22]));
  C.push(H2("1.4 What this report claims, and what it does not"));
  C.push(P(`To keep the claims honest, ${T("claims")} lists claims this report avoids and the more careful wording the evidence supports.`));
  C.push(...table("claims", "Claims avoided and the grounded wording used instead.",
    ["Avoided claim", "Grounded wording", "Reason"],
    [["An automatic bug-fixing system", "A tool that suggests where a fix is likely", "Generated patches were not tested"],
      ["Highly accurate on any code", "Measured accuracy on 300 issues from 12 Python projects", "No tests on private or non-Python code"],
      ["The AI version is better", "Better first answer in these tests, at ~5–6 thousand tokens per issue", "Top-10 results did not improve; AI answers vary between runs"],
      ["Speeds up learning a codebase", "Produces correct diagrams and cited summaries", "No study with real users was done"]],
    [30, 40, 30]));

  // ---------- 2 Literature review
  C.push(H1("2. Literature review"));
  C.push(...simple(["Before building anything, I reviewed what other researchers have done. Older work used keyword search and learning-to-rank; newer work uses neural networks and AI language models. Most papers report accuracy but rarely report cost or how stable the results are — that gap is what this project focuses on."]));
  C.push(P("Numbers from other papers are given only as background. They use different measurements, data subsets and AI models, so they cannot be compared directly with the results in Chapter 9."));
  C.push(H2("2.1 Classic search-based bug localization"));
  C.push(P("Early methods treated a bug report like a search query and source files like web pages. BugLocator [3] ranked files by word similarity and by similar past bugs. Ye, Bunescu and Liu [4] combined many signals (word similarity, documentation, bug-fix history) with a learning-to-rank model and found better rankings. Two lessons from this work are used here: keyword search is a strong starting point, and combining several signals with a learned model helps. A limitation is that these studies used Java projects and file-level answers only."));
  C.push(H2("2.2 The benchmark: SWE-bench and SWE-bench Lite"));
  C.push(P("SWE-bench [1] collects real GitHub issues together with the project's code *before* the fix and the real fix itself. From the fix we can tell exactly which files and functions were changed, which gives the correct answers. SWE-bench Lite is a 300-issue subset. Xia et al. [2] checked it by hand and found that some issues already contain the solution (4.3%), some miss important information (10.0%), and some contain misleading hints (5.0%). So part of every result on Lite, including ours, reflects how well-written the issues are."));
  C.push(H2("2.3 Neural code search"));
  C.push(P("Neural search turns text and code into lists of numbers (embeddings) so that similar meanings are close together [14]. These models are trained by showing them matching pairs (an issue and its fixed code) and non-matching pairs. Using larger training batches helps, and a technique called gradient caching [15] makes large batches possible on a small graphics card. This project uses CodeRankEmbed [5], a public code-search model, as its neural search engine."));
  C.push(H2("2.4 AI language models and agents"));
  C.push(P("Agentless [2] uses an AI model to narrow down first the files and then the functions, and then repairs the bug. LocAgent [7] lets an AI agent explore a graph of the code. SweRank [6] first searches and then lets an AI model re-order the results. BLAgent [9] gives an AI model a short filtered list of candidate files and reports over 78% correct first answers on Lite with open-source models. A common pattern is **search first, then let an AI re-order a short list** — the same idea as systems S7 and S8 here."));
  C.push(H2("2.5 Code summaries for search"));
  C.push(P("Meta-RAG [8] writes summaries of large codebases and uses them to find bugs, reporting 84.67% correct files and 53.0% correct functions on Lite. This is close to RQ4. The difference here is that our summaries were written to help *people* understand the code, every sentence is checked against real code lines, and they are used only as one extra signal."));
  C.push(H2("2.6 Combining rankings"));
  C.push(P("BM25 [10] is a standard keyword-search formula. Reciprocal Rank Fusion [11] combines rankings without needing to compare their scores. LambdaRank / LambdaMART [12], usually built with LightGBM [13], learn to order lists directly and are good at combining many different signals."));
  C.push(...table("related", "Selected related work (results as reported by each paper; not directly comparable).",
    ["Work", "Approach", "Data", "Reported result (background only)"],
    [["BugLocator [3]", "Word similarity + similar past bugs", "Java projects", "Better than earlier methods"],
      ["Ye et al. [4]", "Learning to rank with many signals", "Java projects", "Better than two earlier methods"],
      ["Agentless [2]", "AI narrows files, then functions, then repairs", "SWE-bench Lite", "Repairs 27–32% of issues (version-dependent)"],
      ["LocAgent [7]", "AI agent exploring a code graph", "SWE-bench Lite", "High file accuracy (depends on setup)"],
      ["SweRank [6]", "Search + AI re-ordering", "SWE-bench Lite", "Best results in that paper's comparison"],
      ["Meta-RAG [8]", "Code summaries for search", "SWE-bench Lite", "84.67% files, 53.0% functions"],
      ["BLAgent [9]", "AI re-orders a filtered short list", "SWE-bench Lite", ">78% correct first file (open-source AI)"]],
    [17, 35, 18, 30], { note: "Each paper measures things slightly differently, so these numbers are context, not a ranking." }));
  C.push(H2("2.7 Gaps this project addresses"));
  for (const g of ["**Cost is rarely reported.** Many AI-based results do not say how many tokens they used or how much results change between runs → objective O4 and the repeated-run test.",
    "**Uncertainty is rarely reported.** With 300 issues, a single percentage can easily be ±5 points off → objective O3.",
    "**Cheap learned rerankers are rarely compared with AI rerankers** on the same candidates → RQ3.",
    "**Summaries for humans are not tested as signals for machines** → RQ4."]) C.push(B(g));

  // ---------- 3 Methodology
  C.push(H1("3. How the system works"));
  C.push(...simple(["Every system follows the same steps: cut the project's code into small pieces, search those pieces using the bug report, and then (optionally) re-order the best results. Each system adds one step to the previous one, so we can see exactly what each step contributes."]));
  C.push(P(`For each issue, the project's code is taken *exactly as it was before the fix*. Each Python file is cut into chunks: one per function, one per class, and one for the remaining code. The correct answers are found automatically from the real fix: every changed line is matched to the chunk that contains it. ${F("method")} shows how the systems are built from these parts.`));
  C.push(...figure("method", "fig01_method_overview.png", "How the nine systems are built from shared parts. Grey boxes are extra signals; the orange box is the only step that uses an AI language model.", {
    measured: "Nothing — this is a diagram of how the systems are put together.",
    shows: "S1 and S2/S4 are single search methods; S3/S5 combine two searches; S6/S6b re-order the combined top 50; S7/S8 send the top 10 to the Gemini AI model.",
    why: "Each system adds one part to an earlier system, so comparing neighbouring systems isolates the effect of that one part.",
    means: "For example, 'S6 vs S5' measures only the learned reranker, and 'S8 vs S6' measures only the AI step.",
    limits: "Later steps depend on earlier ones: S6 can only re-order what S5 found, so it cannot recover a correct answer S5 missed (see Section 7.4).",
  }, 0.6));
  C.push(...table("systems", "The nine systems compared in this study.",
    ["System", "What it does", "Trained on", "Uses AI model"],
    [["S1", "Keyword search (BM25)", "—", "No"], ["S2", "Neural code search (CodeRankEmbed, unchanged)", "Public pre-training", "No"],
      ["S3", "S1 and S2 combined (rank fusion)", "—", "No"], ["S4", "Neural code search after extra training", "2,571 examples from 16 projects", "No"],
      ["S5", "S1 and S4 combined (rank fusion)", "—", "No"], ["S6", "S5 + learned reranker (LambdaRank, 21 signals)", "Other test projects (leave-one-repo-out)", "No"],
      ["S6b", "S6 + similarity to onboarding summaries", "As S6", "Summaries only"], ["S7", "S5 + Gemini re-orders the top 10", "—", "Yes"],
      ["S8", "S6 + Gemini re-orders the top 10", "—", "Yes"], ["A1", "S5 with extra maintainer hints in the query (side test)", "—", "No"]],
    [9, 50, 28, 13], { center: [3] }));

  // ---------- 4 DoE
  C.push(H1("4. Design of experiments"));
  C.push(...simple(["Before running the tests, I wrote down exactly what I would compare, what I expected, and how I would measure it. This prevents 'choosing the best-looking result afterwards'. Everything that could change the results — data, settings, randomness, computer — was kept the same for all systems."]));
  C.push(P("The research questions, systems, measurements, random seed and the list of comparisons were saved in configuration files before the test runs. Two comparisons were added later (S4 vs S2 and S8 vs S6); they are marked as added."));
  C.push(H2("4.1 Hypotheses"));
  C.push(P("A *hypothesis* is the expected effect we test. For each one there is also a 'null hypothesis' (H0) that says *there is no difference*; the statistical tests check whether the data give enough evidence against H0."));
  C.push(...table("hyp", "Hypotheses tested (H1 = the expected effect; H0 = no difference).",
    ["", "Expected effect (H1)", "Main measurement", "Comparison"],
    [["H1", "Combining keyword and neural search finds fix locations better than either alone", "File Acc@5, Function Acc@10", "S3 vs S1, S3 vs S2"],
      ["H2", "Extra training on other projects improves neural search on new projects", "File Acc@5", "S4 vs S2; S5 vs S3"],
      ["H3", "A learned reranker improves its input list, and an AI reranker improves the first answer", "Function Acc@10; File Acc@1", "S6 vs S5; S7/S8 vs S6"],
      ["H4", "Onboarding summaries improve the learned reranker", "Function Acc@10", "S6b vs S6"]],
    [6, 50, 22, 22]));
  C.push(H2("4.2 Variables"));
  C.push(P("*Independent variables* are what we change on purpose; *dependent variables* are what we measure; *controlled variables* are kept the same so they cannot affect the comparison."));
  C.push(...table("vars", "Variables in the experiment.",
    ["Type", "Variable", "Values / how it is handled"],
    [["Independent (changed)", "Search method", "Keyword, neural, combined"], ["Independent (changed)", "Neural model training", "Unchanged vs extra-trained"],
      ["Independent (changed)", "Reranker", "None, LambdaRank, LambdaRank + summaries, AI model"], ["Dependent (measured)", "Ranking quality", "File Acc@1/3/5, MRR; Function Acc@5/10, Recall@10, MRR"],
      ["Dependent (measured)", "Cost", "AI tokens per issue, seconds per issue, memory, total time"],
      ["Controlled (kept same)", "Data", "The same 300 issues and code versions for every system"], ["Controlled (kept same)", "Randomness", "Fixed random seed 42"],
      ["Controlled (kept same)", "Software", "Exact package versions; AI temperature 0"], ["Controlled (kept same)", "Hardware", "One PC: GTX 1660 SUPER 6 GB graphics card, 6-core CPU"],
      ["Noted risk", "Project mix", "Two projects (django 114, sympy 77) make up 64% of issues"],
      ["Noted risk", "AI randomness", "Measured with repeated runs (Section 7.3)"]],
    [22, 24, 54]));
  C.push(H2("4.3 Datasets"));
  C.push(...table("datasets", "Datasets used.",
    ["Dataset", "Size", "Projects", "Used for"],
    [["SWE-bench Lite test", "300 issues", "12 (django 114, sympy 77, others 3–23)", "All main results"],
      ["SWE-bench Lite dev", "23 issues", "6 other projects", "Second dataset (check)"],
      ["Training examples (from SWE-bench train)", "2,571", "16 different projects", "Extra training of neural search"],
      ["Validation examples", "429", "2 more projects (meson, numpy)", "Checking the extra training"]],
    [30, 14, 34, 22], { center: [1], note: "The training projects never overlap with the test projects; this is checked automatically in the code." }));
  C.push(H2("4.4 Baselines and measurements"));
  C.push(P("A *baseline* is the simple method everything else is compared against. Keyword search (S1) is the basic baseline and unchanged neural search (S2) is the neural baseline. Every measurement is a share of the 300 issues, so 0.867 means 86.7% of issues."));
  C.push(...table("metrics", "How results are measured.",
    ["Measurement", "How it is calculated", "Question it answers"],
    [["File Acc@k", "1 if a correct file is in the top k files, else 0; averaged over issues", "Would a developer find a right file in the first k suggestions?"],
      ["Function Acc@k", "The same, for functions", "Same question, at function level"],
      ["Function Recall@10", "Share of all changed functions found in the top 10", "How much of a multi-function fix is found?"],
      ["MRR", "Average of 1 / position of the first correct answer", "How close to the top is the first right answer?"],
      ["Tokens per issue", "AI input + output tokens, from the AI service's usage report", "How much AI cost does a system use?"]],
    [20, 45, 35]));
  C.push(H2("4.5 Procedure"));
  for (const s of ["Each system was run once on all 300 issues with fixed settings; every answer was saved.",
    "The learned reranker was tested with leave-one-repo-out: trained on 11 projects, tested on the 12th, repeated for all 12.",
    "Model settings were fixed in advance and not tuned on the test issues.",
    "Extra repeated runs and sensitivity checks (Chapter 7) were added to see how much results depend on chance and settings."]) C.push(NUM(s));

  // ---------- 5 Statistical validity
  C.push(H1("5. Statistical validity"));
  C.push(...simple(["With 300 issues, every percentage has some uncertainty — roughly ±4 to ±6 points. So a difference of 1–2 points between two systems may just be luck. This chapter explains how the study makes sure its conclusions are not based on luck."]));
  C.push(H2("5.1 Sample size and precision"));
  C.push(P("With 300 issues, the 95% confidence interval for an accuracy near 50% is about ±5.7 points wide on each side; near 85% it is about ±4.0 points. In simple terms: differences smaller than about 3 points are hard to prove with this amount of data."));
  C.push(H2("5.2 Paired comparisons"));
  C.push(P("All systems answer the *same* 300 issues. This allows a *paired* comparison: for each issue we see which systems got it right. This is fairer and more sensitive than comparing two averages, because an issue that is hard for one system is usually hard for the others too. Two paired methods are used: a bootstrap confidence interval for the difference [16], and the McNemar test [17], which looks only at issues where exactly one of the two systems was right."));
  C.push(H2("5.3 Many comparisons"));
  C.push(P("Ten comparisons are reported. With a 5% threshold, about one of ten could look significant purely by chance. So results with p-values between 0.01 and 0.05 are treated as weaker evidence. To keep things simple, no extra correction formula is used; instead, the full interval and the count of disagreeing issues are always shown."));
  C.push(H2("5.4 Data quality"));
  for (const s of ["The correct answers are taken from real fixes. Sometimes a fix also changes unrelated code, which adds a few extra 'correct' functions.",
    "All 300 test issues produced at least one correct function. Three were also checked by hand against their fixes and matched.",
    "Some Lite issues are unclear or misleading [2]. This affects every system equally but limits the best possible accuracy."]) C.push(B(s));
  C.push(H2("5.5 Threats to validity"));
  C.push(P("A *threat to validity* is anything that could make the conclusions wrong or less general."));
  C.push(...table("threats", "Threats to validity and how they were handled.",
    ["Threat", "Type", "How it was handled"],
    [["Two projects dominate the test set", "Generalisation", "Results per project are reported (Section 9.4)"],
      ["The AI and neural models may have seen these public projects during their training", "Fairness", "Cannot be controlled; stated as a limitation"],
      ["AI answers change between runs", "Reliability", "Measured with 3 repeated runs on 50 issues"],
      ["The free AI model version may change", "Repeatability", "Model name and every AI answer saved"],
      ["Settings fixed rather than tuned", "Design", "Sensitivity checks of two key settings"],
      ["Only one computer used", "Generalisation", "Speed numbers apply to this computer only"]],
    [44, 18, 38]));

  // ---------- 6 Data collection
  C.push(H1("6. Data collection and management"));
  C.push(...simple(["Every step saved its results, times and errors to files, so that every number in this report can be traced back and checked. Nothing was typed in by hand."]));
  C.push(P(`${T("data")} lists the data files behind this report. They are in reports/research/data and are also loaded into the Excel workbook.`));
  C.push(...table("data", "Data collected for this report.",
    ["File", "Rows", "What it contains"],
    [["per_instance_metrics.csv", "3,161", "One row per system × issue: every measurement, tokens and time (test and dev)"],
      ["llm_calls.csv", "943", "Every Gemini call: tokens in/out, seconds, whether the answer was valid"],
      ["llm_repeats.csv", "150", "50 issues × 3 repeated Gemini runs"],
      ["latency_repeats.csv", "450", "50 issues × 3 repeats × 3 search steps, in milliseconds"],
      ["stage_durations.csv", "90", "Start, end and duration of every pipeline step (from the logs)"],
      ["ltr_seed_iterations / rrf_k_sensitivity / candidate_depth", "5 / 6 / 6", "Repeated-run and sensitivity results"],
      ["bootstrap_samples.csv", "1,000", "Re-sampled differences for four key comparisons"],
      ["events_and_errors.csv", "8", "Problems that happened, their causes and fixes"],
      ["manifest.json", "—", "Code version, package versions, dataset name, settings"]],
    [36, 10, 54], { center: [1] }));
  C.push(H2("6.1 Checking and storing the data"));
  for (const s of ["**Fingerprinted storage.** Saved results are stored under a fingerprint (hash) of their exact input, so a saved result can never be mixed up with a different input.",
    "**Format checks.** Every saved record is checked against a fixed format when it is written and read.",
    `**Leakage guard.** Before any text is sent to the AI model, it is checked to make sure it does not contain the real fix. One false alarm happened and is recorded in ${T("incidents")}.`,
    "**Logs.** Every pipeline step records when it started, when it ended and whether it succeeded."]) C.push(B(s));
  C.push(H2("6.2 Problems that happened"));
  C.push(P("Recording problems honestly is part of good research practice. All of them were fixed, and none changed the final results."));
  C.push(...table("incidents", "Problems recorded during the project.",
    ["Date", "Part", "What happened", "How it was fixed"],
    [["2026-10-21", "Neural search", "Model would not load with the installed library versions", "Added a missing package and a small compatibility fix"],
      ["2026-10-21", "Neural search", "Half-precision mode was 4.3× slower on this graphics card", "Used normal precision"],
      ["2026-10-25", "Extra training", "~15 minutes per step; run stopped at step 31 of 41", "Smaller sub-batches (same result); 37 minutes total"],
      ["2026-11-11", "Code analysis", "Crash on one extremely deeply nested file", "File counted as unreadable; test added"],
      ["2026-11-14", "AI model", "The planned model was no longer offered to new users", "Switched to gemini-3.5-flash-lite"],
      ["2026-11-14", "Leakage guard", "False alarm on one issue", "Check refined; real leakage still blocked"],
      ["2026-11-14", "AI model", "Free daily limit reached during a run", "Stopped safely; continued next day from saved answers"],
      ["2026-11-14", "AI reranker", "1 of 300 answers unusable in S7 and in S8", "Kept the original order for those (recorded)"]],
    [13, 15, 40, 32]));
  C.push(H2("6.3 Resources used"));
  C.push(...table("resources", "Measured resource use.",
    ["Resource", "Measured value"],
    [["Downloaded project code (git)", "4.5 GB"], ["Saved neural vectors / code chunks / keyword indexes", "764 MB / 701 MB / 940 MB"],
      ["Extra-trained neural model", "522 MB"], ["Graphics-card memory during training (sub-batch 4 / 8)", "3.65 GB / 6.15 GB (8 does not fit the 6 GB card)"],
      ["Extra training time", "37 minutes (41 steps)"], ["Converting all test code with the trained model", "107 minutes (175,679 chunks)"],
      ["AI calls (all experiments)", `${N.llm_calls.n} calls, ${(N.llm_calls.tokens_total / 1e6).toFixed(2)} million tokens, $0 (free tier)`],
      ["Rebuilding every result from saved data", "9.1 minutes, 0 AI calls"]], [55, 45]));

  // ---------- 7 Iterations
  C.push(H1("7. Iterations and repeated testing"));
  C.push(...simple(["A result from a single run might be lucky. So I repeated parts of the experiment in five ways: on each project separately, with different random seeds, by asking the AI the same question three times, with different settings, and on a second small dataset. The main conclusions held in all of them."]));
  C.push(H2("7.1 Repeating across projects"));
  C.push(P(`The learned reranker was trained 12 times, each time leaving out one project and testing on it. Compared with its input (S5), it was better on ${N.folds.higher} projects, equal on ${N.folds.equal} and worse on ${N.folds.lower} (${F("folds")}).`));
  C.push(...figure("folds", "fig07_loro_folds.png", "Change in Function Acc@10 from the learned reranker (S6 − S5) on each held-out project.", {
    measured: "For each of the 12 projects: Function Acc@10 of S6 minus that of S5, after training the reranker on the other 11 projects.",
    shows: "Gains on the five largest projects (django +4.4, sympy +6.5, scikit-learn +13.0, sphinx +18.8, matplotlib +4.3 points), no change on four small ones, and losses on pytest (−5.9), astropy (−16.7) and seaborn (−25.0).",
    why: "The losses are on small projects with 4–17 issues, where one or two issues change the percentage a lot. Big projects also give more training examples.",
    means: "The reranker's average gain comes mainly from the large projects; on very small projects its effect is not proven.",
    limits: "Percentages for projects with fewer than 10 issues are unstable, so no per-project confidence ranges are shown.",
  }));
  C.push(H2("7.2 Repeating with different random seeds"));
  C.push(P(`The main reranker gives the same answer every time. To see how much training randomness matters, a version with built-in randomness was trained with 5 different seeds (${F("seeds")}). Function Acc@10 varied only between ${pct(seeds["func_acc@10"].min)} and ${pct(seeds["func_acc@10"].max)}, and File Acc@1 between ${pct(seeds["file_acc@1"].min)} and ${pct(seeds["file_acc@1"].max)}.`));
  C.push(...figure("seeds", "fig10_ltr_seed_iterations.png", "Results of the reranker trained with 5 different random seeds (dots) and of the version used in the main results (line).", {
    measured: "Four measurements on the 300 test issues for 5 training runs that differ only in their random seed.",
    shows: "The spread between seeds is about 1 point. The random version is slightly better on Function Acc@10 and slightly worse on File Acc@1.",
    why: "Randomness during training helps some measurements and hurts others a little; one issue equals 0.33 points.",
    means: "Training randomness matters much less than the general uncertainty (about ±5 points), and the reported S6 is a typical result, not a lucky one.",
    limits: "Only 5 seeds were tried, and the random version is close to, but not the same as, S6.",
  }, 0.65));
  C.push(H2("7.3 Asking the AI the same question three times"));
  C.push(P(`The same Gemini question was sent three times for 50 randomly chosen issues, with identical input and the 'no randomness' setting (temperature 0). The first answer was the same in all three runs for ${pct(rep.top1_identical_all, 0)} of issues, and the whole top-10 order was identical for only ${pct(rep.full_ranking_identical_all, 0)} (${F("repeats")}).`));
  C.push(...figure("repeats", "fig11_llm_repeat_runs.png", "How stable the Gemini reranker is: accuracy in three identical runs (left) and how often the runs agree (right), 50 issues.", {
    measured: "For 50 issues, the Gemini ranking of the same 10 candidates in three separate calls with identical input.",
    shows: `Accuracy changed by up to 4 points between runs (${pct(rep.acc_by_repeat.gold_file_top1["0"], 0)}, ${pct(rep.acc_by_repeat.gold_file_top1["1"], 0)}, ${pct(rep.acc_by_repeat.gold_file_top1["2"], 0)}). The first answer was mostly stable, but the full order changed for more than half of the issues.`,
    why: "Even with randomness switched off, online AI services are not guaranteed to give identical answers (technical effects on the provider's servers).",
    means: "The AI systems' single-run results include about ±2 points of extra variation. The AI's large gain at rank 1 (+16 points) is much bigger than this variation, so that conclusion is safe.",
    limits: "Only 50 issues, 3 runs, one model version and one day.",
  }));
  C.push(H2("7.4 Changing settings"));
  C.push(P(`Two settings were changed to see how sensitive the results are. The fusion setting k changed File Acc@5 by at most ${(100 * (rrf[60]["file_acc@5"] - rrf[1]["file_acc@5"])).toFixed(1)} points (${F("rrf")}). The number of candidates passed to the reranker sets an upper limit: the correct function is within the top 50 candidates for ${pct(depth[50].gold_function_in_top)} of issues and within the top 200 for ${pct(depth[200].gold_function_in_top)} (${F("depth")}).`));
  C.push(...figure("rrf", "fig09_rrf_k_sensitivity.png", "Effect of the rank-fusion setting k on the combined search (S5).", {
    measured: "S5 accuracy for k = 1, 10, 30, 60, 100 and 300 on all 300 issues.",
    shows: "File-level accuracy is almost the same for k = 30 or higher. Function Acc@10 is best at k = 1 (64.3%) and slightly lower at the chosen k = 60 (62.3%).",
    why: "A small k gives much more weight to the very top of each list, which helps when the first few results of one method are reliable.",
    means: "The chosen value (60, the common default [11]) is fine for files but not the best for functions. The effect is small compared with the uncertainty.",
    limits: "This was measured on the test issues, so it is reported only as a sensitivity check — choosing k from it would be unfair 'tuning on the test'.",
  }, 0.65));
  C.push(...figure("depth", "fig08_candidate_depth.png", "How often the correct function (or file) is among the top-k candidates of S5.", {
    measured: "Whether any correct function is within the first k candidates, and any correct file within the first k files, for k from 5 to 200.",
    shows: `Function coverage rises from ${pct(depth[5].gold_function_in_top, 0)} at k = 5 to ${pct(depth[50].gold_function_in_top, 0)} at k = 50 and ${pct(depth[200].gold_function_in_top, 0)} at k = 200; file coverage is above 95% from k = 50.`,
    why: "Many fixes are in functions whose text has little in common with the bug report (see Section 9.7).",
    means: "A reranker looking at 50 candidates can never get above about 81% at function level; giving it 100 candidates would raise this limit by about 6 points.",
    limits: "More candidates also make re-ordering harder and slower; that trade-off was not tested.",
  }, 0.65));
  C.push(H2("7.5 A second dataset"));
  C.push(P(`The 23-issue dev set comes from six other projects. It is small, so its ranges are wide (${F("devtest")}); it serves only as a consistency check. The order S1 < S5 ≈ S6 is the same on both datasets; S2 and S4 swap places on dev.`));
  C.push(...figure("devtest", "fig17_dev_vs_test.png", "File Acc@5 on the test set (300 issues) and the dev set (23 issues), with 95% confidence ranges.", {
    measured: "File Acc@5 of S1–S6 on two separate datasets.",
    shows: "Similar levels and a similar order, but the dev ranges are about 30 points wide.",
    why: "With only 23 issues, a single issue changes the result by 4.3 points.",
    means: "The dev results do not contradict the test results, but they are too small to confirm small differences.",
    limits: "The dev set is too small for meaningful paired tests.",
  }, 0.75));

  // ---------- 8 Probability & uncertainty
  C.push(H1("8. Probability and uncertainty"));
  C.push(...simple(["How sure can we be? This chapter shows two things: how precise each number is, and how likely it is that a difference between two systems is just luck. The key tool is the bootstrap: recompute the result 1,000 times on random re-samples of the issues and look at the spread."]));
  C.push(H2("8.1 The bootstrap"));
  C.push(P(`The bootstrap [16] works like this: pick 300 issues at random *with replacement* (some issues appear twice, some not at all), compute the result, and repeat 1,000 times. The spread of those 1,000 results shows how much the result could change with a different sample of issues. ${F("bootstrap")} shows this for four key comparisons.`));
  C.push(...figure("bootstrap", "fig05_bootstrap_distributions.png", "Bootstrap distributions of four differences between systems (1,000 re-samples). Grey band: middle 95%; dashed line: no difference.", {
    measured: "The difference between two systems, recomputed on 1,000 random re-samples of the 300 issues.",
    shows: "For S8 − S6 (File Acc@1), no re-sample is anywhere near zero. For S4 − S2 and S6 − S5 the 95% band is just above zero. For S6b − S6 the band includes zero.",
    why: "The width depends on how many issues one system gets right and the other wrong; differences resting on few issues are less certain.",
    means: "The AI's first-answer gain is clearly real; the extra-training and reranker gains are probably real but smaller; the summary signal's gain is not proven.",
    limits: "The bootstrap treats issues as independent, but issues from the same project are related, so the real uncertainty may be a bit larger.",
  }));
  C.push(H2("8.2 What a p-value means here"));
  C.push(P("The McNemar test asks: among the issues where exactly one of two systems is right, is the split more uneven than coin flips would give? For example, S6 was right and S5 wrong on 22 issues, and the other way round on 8. A split at least this uneven would happen by chance only 1.6% of the time (p = 0.016) if the systems were really equal. That is evidence of a real difference — but the *size* of the difference comes from the interval, not from the p-value."));
  C.push(H2("8.3 Comparing the sources of uncertainty"));
  C.push(...table("uncert", "Approximate size of each source of variation (percentage points).",
    ["Source", "Size", "Evidence"],
    [["Which 300 issues happen to be in the sample (95% range)", "about ±4 to ±6", `Bootstrap ranges, ${F("main")}`],
      ["AI run-to-run variation (File Acc@1)", "about ±2", "Repeated runs, Section 7.3"],
      ["Reranker training seed", "about ±0.5 to ±1", "5 seeds, Section 7.2"],
      ["Fusion setting k (k ≥ 30)", "about ±0.5 (files), ±1 (functions)", "Section 7.4"],
      ["A single project with fewer than 10 issues", "up to ±25", "Per-project results, Section 7.1"]], [45, 25, 30], { center: [1] }));

  // ---------- 9 Results
  C.push(H1("9. Results and comparisons"));
  C.push(...simple([`The best method without an AI model (S6) found a correct file in its top 5 for ${pct(S6["file_acc@5"].mean)} of issues, compared with ${pct(S1["file_acc@5"].mean)} for plain keyword search. Adding the AI model made the first suggestion right ${pct(S8["file_acc@1"].mean)} of the time instead of ${pct(S6["file_acc@1"].mean)}, but did not improve the top 10.`]));
  C.push(H2("9.1 Main results"));
  const mrow = (s, name) => [s.system, name, pct(s["file_acc@1"].mean), `${pct(s["file_acc@5"].mean)} [${pct(s["file_acc@5"].low, 0)}–${pct(s["file_acc@5"].high, 0)}]`,
    `${pct(s["func_acc@10"].mean)} [${pct(s["func_acc@10"].low, 0)}–${pct(s["func_acc@10"].high, 0)}]`, s.func_mrr.mean.toFixed(3), Math.round(s.tokens).toLocaleString("en")];
  C.push(P(`${T("main")} gives every system's results; ${F("main")} shows the same numbers with their confidence ranges.`));
  C.push(...table("main", "Results on the 300 test issues. Brackets: 95% confidence range.",
    ["System", "What it does", "File Acc@1", "File Acc@5", "Function Acc@10", "Function MRR", "Tokens / issue"],
    [mrow(S1, "Keyword"), mrow(S2, "Neural"), mrow(S3, "Combined S1+S2"), mrow(S4, "Neural, trained"), mrow(S5, "Combined S1+S4"),
      mrow(S6, "Learned reranker"), mrow(S6b, "+ summaries"), mrow(S7, "S5 + AI"), mrow(S8, "S6 + AI"), mrow(A1, "S5 + hints*")],
    [8, 16, 11, 18, 18, 11, 11], { center: [2, 3, 4, 5, 6], note: "*A1 uses maintainer hints that the other systems do not see; it is a side test, not a competitor. S7/S8 only re-order the top 10, so their Acc@10 equals that of their input (S5/S6)." }));
  C.push(...figure("main", "fig02_main_results_ci.png", "Main results with 95% confidence ranges (share of the 300 test issues).", {
    measured: "Three measurements per system on the same 300 issues; the bars are 95% bootstrap ranges.",
    shows: "File Acc@5 rises from 71.0% (keyword search) to 86.7% (S6). File Acc@1 jumps from about 60% to about 76% only when the AI is added. Function Acc@10 is highest for S6b (69.0%).",
    why: "Each search improvement puts more correct candidates near the top. The AI reads the real code of the top 10 and is good at picking the single best one, but it cannot add candidates outside the top 10.",
    means: "Cheap methods deliver most of the top-5 accuracy; the AI mainly improves the first answer.",
    limits: `The ranges of neighbouring systems overlap a lot, so differences must be judged with paired tests (${T("paired")}, ${F("forest")}), not by eye.`,
  }));
  C.push(H2("9.2 Paired comparisons"));
  C.push(P(`${T("paired")} compares pairs of systems on the same issues. Read each row like this: *how many points better is A than B, how sure are we (the range), and on how many issues did only A or only B get it right?*`));
  const crow = (a, b, m, rq) => { const r = cmp(a, b, m); return [rq, `${a} − ${b}`, m.replace("_", " "), ci(r), `${r.a_only} / ${r.b_only}`, pv(r.mcnemar_p),
    (r.low > 0 || r.high < 0) ? "Supported" : "Not proven"]; };
  C.push(...table("paired", "Paired comparisons. Difference in percentage points [95% range]; b / c = issues only A / only B got right.",
    ["RQ", "A − B", "Measurement", "Difference [95% range]", "b / c", "McNemar", "Verdict"],
    [crow("S2", "S1", "file_acc@5", "RQ1"), crow("S3", "S2", "file_acc@5", "RQ1"), crow("S3", "S2", "func_acc@10", "RQ1"),
      crow("S4", "S2", "file_acc@5", "RQ2*"), crow("S5", "S3", "file_acc@5", "RQ2"), crow("S6", "S5", "func_acc@10", "RQ3"),
      crow("S6", "S7", "func_acc@10", "RQ3"), crow("S7", "S6", "file_acc@1", "RQ3"), crow("S8", "S6", "file_acc@1", "RQ3*"), crow("S6b", "S6", "func_acc@10", "RQ4")],
    [7, 11, 16, 27, 10, 13, 16], { center: [3, 4, 5], note: "*Comparison added after the design was fixed. S6 − S5 and S6 − S7 are identical on Function Acc@10 because S7 only re-orders S5's top 10." }));
  C.push(...figure("forest", "fig04_paired_differences.png", "Paired differences with 95% ranges. Filled dots: the range does not include zero.", {
    measured: "For each planned comparison, the average per-issue difference between two systems and its bootstrap range.",
    shows: "Seven differences do not include zero; combined vs neural search (S3 − S2) and the summary signal (S6b − S6) include zero.",
    why: "Extra training and reranking change the result of 20–40 issues, mostly in one direction; adding keyword search to strong neural search changes results in both directions about equally.",
    means: "The evidence supports the effects of extra training, the learned reranker and the AI's first answer; it does not prove that combining helps over strong neural search, or that summaries help.",
    limits: "Ten comparisons are made; results whose range is close to zero (e.g. S4 − S2) should be read carefully.",
  }));
  C.push(H2("9.3 Accuracy versus cost"));
  C.push(P(`Search steps take milliseconds on this computer (median: keyword scoring ${lat.bm25_scoring.median.toFixed(1)} ms, neural query ${lat.query_encoding_gpu.median.toFixed(0)} ms, vector search ${lat.faiss_search.median.toFixed(0)} ms), while one AI call takes about ${N.llm_calls.seconds_median.toFixed(1)} seconds and uses about ${Math.round(N.llm_calls.tokens_in_mean).toLocaleString("en")} input tokens (${F("tokens")}, ${F("latency")}).`));
  C.push(...figure("tokens", "fig03_accuracy_vs_tokens.png", "File accuracy against AI tokens used per issue, for five key systems.", {
    measured: "Average tokens per issue (from the AI service's usage report) and File Acc@1 / Acc@5.",
    shows: "S6 reaches almost the same File Acc@5 as S8 using zero tokens; S8 adds about 16 points of File Acc@1 for about 6,000 tokens per issue.",
    why: "The AI's strength is choosing among candidates that were already found, which matters most for the first position.",
    means: "If a developer is happy to look at a short list, the zero-cost S6 is enough; if only one suggestion is shown, the AI step is worth it.",
    limits: "Token counts depend on how the AI question is written (10 candidates, 60 lines each); tokens were free here but cost money on paid plans.",
  }, 0.65));
  C.push(...figure("latency", "fig13_latency.png", "Time per issue for each search step (50 issues × 3 repeats) and per Gemini call (943 calls).", {
    measured: "Clock time of each step, repeated three times per issue; AI call times recorded by the program.",
    shows: "Keyword scoring takes about 1 ms, neural steps tens of milliseconds, and an AI call about 5 seconds — roughly 100 times more than everything else together.",
    why: "An AI call travels over the internet to a shared free service; vector search time grows with the size of the project.",
    means: "The AI step decides how fast the system feels; without it, the system is fast enough for interactive use.",
    limits: "One computer and one internet connection; free-tier speed can change.",
  }));
  C.push(H2("9.4 Results per project"));
  C.push(...figure("repos", "fig06_per_repository.png", "File Acc@5 within each project for keyword search (S1), the learned reranker (S6) and the AI version (S8).", {
    measured: "File Acc@5 counted separately for each project's issues (number of issues in brackets).",
    shows: "S6/S8 beat S1 on the 8 largest projects; on flask (3 issues) and requests (6 issues) keyword search is better.",
    why: "In those two small projects the bug reports mention file or function names directly, which favours exact keyword matching.",
    means: "The overall improvement is consistent where there is enough data; results for projects with fewer than 10 issues should not be generalised.",
    limits: "64% of issues come from django and sympy, so overall averages mostly reflect those two projects.",
  }));
  C.push(H2("9.5 What the learned reranker relies on"));
  C.push(...figure("importance", "fig15_feature_importance.png", "Which signals the learned reranker uses most (share of importance, average ± spread over 12 runs).", {
    measured: "How much each of the 21 signals helped the reranker's decision trees, averaged over the 12 leave-one-repo-out runs.",
    shows: "The combined search rank and score count for about a third; then the size of the code, the trained neural rank and the project-centrality score (PageRank). Whether the issue mentions a name directly counts for little.",
    why: "The search scores already capture most word matches; code size and centrality add new information.",
    means: "The reranker mainly re-weights the search evidence, plus a few 'structure' hints: larger and more central code is changed more often.",
    limits: "Importance shows what the model uses, not what causes bugs; related signals share the credit.",
  }, 0.75));
  C.push(H2("9.6 Extra training of the neural search"));
  C.push(P(`Extra training ran for ${N.finetune.steps} steps on ${N.finetune.train_pairs.toLocaleString("en")} examples. The average error (loss) of the first five steps was ${N.finetune.loss_first5.toFixed(2)} and of the last five ${N.finetune.loss_last5.toFixed(2)}. On 429 check examples from two projects not used in training, Acc@10 rose from ${pct(fvl["accuracy@10"].before)} to ${pct(fvl["accuracy@10"].after)} (${F("finetune")}).`));
  C.push(...figure("finetune", "fig12_finetuning.png", "Extra training: training error per step (left) and check results before and after (right).", {
    measured: "The training error (loss) at each step of 64 examples; how often the right code was found among check candidates before and after training.",
    shows: "The error falls quickly in the first ~10 steps and then levels off around 1.7; check Acc@10 improves by 6 points and Acc@1 by less than 1 point.",
    why: "One pass over the data (41 steps) is short; the model mainly learns the general 'bug report → code' style.",
    means: "Even short extra training on other projects helps on new projects (also seen on the test set: S4 vs S2).",
    limits: "One run, one pass, one seed; longer training was not tried because of the 6 GB graphics card.",
  }));
  C.push(H2("9.7 Error analysis"));
  C.push(P(`Twenty cases where S6 failed (correct file not in the top 5) were picked at random and read next to their real fixes (${F("errors")}). In fifteen, the bug report describes a symptom in one place while the fix is somewhere else, often in a lower-level file the report never mentions.`));
  C.push(...figure("errors", "fig16_error_categories.png", "Reasons for 20 randomly selected S6 failures.", {
    measured: "One reason per failure, decided by reading the bug report and the real fix.",
    shows: "Most failures are fixes in a shared lower-level file (8) or in a different part of the project (7); unclear reports and name confusion are rare.",
    why: "All tested systems look for code that *sounds like* the bug report, so they find where the symptom is described, not where its cause is.",
    means: "Following which files import or call which (from the top suggestions) is the most promising next improvement.",
    limits: "20 cases and one rater (the author's AI assistant; to be confirmed by the author); the categories involve judgement.",
  }, 0.75));
  C.push(H2("9.8 The onboarding tool"));
  C.push(...table("onboarding", "Evaluation of the onboarding tool (three demonstration projects).",
    ["Measure", "Result", "What it means"],
    [["Diagram correctness", "90 diagrams, 2,428 boxes and arrows, 100% checked against the code", "No diagram element was invented"],
      ["Citation check", "107 of 108 AI-written sentences kept by the checker", "Sentences point to real code lines the AI was shown"],
      ["Summary rating (29 summaries)", "25 correct, 4 partly correct, 0 wrong", "One rater; 'partly' = correct but too brief"],
      ["Ask-the-codebase search", "Right file in the top 5 for 14 of 15 questions", "Small hand-written question set"]],
    [24, 42, 34], { note: "These measure whether the generated material is correct and grounded, not whether it helps people learn faster." }));

  // ---------- 10 Visualisation & dashboards
  C.push(H1("10. Visualisation and dashboards"));
  C.push(...simple(["While the experiments ran, every step was timed and logged, and I watched the logs as they happened. After the experiments, an Excel dashboard shows the key results; its charts update automatically if the data change."]));
  C.push(P(`${F("timeline")} rebuilds the progress of the long pipeline steps from their logged start and end times. ${T("workbook")} lists the sheets of the companion Excel workbook.`));
  C.push(...figure("timeline", "fig14_stage_durations.png", "Duration of the 14 longest pipeline steps, in the order they ran; orange: a step that failed and was rerun.", {
    measured: "Minutes between the logged start and end of each step (from the pipeline log files).",
    shows: "Converting all test code with the trained model (107 min) and extra training (37 min) take longest; the AI reranking runs took 11–25 min; one reranker run failed and was repeated.",
    why: "Converting 175,679 code pieces with a neural network is the heaviest computation; the AI steps are limited by the free service's request rate.",
    means: "This is a one-time cost: afterwards, all results can be rebuilt from saved data in about 9 minutes.",
    limits: "Steps shorter than about 2 minutes, and steps run before logging was added, are not shown.",
  }));
  C.push(...table("workbook", "Sheets of the Excel workbook (BugLens_Research_Analysis.xlsx).",
    ["Sheet", "Contents", "How it calculates"],
    [["Dashboard", "Headline numbers and five charts", "Links to the sheets below"], ["Summary", "Average, spread and 95% range per system", "AVERAGEIFS, SUMPRODUCT"],
      ["Comparisons", "Paired differences, ranges, McNemar p-values", "SUMPRODUCT, BINOMDIST"], ["Per_Repo", "Accuracy per project", "AVERAGEIFS, COUNTIFS"],
      ["Iterations", "Seeds, per-project runs, repeated AI runs", "AVERAGE, STDEV, agreement checks"], ["Sensitivity", "Fusion setting, number of candidates", "MAX − MIN"],
      ["FineTune", "Training error per step, check results", "Moving average"], ["Timing", "Speed, AI cost, step durations", "MEDIAN, PERCENTILE, SUM"],
      ["Bootstrap", "1,000 re-samples and histogram", "PERCENTILE, COUNTIFS"], ["Errors", "Problems, misses, failure reasons", "SUMIFS"],
      ["Reproducibility", "Versions, code version, commands", "—"]], [18, 47, 35],
    { note: "All 767 formulas were recalculated in Microsoft Excel with zero errors. Excel's simple confidence ranges agree with the report's bootstrap ranges to within about half a point." }));

  // ---------- 11 Reproducibility
  C.push(H1("11. Reproducibility and evidence"));
  C.push(...simple(["Anyone can repeat this study: the code, settings and saved results are public, and one command rebuilds every number. When I rebuilt everything from the saved data, I got exactly the same results."]));
  C.push(...table("evidence", "Evidence kept so others can check the work.",
    ["Evidence", "Where to find it"],
    [["Code version", "Git commit recorded in every run and in manifest.json"], ["Settings", "configs/default.yaml and configs/experiments.yaml"],
      ["Package versions", "Exact versions in pyproject.toml and uv.lock"], ["Dataset", "princeton-nlp/SWE-bench_Lite (name recorded when loaded)"],
      ["Every system's answers", "runs/<system>_<split>.jsonl"], ["Every AI answer", "Saved, so re-running uses 0 AI calls"],
      ["Logs", "data/pipeline.log, data/llm_pipeline.log"], ["Analysis", "reports/research/data/*.csv and the workbook"]], [28, 72]));
  C.push(P("**Repeat check.** All results were rebuilt from the saved data with one command (make reproduce) in 9.1 minutes with 0 AI calls. The rankings and measurements of all nine systems were exactly the same as before; only the timing numbers differed."));
  C.push(P("**What would not repeat exactly.** Running the AI steps again *without* the saved answers would give slightly different S7/S8 results, as Section 7.3 shows. The free AI model may also be withdrawn, as happened once during this project."));

  // ---------- 12 Discussion
  C.push(H1("12. Discussion, findings and limitations"));
  C.push(...simple(["Extra training and the learned reranker clearly helped. The AI model helps mostly with the very first answer. Combining keyword and neural search, and adding onboarding summaries, did not give a clear gain. These findings hold for this benchmark; other data could give different results."]));
  C.push(H2("12.1 Were the hypotheses supported?"));
  C.push(...table("outcomes", "Outcome of each hypothesis under the tested conditions.",
    ["Hypothesis", "Outcome", "Evidence"],
    [["H1 (combining searches)", "Partly supported", `Better than keyword search; neural search alone is already better than keyword (${ci(cmp("S2", "S1", "file_acc@5"))}); no clear gain over neural alone (${ci(cmp("S3", "S2", "file_acc@5"))} files, ${ci(cmp("S3", "S2", "func_acc@10"))} functions)`],
      ["H2 (extra training)", "Supported", `S4 − S2 ${ci(cmp("S4", "S2", "file_acc@5"))}; S5 − S3 ${ci(cmp("S5", "S3", "file_acc@5"))} (File Acc@5)`],
      ["H3 (rerankers)", "Supported, depends on rank", `Learned: S6 − S5 ${ci(cmp("S6", "S5", "func_acc@10"))} Function Acc@10. AI: S8 − S6 ${ci(cmp("S8", "S6", "file_acc@1"))} File Acc@1, no gain at Acc@10`],
      ["H4 (summaries)", "Not supported", `S6b − S6 ${ci(cmp("S6b", "S6", "func_acc@10"))}; positive direction, but the range includes zero`]],
    [18, 20, 62]));
  C.push(H2("12.2 What the results mean"));
  for (const s of [
    "**Cheap methods do most of the work.** Keyword search → trained neural search → combining → learned reranker raised File Acc@5 from 71.0% to 86.7% without any AI calls.",
    "**The AI changes the first answer, not the shortlist.** Its value is in putting the right file first (+16 points), at about 5–6 thousand tokens and about 5 seconds per issue.",
    "**Training on other projects transfers.** Extra training on 16 unrelated projects improved results on 12 new projects.",
    "**The remaining errors are about structure.** Most failures are fixes far from where the symptom is described — no text-matching method in this study solves that."]) C.push(B(s));
  C.push(H2("12.3 Limitations"));
  for (const s of ["One benchmark (SWE-bench Lite): Python only, mostly single-file fixes, and two projects provide 64% of issues.",
    "Each system was run once; variation was estimated with targeted repeats.",
    "One AI model (gemini-3.5-flash-lite, free tier), which may have seen these public projects in training.",
    "Generated patches (30, of which 27 were valid code changes) were not run against tests, so no repair rate is claimed.",
    "Summary ratings and failure reasons were produced by one rater (the author's AI assistant) and should be confirmed by the author.",
    "No study with real users: the onboarding results show correctness, not usefulness to people."]) C.push(B(s));
  C.push(H2("12.4 Practical impact"));
  C.push(P("Under the tested conditions, a team could run the zero-cost system (S6) on a normal PC to get a short list of likely files in under a second, and add the AI step when one best suggestion is wanted. Benefits in everyday development have not been measured."));

  // ---------- 13 Conclusion
  C.push(H1("13. Conclusion and future work"));
  C.push(...simple(["Simple, repeatable methods found the right file in the top 5 for about 87% of real bug reports; an AI model made the first suggestion right about 76% of the time. The next step is to follow code connections to find fixes that are far from the described symptom."]));
  C.push(P(`This study compared nine methods on the same 300 real bug reports, using paired statistics, repeated runs and sensitivity checks. Extra training of the neural search and a learned reranker gave measurable improvements (File Acc@5 ${pct(S6["file_acc@5"].mean)}, Function Acc@10 ${pct(S6["func_acc@10"].mean)}) without any AI calls. An AI reranker made the first suggestion right much more often (File Acc@1 ${pct(S8["file_acc@1"].mean)}) but did not improve the top-10 list, and its answers changed between identical runs. Onboarding summaries did not clearly improve the ranking.`));
  C.push(H2("Future work"));
  for (const s of ["Follow import and call connections from the top suggestions, to catch 'symptom ≠ fix location' failures (15 of 20 analysed).",
    "Repeat every system over several seeds and AI runs to report run-level ranges.",
    "Test on the full SWE-bench and on fixes that touch many files.",
    "Run the generated patches with the official test harness to measure how many bugs are actually fixed.",
    "Run a small study with real developers to test whether the onboarding material helps."]) C.push(B(s));

  // ---------- References
  C.push(H1("References"));
  const refs = [
    "C. E. Jimenez, J. Yang, A. Wettig, S. Yao, K. Pei, O. Press and K. Narasimhan, \"SWE-bench: Can language models resolve real-world GitHub issues?\" in Proc. ICLR, 2024.",
    "C. S. Xia, Y. Deng, S. Dunn and L. Zhang, \"Agentless: Demystifying LLM-based software engineering agents,\" arXiv:2407.01489, 2024 (FSE 2025).",
    "J. Zhou, H. Zhang and D. Lo, \"Where should the bugs be fixed? More accurate information retrieval-based bug localization based on bug reports,\" in Proc. ICSE, 2012, pp. 14–24.",
    "X. Ye, R. Bunescu and C. Liu, \"Learning to rank relevant files for bug reports using domain knowledge,\" in Proc. FSE, 2014, pp. 689–699.",
    "T. Suresh et al., \"CoRNStack: High-quality contrastive data for better code retrieval and reranking,\" arXiv:2412.01007, 2024.",
    "R. G. Reddy, T. Suresh, J. Doo, Y. Liu, X. P. Nguyen, Y. Zhou, S. Yavuz, C. Xiong, H. Ji and S. Joty, \"SweRank: Software issue localization with code ranking,\" arXiv:2505.07849, 2025.",
    "Z. Chen et al., \"LocAgent: Graph-guided LLM agents for code localization,\" arXiv:2503.09089, 2025.",
    "V. Tawosi, S. Alamir, X. Liu and M. Veloso, \"Meta-RAG on large codebases using code summarization,\" arXiv:2508.02611, 2025.",
    "M. A. Al Mamun and G. Uddin, \"BLAgent: Agentic RAG for file-level bug localization,\" arXiv:2605.17965, 2026.",
    "S. Robertson and H. Zaragoza, \"The probabilistic relevance framework: BM25 and beyond,\" Found. Trends Inf. Retr., vol. 3, no. 4, pp. 333–389, 2009.",
    "G. V. Cormack, C. L. A. Clarke and S. Büttcher, \"Reciprocal rank fusion outperforms Condorcet and individual rank learning methods,\" in Proc. SIGIR, 2009, pp. 758–759.",
    "C. J. C. Burges, \"From RankNet to LambdaRank to LambdaMART: An overview,\" Microsoft Research, Tech. Rep. MSR-TR-2010-82, 2010.",
    "G. Ke et al., \"LightGBM: A highly efficient gradient boosting decision tree,\" in Proc. NeurIPS, 2017.",
    "N. Reimers and I. Gurevych, \"Sentence-BERT: Sentence embeddings using Siamese BERT-networks,\" in Proc. EMNLP, 2019.",
    "L. Gao, Y. Zhang, J. Han and J. Callan, \"Scaling deep contrastive learning batch size under memory limited setup,\" in Proc. RepL4NLP Workshop, 2021.",
    "B. Efron and R. J. Tibshirani, An Introduction to the Bootstrap. New York: Chapman & Hall, 1993.",
    "Q. McNemar, \"Note on the sampling error of the difference between correlated proportions or percentages,\" Psychometrika, vol. 12, no. 2, pp. 153–157, 1947.",
  ];
  refs.forEach((r, i) => C.push(new Paragraph({ spacing: { after: 80 }, indent: { left: 540, hanging: 540 },
    children: [new TextRun({ text: `[${i + 1}]\t`, size: 19, font: FONT }), new TextRun({ text: r, size: 19, font: FONT })],
    tabStops: [{ type: "left", position: 540 }] })));
  return C;
}

// two passes: pass 1 records numbers, pass 2 uses them in the text
buildContent();
PREV = { ...REG };
const content = buildContent();
for (const k of Object.keys(REG)) if (REG[k] !== PREV[k]) throw new Error(`numbering changed between passes: ${k}`);

// ================================================================== document
const doc = new Document({
  creator: AUTHOR, title: "BugLens research report", features: { updateFields: true },
  styles: {
    default: { document: { run: { font: FONT, size: 21 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 30, bold: true, color: "1F3864" }, paragraph: { spacing: { before: 120, after: 200 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 24, bold: true, color: "1F3864" }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
      { id: "Caption", name: "caption", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 18, color: "000000" }, paragraph: { keepNext: true } },
      { id: "TOC1", name: "toc 1", basedOn: "Normal", next: "Normal",
        run: { font: FONT, size: 18, bold: true }, paragraph: { spacing: { before: 0, after: 0 } } },
      { id: "TOC2", name: "toc 2", basedOn: "Normal", next: "Normal",
        run: { font: FONT, size: 17 }, paragraph: { spacing: { before: 0, after: 0 }, indent: { left: 300 } } },
      { id: "TableofFigures", name: "table of figures", basedOn: "Normal", next: "Normal",
        run: { font: FONT, size: 18 }, paragraph: { spacing: { before: 30, after: 30 }, indent: { left: 900, hanging: 900 } } },
    ],
  },
  numbering: { config: [
    { reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 400, hanging: 260 } } } }] },
    { reference: "numbers", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 400, hanging: 300 } } } }] }] },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1418, bottom: 1418, left: 1418, right: 1418, header: 708, footer: 708 } },
      titlePage: true },
    headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT,
      children: [new TextRun({ text: "BugLens — research report", size: 16, color: "7F7F7F", font: FONT })] })] }),
      first: new Header({ children: [new Paragraph({ children: [] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER,
      children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, font: FONT })] })] }),
      first: new Footer({ children: [new Paragraph({ children: [] })] }) },
    children: content,
  }],
});
Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(OUT, buf); console.log("saved", OUT, `${tableNo} tables, ${figNo} figures`); });
