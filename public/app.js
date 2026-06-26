const agents = {
  market: { label: "MARKET", color: "#2563eb" },
  product: { label: "PRODUCT", color: "#059669" },
  technical: { label: "TECHNICAL", color: "#d97706" },
  risk: { label: "RISK", color: "#dc2626" }
};

const sample = `Company: LedgerLens

LedgerLens is an AI diligence workspace for seed-stage venture investors. Users paste pitch decks, customer call notes, product analytics exports, and competitor research. The system runs specialized agents for market, product, technical, and risk analysis, then forces them to challenge each other before producing an investment memo. The first wedge is small VC funds and angel syndicates that need institutional-grade diligence without hiring analysts. The company has three design partners, one paid pilot at $1,500/month, and is exploring integrations with Notion, Affinity, and Google Drive.`;

const els = {
  input: document.querySelector("#startupInput"),
  run: document.querySelector("#runButton"),
  sample: document.querySelector("#sampleButton"),
  error: document.querySelector("#errorText"),
  mode: document.querySelector("#modeLabel"),
  system: document.querySelector("#systemState"),
  grid: document.querySelector("#agentGrid"),
  debate: document.querySelector("#debateTranscript"),
  memo: document.querySelector("#memoOutput")
};

const state = {
  phaseOne: {},
  phaseTwo: {},
  activeDebate: {},
  synthesis: ""
};

renderAgentCards();

els.sample.addEventListener("click", () => {
  els.input.value = sample;
  els.input.focus();
});

els.run.addEventListener("click", runAnalysis);

async function runAnalysis() {
  const startup = els.input.value.trim();
  if (startup.length < 20) {
    setError("Paste at least a couple sentences so the agents have something to analyze.");
    return;
  }

  resetUI();
  setBusy(true);
  setPhaseStatus(1, "LIVE");

  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ startup })
    });

    if (!response.ok || !response.body) {
      const body = await response.text();
      throw new Error(body || "Analysis request failed.");
    }

    await readEventStream(response.body);
  } catch (error) {
    setError(error.message || "Something went wrong.");
    els.system.textContent = "ERROR";
  } finally {
    setBusy(false);
  }
}

async function readEventStream(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";
    for (const raw of events) {
      const event = parseSse(raw);
      if (event) handleEvent(event);
    }
  }
}

function parseSse(raw) {
  const lines = raw.split("\n");
  const type = (lines.find((line) => line.startsWith("event: ")) || "").slice(7);
  const data = lines
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice(6))
    .join("\n");
  if (!type || !data) return null;
  return { type, data: JSON.parse(data) };
}

function handleEvent({ type, data }) {
  if (type === "status") {
    activatePhase(data.phase);
    setPhaseStatus(data.phase, "LIVE");
    els.mode.textContent = data.message;
    return;
  }

  if (type === "agent-start") {
    activatePhase(data.phase);
    if (data.phase === 1) setAgentState(data.id, "LIVE");
    if (data.phase === 2) startDebateMessage(data.id);
    if (data.phase === 3) startMemo();
    return;
  }

  if (type === "agent-delta") {
    if (data.phase === 1) appendAgentOutput(data.id, data.delta);
    if (data.phase === 2) appendDebateOutput(data.id, data.delta);
    if (data.phase === 3) appendMemo(data.delta);
    return;
  }

  if (type === "agent-complete") {
    if (data.phase === 1) completeAgent(data.id, data.text);
    if (data.phase === 2) completeDebateMessage(data.id, data.text);
    if (data.phase === 3) renderMemo(data.text);
    return;
  }

  if (type === "done") {
    setPhaseStatus(1, "COMPLETE");
    setPhaseStatus(2, "COMPLETE");
    setPhaseStatus(3, "COMPLETE");
    els.system.textContent = "COMPLETE";
    els.system.classList.remove("live");
    els.mode.textContent = data.mode === "openai" ? "OpenAI streaming complete" : "Local mock streaming complete";
    return;
  }

  if (type === "error") {
    setError(data.message);
  }
}

function renderAgentCards() {
  els.grid.innerHTML = Object.entries(agents)
    .map(([id, agent]) => `
      <article class="agent-card" data-agent="${id}" style="--accent: ${agent.color}">
        <header>
          <h3>${agent.label}</h3>
          <span class="agent-state">IDLE</span>
        </header>
        <div class="score-row">
          <div class="score-meta">
            <span class="score-label">Score: --/10</span>
            <span class="confidence-label">Conf: --</span>
          </div>
          <div class="score-track"><div class="score-fill"></div></div>
        </div>
        <pre class="agent-output">Awaiting isolated domain assessment.</pre>
      </article>
    `)
    .join("");
}

function appendAgentOutput(id, delta) {
  const output = getAgentEl(id).querySelector(".agent-output");
  if (output.textContent.startsWith("Awaiting")) output.textContent = "";
  output.textContent += delta;
  output.scrollTop = output.scrollHeight;
  updateAgentParsedFields(id, output.textContent);
}

function completeAgent(id, text) {
  state.phaseOne[id] = text;
  setAgentState(id, "DONE");
  updateAgentParsedFields(id, text);
}

function updateAgentParsedFields(id, text) {
  const card = getAgentEl(id);
  const score = parseScore(text);
  const confidence = parseHeader(text, "CONFIDENCE") || "--";
  card.querySelector(".score-label").textContent = `Score: ${score ? `${score}/10` : "--/10"}`;
  card.querySelector(".confidence-label").textContent = `Conf: ${confidence}`;
  card.querySelector(".score-fill").style.width = `${score ? score * 10 : 0}%`;
}

function startDebateMessage(id) {
  if (els.debate.querySelector(".empty-state")) els.debate.innerHTML = "";
  setPhaseStatus(1, "COMPLETE");
  setPhaseStatus(2, "LIVE");
  const agent = agents[id];
  const node = document.createElement("article");
  node.className = "debate-message";
  node.style.setProperty("--accent", agent.color);
  node.dataset.debate = id;
  node.innerHTML = `
    <header>
      <span>${agent.label} -> CROSS-REVIEW</span>
      <span>STREAMING</span>
    </header>
    <pre></pre>
  `;
  els.debate.appendChild(node);
  state.activeDebate[id] = node;
}

function appendDebateOutput(id, delta) {
  const node = state.activeDebate[id];
  if (!node) return;
  const pre = node.querySelector("pre");
  pre.textContent += delta;
  node.scrollIntoView({ block: "nearest" });
}

function completeDebateMessage(id, text) {
  state.phaseTwo[id] = text;
  const node = state.activeDebate[id];
  if (!node) return;
  node.querySelector("header span:last-child").textContent = "COMPLETE";
}

function startMemo() {
  setPhaseStatus(2, "COMPLETE");
  setPhaseStatus(3, "LIVE");
  els.memo.innerHTML = `<div class="memo-section"><h3>Synthesis Stream</h3><pre id="memoStream"></pre></div>`;
}

function appendMemo(delta) {
  state.synthesis += delta;
  const pre = document.querySelector("#memoStream");
  if (pre) {
    pre.textContent += delta;
    pre.scrollIntoView({ block: "nearest" });
  }
}

function renderMemo(text) {
  const verdict = parseHeader(text, "VERDICT") || "PENDING";
  const confidence = parseHeader(text, "CONFIDENCE") || "--";
  const sections = splitMemoSections(text);
  const verdictClass = verdict.includes("PASS") ? "pass" : verdict.includes("STRONG") ? "strong" : "";

  els.memo.innerHTML = `
    <div class="memo-topline">
      <div class="verdict ${verdictClass}">${escapeHtml(verdict)}</div>
      <div class="confidence">CONFIDENCE: ${escapeHtml(confidence)}</div>
    </div>
    <div class="memo-sections">
      ${sections
        .filter((section) => !["VERDICT", "CONFIDENCE"].includes(section.title))
        .map((section) => `
          <section class="memo-section">
            <h3>${escapeHtml(section.title.replaceAll("_", " "))}</h3>
            <pre>${escapeHtml(section.body)}</pre>
          </section>
        `)
        .join("")}
    </div>
  `;
}

function splitMemoSections(text) {
  const headings = ["VERDICT", "CONFIDENCE", "CONSENSUS_SIGNALS", "DIVERGENCE_ANALYSIS", "INVESTMENT_THESIS", "KILL_CONDITIONS", "DILIGENCE_QUESTIONS", "STAGE_FIT"];
  const pattern = new RegExp(`^(${headings.join("|")}):`, "gm");
  const matches = [...text.matchAll(pattern)];
  return matches.map((match, index) => {
    const title = match[1];
    const start = match.index + match[0].length;
    const end = matches[index + 1]?.index ?? text.length;
    return { title, body: text.slice(start, end).trim() };
  });
}

function parseScore(text) {
  const match = text.match(/SCORE(?:_UPDATE)?:[^\d]*(\d{1,2})(?:\s*\/\s*10)?/i);
  if (!match) return null;
  return Math.max(1, Math.min(10, Number(match[1])));
}

function parseHeader(text, header) {
  const match = text.match(new RegExp(`${header}:\\s*([^\\n]+)`, "i"));
  return match ? match[1].trim() : "";
}

function activatePhase(phase) {
  document.querySelector(`#phase${phase}`)?.classList.add("active");
  els.system.textContent = `PHASE 0${phase} LIVE`;
  els.system.classList.add("live");
}

function setPhaseStatus(phase, label) {
  const node = document.querySelector(`[data-phase-status="${phase}"]`);
  if (!node) return;
  node.textContent = label;
  node.classList.toggle("live", label === "LIVE");
}

function setAgentState(id, label) {
  const node = getAgentEl(id).querySelector(".agent-state");
  node.textContent = label;
  node.classList.toggle("live", label === "LIVE");
}

function getAgentEl(id) {
  return document.querySelector(`[data-agent="${id}"]`);
}

function resetUI() {
  state.phaseOne = {};
  state.phaseTwo = {};
  state.activeDebate = {};
  state.synthesis = "";
  setError("");
  renderAgentCards();
  els.debate.innerHTML = `<div class="empty-state">Cross-review messages will appear sequentially after Phase 01 completes.</div>`;
  els.memo.innerHTML = `<div class="empty-state">The synthesis agent reads the full debate transcript, not the raw startup description.</div>`;
  document.querySelectorAll(".phase").forEach((phase, index) => {
    phase.classList.toggle("active", index === 0);
  });
  [1, 2, 3].forEach((phase) => setPhaseStatus(phase, phase === 1 ? "STANDBY" : "LOCKED"));
  els.mode.textContent = "Queued";
}

function setBusy(isBusy) {
  els.run.disabled = isBusy;
  els.sample.disabled = isBusy;
  els.run.querySelector("span:first-child").textContent = isBusy ? "Analyzing" : "Run Analysis";
}

function setError(message) {
  els.error.textContent = message;
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#039;"
  })[char]);
}
