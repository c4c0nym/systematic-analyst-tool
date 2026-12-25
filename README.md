<p align="center">
  <img src="docs/banner.png" alt="Systematic Analyst Tool (SAT): structured analytic techniques as one graph you can drag and click" width="100%">
</p>

<h1 align="center">Systematic Analyst Tool (SAT)</h1>

<p align="center">
  Structured analytic techniques for cyber threat intelligence, in an offline web page.
</p>

<p align="center">
  <a href="https://c4c0nym.github.io/systematic-analyst-tool/"><strong>▶ Live demo</strong></a>
</p>

<p align="center">
  <img alt="No dependencies" src="https://img.shields.io/badge/dependencies-none-099197?style=flat-square">
  <img alt="Runs offline" src="https://img.shields.io/badge/runs-offline-00978d?style=flat-square">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-c5a56e?style=flat-square">
  <img alt="Techniques" src="https://img.shields.io/badge/techniques-24-b5b1d8?style=flat-square">
</p>

Attribution and threat assessments go wrong in predictable ways. Analysts anchor on the first
explanation, read evidence that fits several hypotheses as proof of their own, and miss the
planted artefact or the actor-run "leak" that was meant to mislead them. Structured analytic
techniques make that reasoning explicit and open to challenge.

**SAT** puts the techniques from the US Government's *Tradecraft Primer* and Beebe &
Pherson's *Cases in Intelligence Analysis* into one workspace. Each technique feeds the next:
unsupported assumptions, critical drivers and evidence the conclusion depends on all end up as
key uncertainties with a collection requirement.

### Graph

The first thing after Overview is a map of the whole analysis, laid out in one column per phase:
Exploration, Diagnostic, Reframing, Foresight and Decision Support, then the Output. Each card is a
technique, with arrows showing which one feeds the next. Circles are what you entered in it:
hypotheses (H), evidence (E), assumptions (A), drivers (D), scenarios (S), indicators (I) and
judgments (J). Evidence is joined to the hypotheses it supports (solid) or contradicts (dashed),
scenarios to their two drivers, and indicators to the scenario or hypothesis they point to. Those
links between circles show when you hover or select a node, or switch on *Links between items*.

- **Drag** any node to move it; it stays where you drop it. **Reset layout** puts everything back in its column.
- **Click** a node to see the details, what it is linked to and why, then jump to it with one button.
  **Double-click** opens it in its technique.
- **Focus** shows only the neighbourhood of the selected node, 1 to 3 steps deep. Search with `/`,
  switch layers on and off, scroll to zoom, drag the background to pan. Keyboard: Tab and Enter.
- Rings mark what needs attention: the leading hypothesis, critical evidence, an unsupported
  assumption, a critical driver or a wildcard scenario.

<p align="center">
  <img src="docs/graph.png" alt="Graph view: techniques, hypotheses, evidence, drivers, scenarios and indicators as one draggable map" width="100%">
</p>

<p align="center">
  <img src="docs/ach.png" alt="ACH matrix with weighted inconsistency scores, diagnosticity and sensitivity flags" width="100%">
</p>

## Techniques

| | Technique | What the tool does |
|---|---|---|
| **Exploration** | Circleboarding | The Five Ws and an H (who, what, how, when, where, why) around **So what?** as a circle you click through. Each answer goes to the evidence with one click, each open question to Starbursting |
| | Getting Started Checklist | What prompted the analysis, who the customer is, why it matters, what is known and when it is due |
| | Starbursting | Who / what / how / when / where / why questions around a star, each sorted by whether evidence answers it. Unanswered ones become gaps |
| | Chronology and Timeline | Ordered events with source and confidence, **automatic detection of unusually long quiet periods**, and one click to turn an event into ACH evidence |
| **Diagnostic** | Key Assumptions Check | Rate each assumption as solid, caveated or unsupported, record the impact if it's wrong, and flag wording ("always", "must", "based on") that hides an unchallenged assumption |
| | Quality of Information Check | Admiralty grading (A-F / 1-6), credibility and relevance weights, corroboration, and checks for diagnostic-but-weak evidence and single-source dependence |
| | Multiple Hypotheses Generator | Who / what / how / why alternatives of the lead hypothesis, every permutation scored for credibility and sent to ACH with one click |
| | **Analysis of Competing Hypotheses** | Hypotheses × evidence matrix (CC / C / N / NA / I / II), weighted inconsistency scores, diagnosticity per item, **sensitivity analysis** (which single item would flip the conclusion?) and "expected but not seen" evidence, in three tabs: hypotheses, evidence, matrix |
| | Deception Detection | MOM, POP, MOSES and EVE checklists, phrased for attribution work (personas, false flags, planted artefacts) |
| **Foresight** | **Key drivers and key uncertainties** | Outside-in (STEEP + actors + own posture) drivers rated on impact and uncertainty, plotted and classified as critical uncertainty, key driver, watch item or background |
| | Cross-Impact Matrix | How each driver strengthens or weakens the others; the row and column sums mark drivers as levers, relays, reactive (good indicators) or buffers |
| | **Multiple Scenarios Generation** | Every pair of selected drivers becomes a 2 × 2 futures matrix (4 drivers give 6 matrices and 24 scenarios). Rate plausibility × impact, select the most attention-deserving and mark wild cards |
| | Quadrant Hypothesis Generation | Send any quadrant's end state to the ACH matrix as a hypothesis |
| | Indicators + Indicators Validator | Indicators per scenario or hypothesis, scored for diagnostic power, checked against the five criteria (observable, valid, reliable, stable, unique) and tracked as not observed, emerging or observed, with the date. **Movement** shows how they push each scenario, now and over time |
| **Reframing** | Devil's Advocacy, What If?, High-Impact/Low-Probability | Guided forms that pull in the analytic line, the leading ACH hypothesis and the riskiest assumptions |
| | Premortem + Structured Self-Critique | Imagine the judgment proved wrong, then check eight elements (alternatives, assumptions, critical evidence, anomalies, deception, absence of evidence, pitfalls, confidence). Every concern becomes a key uncertainty |
| | Red Hat Analysis | A first-person view of the adversary's situation and decisions, to avoid mirror-imaging |
| **Decision support** | Force Field Analysis | Forces for and against, rated 1-5, with warnings for unbalanced lists and single decisive factors |
| | SWOT | Strengths, weaknesses, opportunities and threats, plus a strategy for each |
| | Pros-Cons-Faults-and-Fixes | Fault every pro, fix every con; unfixed cons are flagged as the real risks |
| | Decision Matrix | Weighted criteria × options, with checks that weights add up to 100 and each criterion distributes 10 points |
| **Output** | Key uncertainties | Collected automatically from every technique, each with a collection requirement |
| | **Key judgments (ICD 203)** | Judgments in estimative language: one of the seven ODNI likelihood terms (almost no chance … almost certain) plus a confidence level, with checks for hedge words and unsupported high confidence |
| | Report | A Markdown write-up with the bottom line and key judgments up front, an analytic-confidence estimate with its reasons, and every technique, ready for a ticket, wiki or TIP |

<p align="center">
  <img src="docs/timeline.png" alt="Chronology with automatic gap detection" width="49%">
  <img src="docs/judgments.png" alt="Key judgments in ICD 203 estimative language" width="49%">
</p>

Use **EN / NL** beside the light and dark theme button to switch the interface and generated report
between English and Dutch. Your browser remembers the setting. Project text stays in the language
you entered, and both languages work offline.

## Work in steps

**Competing Hypotheses** has three tabs: **1 Generate hypotheses**, **2 List evidence** and
**3 Matrix**, with the conclusions below the matrix. **Multiple scenarios** works the same way:
**1 Choose drivers**, **2 Write scenarios** (one tab per driver pair) and **3 Compare and select**.
The open tab is part of the address, so the Back button and bookmarks work.

- **Add several at once.** Paste a list of hypotheses or evidence: every line becomes an item.
- **Remove evidence** with ✕ beside the item, in **List evidence**, in the matrix or under
  **Quality of Information**. Its ratings go with it. **Undo** at the bottom of the screen puts
  everything back. Hypotheses, indicators, added cases and circleboard points work the same way.

**Circleboarding** opens as a circle with *So what?* in the middle. Click a question, type an answer and
press Enter. A line that ends in a question mark counts as open. **All answers** shows the seven
questions side by side.

<p align="center">
  <img src="docs/circleboard.png" alt="Circleboarding: the six questions around So what, with the answers to the selected question beside it" width="100%">
</p>

## See the indicators move the scenarios

Under **Indicators**, the **Movement** tab gives every selected scenario a track. Each indicator you mark
as emerging or observed is a block on it: it pushes towards the scenarios where you expect it and away
from the others. The round marker is the sum. Change a status and the markers slide to their new place.

- Every change of status gets a date, which you can set back to when it really happened. **Play** and
  the chart below replay how the scenarios moved.
- The page points out indicators that move nothing because they are not rated in the other scenarios,
  which one to watch for next, and a leading scenario that you had rated as less plausible.
- It also works for the ACH hypotheses, and the figure is part of the report.

<p align="center">
  <img src="docs/movement.png" alt="Each indicator pushes the scenarios along a track; a chart shows the movement over time" width="100%">
</p>

## Compare selected scenarios

In **Multiple scenarios**, choose **+ Best case**, **+ Worst case** or **+ Wildcard** to start a
scenario without setting up drivers. You can also assign a case type to a matrix quadrant.
Choosing a type selects that scenario. With **Automatic**, a plausibility of 1–2 and an impact
of 4–5 flag a wildcard.

Each driver pair gets a **2 × 2 overview** with its original axes and endpoints. Click a title
to edit the card. Add a **Short description** of up to 120 characters and use **Card color**
to customize the accent. **Reset color** restores the default for that case type.

Use **Matrix quadrant** to put an added case alongside a driver-based scenario or choose
a corner of the standalone matrix. Ratings still determine the ranking below the editor.
Clear **Selected** to remove a scenario from the comparison and report while keeping it in your project.

The same chart appears in **Report** and when printing or saving a PDF. The Markdown export
includes a 2 × 2 table per matrix, rating bars and scores.

For slides, choose a background next to **Download** in **Multiple scenarios** or **Report**,
then click **PNG** or **SVG**. The default is **White background**. Choose **Transparent · dark slides**
for light text and bright axes, or **Transparent · light slides** for dark text. Both transparent
options let the slide show through the empty areas and tinted cards. This setting applies to
all matrix downloads during the session and leaves the project and PDF unchanged.

Each download contains just that matrix, including the selected cards, colors and short
descriptions. The standard PNG is 3200 × 1800 pixels. Dense matrices grow
taller to fit stacked cards. Choose SVG for scalable text and shapes. Both exports work offline.

<p align="center">
  <img src="docs/scenarios.png" alt="Selected scenarios in a 2 × 2 matrix with driver endpoints, case labels and short descriptions" width="100%">
</p>

## Quick start

Try it at **[c4c0nym.github.io/systematic-analyst-tool](https://c4c0nym.github.io/systematic-analyst-tool/)**, or run it
locally. There is nothing to install or build.

```bash
git clone https://github.com/c4c0nym/systematic-analyst-tool.git
```

Open `index.html` in a browser and click **Load the worked example**. Your project is kept in the
browser's local storage. **Save project** writes it to a `.sat.json` file you can share with a
colleague or keep alongside the case.

### The worked example

The example is a fictional OT incident: someone raised the chemical dosing setpoint on a water
utility's internet-exposed HMI, and a hacktivist channel claimed it two hours later. The prevailing
view is "the hacktivists did it". Working the case through the techniques shows why that view
deserves a lower confidence:

- **ACH** ranks six hypotheses (state pre-positioning, the claimed hacktivists, ransomware, an
  insider, a malfunction, and a false flag). The false flag and the hacktivists come out 0.5
  apart, which is not a real difference.
- **Sensitivity analysis** shows the ranking depends on one low-credibility item: a time-zone
  artefact in a screenshot posted by the very channel under suspicion.
- **Key Assumptions Check** finds that nobody checked whether the former contractor's dormant
  account, which was used for the session, had leaked.
- **Deception Detection** rates the concern as high, because the only attribution evidence comes
  from a channel the actor controls.
- The **report** concludes with *Low* analytic confidence and turns these points into
  collection requirements.

All organisations, groups and events in the example are invented.

## Scoring

The scores structure the judgment. They don't replace it, and every number can be traced
back to the inputs.

**ACH.** Each item of evidence has a weight of credibility × relevance (High 1.5, Medium 1,
Low 0.5, so Medium × Medium = 1, as in the Primer's example). An *I* rating adds 1 × weight to a
hypothesis's inconsistency score and *II* adds 2 × weight. Consistent ratings add nothing, because
ACH works by disproving: evidence consistent with every hypothesis proves nothing. The
hypothesis with the lowest weighted inconsistency is tentatively the most likely, and ties keep the
same rank. An item's *diagnosticity* is the spread between its most and least consistent rating.
The *sensitivity analysis* removes each item in turn and reports those whose removal changes the
leading hypothesis.

**Indicators Validator.** The scoring follows Beebe & Pherson. If an indicator is highly likely
in its home scenario, every other scenario adds HL 0, L 1, C 2, U 4 or HU 6 points. If it is
only likely at home, the points are HL 0, L 0, C 1, U 3 and HU 5. The best indicators score high
because they are likely at home and unlikely everywhere else.

**Movement.** An indicator's expected likelihood counts as HL 1, L 0.75, C 0.5, U 0.25 and HU 0. Its
push on a scenario is that value minus the average over the scenarios it is rated for, in full when
observed and for half when emerging. The pushes of one indicator add up to zero, so an indicator that
is expected everywhere moves nothing. The sum gives a direction, not a probability.

**Drivers.** A driver with impact ≥ 4 and uncertainty ≥ 4 (on a 1-5 scale) is a critical
uncertainty and a candidate scenario axis. High impact with low uncertainty makes it a key driver
to build into every scenario.

**Incomplete matrices.** A hypothesis without ratings is not ranked, there is no conclusion until
two hypotheses are rated, and empty cells limit confidence to Moderate.

**Analytic confidence.** This is a transparent heuristic based on the ACH margin, sensitivity
results, the credibility of the diagnostic evidence, unsupported high-impact assumptions and
the level of deception concern. The report lists every factor so the reader can see why.

The test suite checks the implementation against the books' own worked examples: the Primer's
Aum Shinrikyo ACH matrix and Beebe & Pherson's Indicators Validator table for the FARC case.

**Decision Matrix.** Following Beebe & Pherson, criterion weights add up to 100 and each criterion
divides 10 points across the options. An option's score is the sum of weight × points.

**Key judgments.** Likelihood uses the seven ICD 203 bands (1-5%, 5-20%, 20-45%, 45-55%, 55-80%,
80-95%, 95-99%). Confidence is stated separately, because it describes the quality of the evidence
and reasoning, not the probability.

<p align="center">
  <img src="docs/indicators.png" alt="Indicators Validator with diagnostic scores and criteria" width="100%">
</p>

## Design

```
index.html        the page: no framework, no build step, no network requests
js/sat.js         every technique as pure functions (ACH, validator, scenarios, report …)
js/i18n.js        offline English and Dutch interface and report translations
js/theme.js       applies the saved light/dark choice before the page paints
js/app.js         the interface: plain DOM, user text is only ever inserted as text
js/graph.js       the Graph view: force layout, drag, click, focus; built with DOM calls only
js/matrix-export.js   standalone SVG and high-resolution PNG scenario matrices
js/example.js     the worked example
test/             node:test unit tests for sat.js
```

- **Storage is per origin.** The project is saved in this browser's local storage, together with
  one previous project for **Restore previous**. Clear the site data to remove both. All project
  pages of one `github.io` account share that storage, so use the live demo for TLP:CLEAR material
  only. For real cases run a local copy on its own port
  (`python3 -m http.server 8765 --bind 127.0.0.1`), or host it on a domain of its own.
- **TLP marking.** The report starts and ends with the label, matrix exports carry it top and
  bottom, and printed pages get it in the header and footer (Chromium-based browsers; check the PDF
  elsewhere). An unrecognised label in an imported file becomes TLP:RED.
- **Offline and private by design.** The page makes no network requests, and a Content
  Security Policy (`connect-src 'none'`) enforces that. Case data stays in your browser unless
  you export it, which matters for anything above TLP:CLEAR.
- **Safe with hostile input.** Indicators, claims and actor names come from adversaries. The
  interface never uses `innerHTML` for user data, imported files are size-checked and normalised,
  and Markdown table cells are escaped.
- **Portable projects.** A project is one JSON file, so it is easy to diff, review and archive
  with the case.

## Development

```bash
npm test        # Node 18+; no dependencies to install
```

CI runs the tests on Node 18, 20 and 22 and syntax-checks the browser scripts.

## Sources

- *A Tradecraft Primer: Structured Analytic Techniques for Improving Intelligence Analysis*,
  US Government, March 2009.
- Sarah Miller Beebe and Randolph H. Pherson, *Cases in Intelligence Analysis: Structured Analytic
  Techniques in Action*, 2nd edition, CQ Press, 2015.
- Richards J. Heuer Jr., *Psychology of Intelligence Analysis*, CIA Center for the Study of
  Intelligence, 1999.
- Richards J. Heuer Jr. and Randolph H. Pherson, *Structured Analytic Techniques for Intelligence
  Analysis* (Cross-Impact Matrix, Structured Self-Critique).
- Office of the Director of National Intelligence, *Intelligence Community Directive 203: Analytic
  Standards* (expressions of likelihood and confidence).

The tool implements the published methods. Method steps and checklist questions are summarised and
adapted for CTI; the books' text and case material are not included.

## Roadmap

- [ ] Enable several analysts rating the same ACH matrix, with a view of where they disagree
- [ ] Simple Scenarios and Cone of Plausibility
- [ ] Argument Mapping and Structured Analogies
- [ ] Export indicators as a STIX 2.1 note or a MISP event report

## License

MIT
