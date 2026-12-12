import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";

dotenv.config({ path: "D:/Courses/first-extension/.env" });

// Robust Fetch with Retry
async function fetchWithRetry(
  url: string,
  options: any,
  retries = 3,
  backoff = 3000,
): Promise<any> {
  try {
    const response = await fetch(url, options);

    if (response.status === 429) {
      if (retries <= 0) {
        throw new Error("Rate limit exceeded (429).");
      }
      await new Promise((r) => setTimeout(r, backoff));
      return fetchWithRetry(url, options, retries - 1, backoff * 2);
    }

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HTTP ${response.status}: ${text}`);
    }

    return await response.json();
  } catch (error: any) {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, backoff));
      return fetchWithRetry(url, options, retries - 1, backoff * 2);
    }
    throw error;
  }
}

async function analyzeProject(rootPath: string): Promise<string[]> {
  const ignore = ["node_modules", ".git", "dist", "build", "out", ".vscode"];

  const priorityFiles = [
    "package.json",
    "dockerfile",
    "docker-compose.yml",
    "tsconfig.json",
    "server.ts",
    "app.ts",
    "main.ts",
    "index.ts",
  ];

  const chunks: string[] = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!ignore.includes(entry.name)) walk(full);
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (![".ts", ".js", ".tsx", ".json"].includes(ext)) continue;

      try {
        let content = fs.readFileSync(full, "utf8");
        const limit = priorityFiles.includes(entry.name.toLowerCase())
          ? 2000
          : 500;

        if (content.length > limit) {
          content =
            content.slice(0, limit) +
            `\n... (${content.length - limit} chars truncated)`;
        }

        chunks.push(`### File: ${path.relative(rootPath, full)}\n${content}`);
      } catch {}
    }
  }

  walk(rootPath);
  return chunks.slice(0, 10);
}

function summarizeProject(chunks: string[]): string {
  return chunks.join("\n\n");
}

async function extractTopDecisions(summary: string): Promise<string[]> {
  const prompt = `
You are a senior software architect.

Based on the following project context AND the ADR guidelines below,
identify the MOST IMPORTANT architectural decisions that warrant ADRs.

ADR criteria:
- Long-term architectural impact
- Affects how engineers write software
- Influences alignment, onboarding, or ownership
- Technology, patterns, system boundaries, APIs, deployment

Rules:
- Maximum 5 decisions
- Short, clear titles
- No explanations
- Numbered list only

Project context:
${summary}
`;

  const data = await fetchWithRetry(
    "https://api.avalai.ir/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-5.2",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.3,
        max_tokens: 400,
      }),
    },
  );

  const text = data.choices?.[0]?.message?.content ?? "";

  return text
    .split("\n")
    .map((l: string) => l.replace(/^\d+[\.\)]\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 5);
}

async function generateADR(
  decisionTitle: string,
  projectSummary: string,
): Promise<string> {
  const prompt = `
You are a senior software architect.

Generate ONE Architecture Decision Record (ADR)
for the following decision.

Decision title:
${decisionTitle}

Use this template EXACTLY (Just the Docs compatible):

---
status: proposed
date: ${new Date().toISOString().slice(0, 10)}
---

# ${decisionTitle}

## Context and Problem Statement

## Decision Drivers
* 

## Considered Options
* 

## Decision Outcome
Chosen option: "", because .

### Consequences
* Good, because
* Bad, because

## Pros and Cons of the Options
### Option 1
* Good, because
* Bad, because

### Option 2
* Good, because
* Bad, because

Project context:
${projectSummary}

Only output the ADR markdown.
`;

  const data = await fetchWithRetry(
    "https://api.avalai.ir/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-5.2",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.7,
      }),
    },
  );

  return data.choices?.[0]?.message?.content?.trim() ?? "";
}

interface ADR {
  title: string;
  content: string;
}

async function evaluateADRs(
  adrs: ADR[],
  projectSummary: string,
): Promise<string> {
  if (adrs.length === 0) {
    return "# ADR Evaluation\nNo ADRs found to evaluate.";
  }

  const bestPractices = `
Best Practices for ADRs:
- ADRs should capture the decision, its context, and consequences.
- Write for decisions with significant long-term impact, affecting how software is written, alignment, onboarding, technology choices.
- Structure: Use a consistent template including:
  - Title
  - Status (proposed, accepted, rejected, deprecated, superseded)
  - Date
  - Context and Problem Statement
  - Decision Drivers
  - Considered Options (with pros and cons for each)
  - Decision Outcome (chosen option and why)
  - Consequences (positive and negative)
  - Optionally: Decision makers, stakeholders
- Be concise: 1-2 pages, readable in 5 minutes.
- Immutable: Don't edit; create new ADR if decision changes, update status.
- Involve stakeholders in review and approval.
- Store in version control alongside code.
- Evaluate for: Completeness of sections, clarity, rationale quality, balanced options, relevance.
  `;

  const adrContents = adrs
    .map((a) => `### ADR: ${a.title}\n${a.content}`)
    .join("\n\n");

  const prompt = `
You are a senior software architect.
Evaluate the following ADRs based on the best practices provided.
For each ADR, assess:
- Adherence to structure (missing sections?)
- Clarity and conciseness
- Completeness (context, options, rationale, consequences)
- Quality of documentation (relevance, balance, depth)
- Suggestions for improvement
Then, provide an overall summary with recommendations.
Output in well-formatted markdown only.

Best practices:
${bestPractices}

Project context (for reference):
${projectSummary}

ADRs:
${adrContents}
`;

  const data = await fetchWithRetry(
    "https://api.avalai.ir/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-5.2",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.5,
        max_tokens: 2000,
      }),
    },
  );
  return (
    data.choices?.[0]?.message?.content?.trim() ??
    "# ADR Evaluation\nEvaluation failed."
  );
}

export function activate(context: vscode.ExtensionContext) {
  const generateCommand = vscode.commands.registerCommand(
    "first-extension.generateADRs",
    async () => {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders?.length) {
        vscode.window.showErrorMessage("No workspace folder open.");
        return;
      }

      const rootPath = folders[0].uri.fsPath;

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "ADR Generator",
          cancellable: false,
        },
        async (progress) => {
          // analyzing the project
          progress.report({ message: "Analyzing project structure..." });
          const chunks = await analyzeProject(rootPath);

          if (!chunks.length) {
            vscode.window.showWarningMessage("No relevant source files found.");
            return;
          }

          const summary = summarizeProject(chunks);

          // extracting key decisions
          progress.report({
            message: "Identifying important architectural decisions...",
          });

          const decisions = await extractTopDecisions(summary);

          if (!decisions.length) {
            vscode.window.showWarningMessage(
              "No significant architectural decisions detected.",
            );
            return;
          }

          // user should confirm the decisions
          const selected = await vscode.window.showQuickPick(
            decisions.map((d) => ({
              label: d,
              picked: true,
            })),
            {
              canPickMany: true,
              title: "Confirm which decisions should be recorded as ADRs",
            },
          );

          if (!selected?.length) {
            vscode.window.showInformationMessage("ADR generation cancelled.");
            return;
          }

          const outputDir = path.join(rootPath, "docs", "decisions");
          fs.mkdirSync(outputDir, { recursive: true });

          for (let i = 0; i < selected.length; i++) {
            const title = selected[i].label;

            progress.report({
              message: `Generating ADR (${i + 1}/${selected.length}): ${title}`,
            });

            const adr = await generateADR(title, summary);
            if (!adr) continue;

            const fileName = `ADR-${String(i + 1).padStart(3, "0")}.md`;
            const filePath = path.join(outputDir, fileName);

            fs.writeFileSync(filePath, adr, "utf8");

            await vscode.commands.executeCommand(
              "markdown.showPreview",
              vscode.Uri.file(filePath),
            );
          }

          vscode.window.showInformationMessage(
            `ADR generation completed (${selected.length} ADRs created).`,
          );
        },
      );
    },
  );

  const evaluateCommand = vscode.commands.registerCommand(
    "first-extension.evaluateADRs",
    async () => {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders?.length) {
        vscode.window.showErrorMessage("No workspace folder open.");
        return;
      }
      const rootPath = folders[0].uri.fsPath;
      const outputDir = path.join(rootPath, "docs", "decisions");
      if (!fs.existsSync(outputDir)) {
        vscode.window.showWarningMessage("No ADRs directory found.");
        return;
      }

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "ADR Evaluator",
          cancellable: false,
        },
        async (progress) => {
          progress.report({ message: "Reading ADRs..." });
          const files = fs.readdirSync(outputDir);
          const adrFiles = files.filter((f) => f.endsWith(".md"));
          const adrs: ADR[] = [];
          for (const file of adrFiles) {
            const filePath = path.join(outputDir, file);
            const content = fs.readFileSync(filePath, "utf8");
            adrs.push({ title: file, content });
          }

          if (adrs.length === 0) {
            vscode.window.showWarningMessage("No ADRs found to evaluate.");
            return;
          }

          progress.report({ message: "Analyzing project for context..." });
          const chunks = await analyzeProject(rootPath);
          const summary = summarizeProject(chunks);

          progress.report({ message: "Evaluating ADRs..." });
          const evaluationMd = await evaluateADRs(adrs, summary);

          const doc = await vscode.workspace.openTextDocument({
            content: evaluationMd,
            language: "markdown",
          });
          await vscode.commands.executeCommand("markdown.showPreview", doc.uri);
        },
      );
    },
  );

  context.subscriptions.push(generateCommand);
  context.subscriptions.push(evaluateCommand);
}

export function deactivate() {}
