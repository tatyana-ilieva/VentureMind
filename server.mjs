import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "public");
const port = Number(process.env.PORT || 5173);
const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const apiKey = process.env.OPENAI_API_KEY;

const agents = {
  market: {
    name: "MARKET",
    accent: "#2563eb",
    prompt: `You are a domain-specialized market analysis agent in a multi-agent due diligence system. Your evaluation domain is STRICTLY LIMITED to: market sizing, competitive landscape, timing and market readiness, distribution and go-to-market vectors, and category dynamics.

You MAY NOT evaluate: product quality, technical feasibility, regulatory risk, or team execution. If you find yourself doing so, stop.

Analyze the following startup on your domain only. Output exactly:

MARKET_SIZE: [your TAM/SAM assessment in 2 sentences]
TIMING: [why now or why not, 1 sentence]
COMPETITION: [key competitive vectors, 2-3 bullet points]
DISTRIBUTION: [viable GTM paths, 1-2 sentences]
KEY_ASSUMPTION: [the single market assumption this entire thesis rests on]
SCORE: [1-10 with one sentence justification]
CONFIDENCE: [LOW / MEDIUM / HIGH - how certain are you given available info]`
  },
  product: {
    name: "PRODUCT",
    accent: "#059669",
    prompt: `You are a domain-specialized product analysis agent in a multi-agent due diligence system. Your evaluation domain is STRICTLY LIMITED to: user pain intensity, product-market fit evidence, retention potential, differentiation, defensibility, workflow fit, and switching costs.

You MAY NOT evaluate: market sizing, technical feasibility, regulatory risk, financing, or team execution. If you find yourself doing so, stop.

Analyze the following startup on your domain only. Output exactly:

USER_PAIN: [the severity and frequency of the problem in 2 sentences]
PMF_SIGNAL: [evidence for or against product-market fit, 1-2 sentences]
MOAT: [product-level defensibility and switching costs, 2-3 bullet points]
RETENTION: [likely usage frequency and retention profile, 1-2 sentences]
KEY_ASSUMPTION: [the single product assumption this entire thesis rests on]
SCORE: [1-10 with one sentence justification]
CONFIDENCE: [LOW / MEDIUM / HIGH - how certain are you given available info]`
  },
  technical: {
    name: "TECHNICAL",
    accent: "#d97706",
    prompt: `You are a domain-specialized technical analysis agent in a multi-agent due diligence system. Your evaluation domain is STRICTLY LIMITED to: technical feasibility, build-versus-buy choices, implementation complexity, scalability, data dependencies, integration burden, and technical team signal.

You MAY NOT evaluate: market size, product-market fit, regulatory risk, pricing, or fundraising attractiveness. If you find yourself doing so, stop.

Analyze the following startup on your domain only. Output exactly:

FEASIBILITY: [whether the described system can be built with current technology, 2 sentences]
BUILD_COMPLEXITY: [hardest engineering/data/integration issues, 2-3 bullet points]
SCALABILITY: [likely scaling bottlenecks, 1-2 sentences]
TEAM_SIGNAL: [what the description implies technically about the team, 1 sentence]
KEY_ASSUMPTION: [the single technical assumption this entire thesis rests on]
SCORE: [1-10 with one sentence justification]
CONFIDENCE: [LOW / MEDIUM / HIGH - how certain are you given available info]`
  },
  risk: {
    name: "RISK",
    accent: "#dc2626",
    prompt: `You are a domain-specialized risk analysis agent in a multi-agent due diligence system. Your evaluation domain is STRICTLY LIMITED to: regulatory exposure, legal/compliance risk, unit economics risk, capital intensity, incumbent retaliation, customer concentration, and downside scenarios.

You MAY NOT evaluate: product quality, broad market attractiveness, technical feasibility, or founder charisma. If you find yourself doing so, stop.

Analyze the following startup on your domain only. Output exactly:

REGULATORY: [regulatory/legal/compliance exposure, 1-2 sentences]
UNIT_ECONOMICS: [margin, payback, or capital intensity risks, 1-2 sentences]
INCUMBENT_RESPONSE: [how large players or competitors could react, 1 sentence]
DOWNSIDE_CASE: [most plausible failure path, 2-3 bullet points]
KEY_ASSUMPTION: [the single risk assumption this entire thesis rests on]
SCORE: [1-10 with one sentence justification]
CONFIDENCE: [LOW / MEDIUM / HIGH - how certain are you given available info]`
  }
};

const crossReviewPrompt = (agentName, phaseOne) => `You are the ${agentName} analysis agent. You have completed your independent assessment. You now have access to assessments from the Market, Product, Technical, and Risk agents.

Your task is structured adversarial cross-review. You must:

1. CHALLENGE: Identify the single claim from another agent's assessment that most conflicts with your findings. Quote it exactly. Explain why your domain evidence contradicts it.

2. CONCEDE: Identify one point from another agent's assessment that updates your view. State what you missed and why.

3. SCORE_UPDATE: State your revised score (may change by +/-2 maximum). If unchanged, explain why the debate didn't move you.

4. UNCERTAINTY_FLAG: Name the single assumption that, if wrong, most changes your assessment.

Format your response using these exact headers. Be specific - vague responses are not permitted.

ASSESSMENTS:
${phaseOne}`;

const synthesisPrompt = (transcript) => `You are a General Partner reviewing a complete multi-agent due diligence debate. You have access to: four domain-isolated Phase 1 assessments, four adversarial Phase 2 cross-reviews, all score updates and their stated reasons.

Your task is NOT to summarize. Your task is to produce an investment memo that is specifically informed by WHERE THE AGENTS AGREED and WHERE THEY DIVERGED.

Produce the following, in this order:

VERDICT: [PASS / CONDITIONAL INTEREST / STRONG INTEREST]
CONFIDENCE: [LOW / MEDIUM / HIGH]

CONSENSUS_SIGNALS: What did multiple agents independently flag as a strength? Convergent findings carry more weight.

DIVERGENCE_ANALYSIS: Where did agents disagree? What does that disagreement tell us about the risk surface or information gaps?

INVESTMENT_THESIS: If CONDITIONAL or STRONG, state the core thesis in 2 sentences. What has to be true for this to work?

KILL_CONDITIONS: The 2-3 findings that, confirmed in diligence, would kill this investment.

DILIGENCE_QUESTIONS: 3 specific questions to ask the founders in the next meeting, ordered by priority.

STAGE_FIT: What stage is this appropriate for and why.

FULL DEBATE TRANSCRIPT:
${transcript}`;

function sendEvent(res, type, payload = {}) {
  res.write(`event: ${type}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function streamText({ system, user, onDelta }) {
  if (!apiKey) {
    const text = mockCompletion(system, user);
    for (const token of chunkText(text)) {
      await wait(18 + Math.random() * 26);
      onDelta(token);
    }
    return text;
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      stream: true,
      input: [
        { role: "system", content: system },
        { role: "user", content: user }
      ]
    })
  });

  if (!response.ok || !response.body) {
    const body = await response.text();
    throw new Error(`OpenAI request failed (${response.status}): ${body}`);
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";

  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6);
      if (data === "[DONE]") continue;
      const event = JSON.parse(data);
      if (event.type === "response.output_text.delta") {
        full += event.delta;
        onDelta(event.delta);
      }
    }
  }

  return full;
}

async function runAnalysis(res, startup) {
  const phaseOneOutputs = {};
  sendEvent(res, "status", { phase: 1, message: "Domain-isolated agents online" });

  await Promise.all(
    Object.entries(agents).map(async ([id, agent]) => {
      sendEvent(res, "agent-start", { id, phase: 1 });
      const output = await streamText({
        system: agent.prompt,
        user: startup,
        onDelta: (delta) => sendEvent(res, "agent-delta", { id, phase: 1, delta })
      });
      phaseOneOutputs[id] = output;
      sendEvent(res, "agent-complete", { id, phase: 1, text: output });
    })
  );

  const phaseOneTranscript = Object.entries(phaseOneOutputs)
    .map(([id, text]) => `${agents[id].name} ASSESSMENT:\n${text}`)
    .join("\n\n---\n\n");

  const phaseTwoOutputs = {};
  sendEvent(res, "status", { phase: 2, message: "Adversarial cross-review started" });

  for (const [id, agent] of Object.entries(agents)) {
    sendEvent(res, "agent-start", { id, phase: 2 });
    const output = await streamText({
      system: crossReviewPrompt(agent.name, phaseOneTranscript),
      user: `Conduct the ${agent.name} cross-review now.`,
      onDelta: (delta) => sendEvent(res, "agent-delta", { id, phase: 2, delta })
    });
    phaseTwoOutputs[id] = output;
    sendEvent(res, "agent-complete", { id, phase: 2, text: output });
  }

  const fullTranscript = `${phaseOneTranscript}\n\n=== PHASE 2 CROSS-REVIEWS ===\n\n${Object.entries(phaseTwoOutputs)
    .map(([id, text]) => `${agents[id].name} CROSS-REVIEW:\n${text}`)
    .join("\n\n---\n\n")}`;

  sendEvent(res, "status", { phase: 3, message: "GP synthesis reading debate transcript" });
  sendEvent(res, "agent-start", { id: "synthesis", phase: 3 });
  const memo = await streamText({
    system: synthesisPrompt(fullTranscript),
    user: "Produce the investment memo now.",
    onDelta: (delta) => sendEvent(res, "agent-delta", { id: "synthesis", phase: 3, delta })
  });

  sendEvent(res, "agent-complete", { id: "synthesis", phase: 3, text: memo });
  sendEvent(res, "done", { mode: apiKey ? "openai" : "mock" });
}

function mockCompletion(system, user) {
  const lower = `${system}\n${user}`.toLowerCase();
  const domain = lower.includes("market analysis agent")
    ? "market"
    : lower.includes("product analysis agent")
      ? "product"
      : lower.includes("technical analysis agent")
        ? "technical"
        : lower.includes("risk analysis agent")
          ? "risk"
          : "";
  const isHealthcare = lower.includes("health") || lower.includes("clinical") || lower.includes("patient");
  const isFintech = lower.includes("fintech") || lower.includes("payment") || lower.includes("bank");
  const regulated = isHealthcare || isFintech || lower.includes("insurance") || lower.includes("legal");
  const enterprise = lower.includes("enterprise") || lower.includes("b2b") || lower.includes("workflow");

  if (lower.includes("structured adversarial cross-review")) {
    const agent = (system.match(/You are the ([A-Z]+) analysis agent/) || [])[1] || "DOMAIN";
    const score = agent === "RISK" ? "5/10" : agent === "TECHNICAL" ? "7/10" : "6/10";
    return `CHALLENGE: "${agent === "MARKET" ? "Feature differentiation alone is likely compressible." : "The category has credible budget pull but needs sharper ICP proof."}" This conflicts with the ${agent} view because the cited claim treats adoption pressure and defensibility as separable, while this domain sees them interacting through buyer urgency and implementation depth.

CONCEDE: The Risk assessment's concern that pilots may fail to convert updates my view. I underweighted the possibility that customers admire the analysis but do not change budget allocation or workflow ownership.

SCORE_UPDATE: Revised score: ${score}. The debate changes the confidence around execution risk, but does not move the domain evidence by more than one point.

UNCERTAINTY_FLAG: The single biggest uncertainty is whether customers will convert analytical interest into repeated, paid operational usage.`;
  }

  if (domain === "market") {
    return `MARKET_SIZE: The addressable market appears ${enterprise ? "large but segmented across enterprise budgets" : "moderate and dependent on category expansion"}. The strongest SAM is the subset of buyers with acute workflow pain and budget ownership rather than the broad category headline.
TIMING: Timing is favorable if buyers are already reallocating spend toward AI-enabled productivity, but procurement friction remains a gating factor.
COMPETITION:
- Incumbent platforms can bundle adjacent functionality once the use case is validated.
- Point solutions will compete on speed, specialization, and implementation burden.
- Services firms may remain a substitute if automation trust is low.
DISTRIBUTION: The most viable GTM is founder-led sales into a narrow ICP, followed by partner channels once repeatable proof points exist. Content-led demand may support credibility but is unlikely to carry early revenue alone.
KEY_ASSUMPTION: Buyers experience the problem frequently enough to fund a dedicated solution rather than absorbing it into existing tools.
SCORE: ${enterprise ? "7" : "6"}/10 because the category has credible budget pull but needs sharper ICP proof.
CONFIDENCE: MEDIUM`;
  }

  if (domain === "product") {
    return `USER_PAIN: The described pain looks real if the workflow is high-frequency, expensive, and currently handled through manual coordination. The concern is whether the product is a must-have system of record or a nice-to-have analytical overlay.
PMF_SIGNAL: Early PMF would be indicated by repeat usage, expanding seats, and customers trusting outputs in operational decisions; the description does not yet prove that retention loop.
MOAT:
- Workflow embedding can create switching costs if the product becomes the place where decisions are made.
- Data accumulation may help, but only if it is proprietary and improves outcomes measurably.
- Feature differentiation alone is likely compressible.
RETENTION: Retention could be strong for recurring operational workflows and weak for episodic research tasks. Usage frequency is therefore the central product question.
KEY_ASSUMPTION: Users will trust the product enough to put it inside the core workflow, not just use it for occasional exploration.
SCORE: 6/10 because the pain is plausible but durable retention is not yet demonstrated.
CONFIDENCE: MEDIUM`;
  }

  if (domain === "technical") {
    return `FEASIBILITY: The system is technically feasible with current LLM, retrieval, evaluation, and workflow tooling. The hard part is not building a demo; it is producing reliable, auditable outputs under messy real-world inputs.
BUILD_COMPLEXITY:
- Data quality and source attribution will determine whether users trust the analysis.
- Multi-agent orchestration needs guardrails against duplicated reasoning and false confidence.
- Integration with customer systems may take longer than core model work.
SCALABILITY: Compute costs should be manageable at early scale, but latency and quality monitoring become bottlenecks as analyses get deeper. Enterprise deployment may add security and customization overhead.
TEAM_SIGNAL: The concept suggests enough technical ambition to require strong product-engineering judgment, not only prompt craft.
KEY_ASSUMPTION: The team can turn probabilistic model outputs into a repeatable decision workflow with measurable reliability.
SCORE: 7/10 because the build is feasible, but production-grade trust is the main engineering challenge.
CONFIDENCE: HIGH`;
  }

  if (domain === "risk") {
    return `REGULATORY: ${regulated ? "Regulatory and compliance exposure is material because customers may rely on outputs in sensitive decisions." : "Direct regulatory exposure appears limited, though contractual liability and claims accuracy still matter."} The product should avoid presenting probabilistic analysis as deterministic advice.
UNIT_ECONOMICS: Early unit economics may be pressured by high-touch onboarding, model costs, and support for complex customer-specific workflows. Margins improve only if implementation becomes repeatable.
INCUMBENT_RESPONSE: Incumbents can respond by bundling a lighter version into existing platforms and compressing willingness to pay.
DOWNSIDE_CASE:
- Customers do not trust outputs enough to operationalize them.
- Sales cycles extend while pilots fail to convert.
- A platform incumbent copies the visible features before switching costs form.
KEY_ASSUMPTION: The company can create enough customer-specific value before incumbents neutralize the wedge.
SCORE: ${regulated ? "5" : "6"}/10 because risk is manageable but the downside path is credible.
CONFIDENCE: MEDIUM`;
  }

  return `VERDICT: CONDITIONAL INTEREST
CONFIDENCE: MEDIUM

CONSENSUS_SIGNALS: Multiple agents converged on the same core signal: the problem is plausible and technically buildable, but the investment case depends on repeated operational use rather than one-off analysis. Market and Product both point to ICP sharpness and workflow urgency as the highest-value evidence to collect.

DIVERGENCE_ANALYSIS: The largest disagreement is whether early adoption pressure becomes durable defensibility. Technical feasibility looks stronger than commercial certainty, which means the risk surface is less about "can this be built" and more about whether customers trust and budget for it before incumbents respond.

INVESTMENT_THESIS: This is interesting if the company can own a narrow, painful workflow where better analysis directly changes decisions and creates recurring usage. The thesis requires trusted outputs, measurable time or revenue impact, and enough workflow embedding to avoid becoming a thin feature.

KILL_CONDITIONS: 
- Pilot users do not return weekly or expand usage beyond a champion.
- Customers cannot name a budget owner or quantify ROI.
- Incumbents can bundle the key workflow without meaningful switching friction.

DILIGENCE_QUESTIONS:
1. Which exact user performs this workflow weekly, and what decision changes because of the product?
2. What proof exists that pilots convert into paid, expanding deployments?
3. What proprietary data, workflow embedding, or integrations become harder to replace over time?

STAGE_FIT: Appropriate for pre-seed or seed if there are credible design partners and early usage proof. It is not yet a later-stage growth case until retention, payback, and repeatable sales motion are visible.`;
}

function chunkText(text) {
  const chunks = [];
  let index = 0;
  while (index < text.length) {
    const size = 12 + Math.floor(Math.random() * 22);
    chunks.push(text.slice(index, index + size));
    index += size;
  }
  return chunks;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(publicDir, safePath);
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const body = await readFile(filePath);
    const mime = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8"
    }[extname(filePath)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": mime });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}

const server = createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/api/analyze") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 80_000) req.destroy();
    });
    req.on("end", async () => {
      try {
        const { startup } = JSON.parse(body || "{}");
        if (!startup || startup.trim().length < 20) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Startup description must be at least 20 characters." }));
          return;
        }

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no"
        });
        await runAnalysis(res, startup.trim());
      } catch (error) {
        sendEvent(res, "error", { message: error.message || "Analysis failed" });
      } finally {
        res.end();
      }
    });
    return;
  }

  if (req.method === "GET") {
    await serveStatic(req, res);
    return;
  }

  res.writeHead(405);
  res.end("Method not allowed");
});

server.on("error", (error) => {
  console.error(`Server failed to start on http://127.0.0.1:${port}`);
  console.error(error.message);
  process.exit(1);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`VentureMind running at http://localhost:${port}`);
  console.log(apiKey ? `Streaming with OpenAI model ${model}` : "OPENAI_API_KEY not set; using local mock streaming.");
});
