# VentureMind

Multi-agent structured analysis system for early-stage venture diligence.

This app turns a startup description into a staged investment analysis. It runs four domain-isolated agents, forces them through adversarial cross-review, then synthesizes the debate into a GP-style investment memo. The key design choice is that the final memo is downstream of disagreement, not a simple summary of one model response.

## Demo

Run the app:

```bash
npm run dev
```

Open:

```text
http://localhost:5173
```

The app works immediately in local mock mode. If `OPENAI_API_KEY` is not set, it streams realistic sample agent output so the UI and full workflow can be demoed offline.

## Real OpenAI Mode

To run live model calls:

```bash
OPENAI_API_KEY=your_key_here npm run dev
```

Optional model override:

```bash
OPENAI_API_KEY=your_key_here OPENAI_MODEL=gpt-4.1-mini npm run dev
```

Default model:

```text
gpt-4.1-mini
```

## What It Does

The system has three phases.

### Phase 01: Domain-Isolated Analysis

Four agents run in parallel:

- `MARKET`: market sizing, competitive landscape, timing, distribution, category dynamics
- `PRODUCT`: user pain, PMF evidence, retention, moat, switching costs
- `TECHNICAL`: feasibility, implementation complexity, scalability, data and integration burden
- `RISK`: regulatory exposure, unit economics, incumbent response, downside scenarios

Each agent is explicitly forbidden from evaluating outside its assigned domain. This prevents four generic "business analysis" responses and creates cleaner disagreement later.

### Phase 02: Adversarial Cross-Review

Each agent receives all Phase 01 outputs and must:

- Challenge one specific claim from another agent
- Quote the conflicting claim
- Concede one point that updates its view
- Revise or defend its score
- Flag the highest-uncertainty assumption

This creates a traceable debate transcript instead of a loose summary.

### Phase 03: GP Synthesis

The synthesis agent reads the full debate transcript and produces:

- Verdict: `PASS`, `CONDITIONAL INTEREST`, or `STRONG INTEREST`
- Confidence tier
- Consensus signals
- Divergence analysis
- Investment thesis
- Kill conditions
- Diligence questions
- Stage fit

The synthesis prompt intentionally uses the debate transcript, not just the raw startup description.

## Architecture

```text
Browser UI
   |
   | POST /api/analyze
   v
Node HTTP server
   |
   | Server-Sent Events stream
   v
Phase 01: 4 parallel agent calls
   |
   v
Phase 02: 4 sequential cross-review calls
   |
   v
Phase 03: synthesis call
   |
   v
Structured investment memo
```

## Tech Stack

- Node.js HTTP server, no framework required
- Static HTML, CSS, and JavaScript
- Server-Sent Events for streaming updates
- OpenAI Responses API for live model mode
- Built-in mock streaming mode for reliable demos

## Project Structure

```text
adversarial-diligence-engine/
  package.json
  server.mjs
  public/
    index.html
    styles.css
    app.js
```

## API

### `POST /api/analyze`

Request:

```json
{
  "startup": "Paste a startup description here..."
}
```

Response:

```text
text/event-stream
```

Event types:

- `status`: phase-level progress updates
- `agent-start`: an agent has begun streaming
- `agent-delta`: incremental streamed text
- `agent-complete`: full output for one agent/phase
- `done`: full workflow complete
- `error`: failure message

## UI Notes

The visual direction is "financial terminal meets research workstation":

- Near-black background
- Structured mono output fields
- Domain-specific accent colors
- Live score bars
- Sequential phase reveal
- No chatbot layout

Agent colors:

```text
Market    #2563eb
Product   #059669
Technical #d97706
Risk      #dc2626
```

Verdict colors:

```text
PASS                 #dc2626
CONDITIONAL INTEREST #d97706
STRONG INTEREST      #059669
```

## Demo Script

Use this framing:

```text
Most AI analysis tools run one prompt and return one answer. This system runs four domain-isolated agents in parallel. Each one is explicitly forbidden from evaluating outside its scope. Then it runs a second pass where each agent has to find a specific contradiction in a peer's assessment and either defend or update its position. The synthesis agent reads that debate transcript: the disagreements, concessions, and score updates. Convergence is signal. Divergence maps the risk surface.
```

Suggested demo flow:

1. Paste a startup description or use `Load Sample`.
2. Start the analysis and point out the four parallel Phase 01 cards.
3. Highlight that Phase 02 is sequential and adversarial.
4. Scroll to the final memo and explain that it is generated from the debate, not from the original input alone.

## Sample Startup Input

```text
LedgerLens is an AI diligence workspace for seed-stage venture investors. Users paste pitch decks, customer call notes, product analytics exports, and competitor research. The system runs specialized agents for market, product, technical, and risk analysis, then forces them to challenge each other before producing an investment memo. The first wedge is small VC funds and angel syndicates that need institutional-grade diligence without hiring analysts. The company has three design partners, one paid pilot at $1,500/month, and is exploring integrations with Notion, Affinity, and Google Drive.
```

## Troubleshooting

### Port already in use

Use a different port:

```bash
PORT=5174 npm run dev
```

Then open:

```text
http://localhost:5174
```

### App is using mock output

That is expected when no API key is present. To use live model output, start with:

```bash
OPENAI_API_KEY=your_key_here npm run dev
```

### Browser says it cannot connect

Restart the server:

```bash
npm run dev
```

Make sure the terminal prints:

```text
VentureMind running at http://localhost:5173
```

## Hackathon Notes

This project is intentionally small and demo-stable:

- No build step
- No package install required
- No external CSS or JS runtime required for the app logic
- Mock mode makes the full workflow available without network access
- Real model mode uses the same UI and event protocol as mock mode

## Current Limitations

- Mock mode is deterministic-style demo content, not real analysis.
- Live model quality depends on the startup input and model selected.
- The parser is tolerant but still assumes the prompts mostly preserve the requested headers.
- There is no persistence; each analysis exists only in the current browser session.
