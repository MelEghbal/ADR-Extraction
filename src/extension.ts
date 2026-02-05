import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";

const dotenvResult = dotenv.config({ path: "D:/Courses/first-extension/.env" });
console.log("dotenv config result:", dotenvResult);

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
        throw new Error("Rate limit exceeded (429) after multiple retries.");
      }
      console.warn(`Rate limit hit. Retrying in ${backoff}ms...`);
      await new Promise((resolve) => setTimeout(resolve, backoff));
      return fetchWithRetry(url, options, retries - 1, backoff * 2);
    }

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HTTP ${response.status}: ${text}`);
    }

    return await response.json();
  } catch (error: any) {
    // network error
    if (
      retries > 0 &&
      (error.cause?.code === "ECONNRESET" ||
        error.message.includes("fetch failed"))
    ) {
      console.warn(`Network error. Retrying in ${backoff}ms...`);
      await new Promise((resolve) => setTimeout(resolve, backoff));
      return fetchWithRetry(url, options, retries - 1, backoff * 2);
    }
    throw error;
  }
}

export async function generateADR(
  projectSummary: string,
  decisionIndex: number,
): Promise<string> {
  const prompt = `
    You are a senior software architect. Based on the following project summary, generate ONE Architecture Decision Record (ADR) in the exact template format described below. The ADR must strictly follow the Just the Docs Jekyll template.

    Template:
    ---
    status: "{proposed | rejected | accepted | deprecated}"
    date: {YYYY-MM-DD}
    ---

    # {short title}

    ## Context and Problem Statement
    {Context...}

    ## Decision Drivers
    * {driver 1}
    * {driver 2}

    ## Considered Options
    * {option 1}
    * {option 2}

    ## Decision Outcome
    Chosen option: "{option 1}", because {justification}.

    ### Consequences
    * Good, because {positive}
    * Bad, because {negative}

    ## Pros and Cons of the Options
    ### {option 1}
    * Good, because {arg a}
    * Bad, because {arg b}

    ### {option 2}
    * Good, because {arg a}
    * Bad, because {arg b}

    Now generate the ADR only. Do not produce commentary.

    Project summary:
    ${projectSummary}
    `;

  try {
    const apiKey = process.env.API_KEY;
    if (!apiKey) throw new Error("API key missing.");

    const data = await fetchWithRetry(
      "https://api.avalai.ir/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-5.2",
          messages: [
            { role: "system", content: "You are a senior software architect." },
            { role: "user", content: prompt },
          ],
          temperature: 0.7,
        }),
      },
    );

    return data.choices?.[0]?.message?.content?.trim() || "";
  } catch (err: any) {
    console.error("ADR generation error:", err);
    vscode.window.showErrorMessage(`ADR generation failed: ${err.message}`);
    return "";
  }
}

async function extractTopDecisions(projectSummary: string): Promise<string[]> {
  const prompt = `
      You are a senior software architect.
      From the following project description, identify the
      TOP 5 most important ARCHITECTURAL decisions that should be documented.
      
      Rules:
      - Return a numbered list
      - Short titles only
      - No explanations

      Project:
      ${projectSummary}
    `;

  try {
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
          max_tokens: 512,
        }),
      },
    );

    const text = data.choices?.[0]?.message?.content ?? "";
    return text
      .split("\n")
      .map((l: string) => l.trim())
      .filter((l: string) => l.length > 0)
      .map((line: string) =>
        line
          .replace(/^\d+[\.\)]\s*/, "")
          .replace(/^[-•]\s*/, "")
          .replace(/^Decision:\s*/i, "")
          .trim(),
      )
      .slice(0, 5);
  } catch (error) {
    console.error("Failed to extract decisions", error);
    return [];
  }
}

async function analyzeProject(rootPath: string): Promise<string[]> {
  let summaries: string[] = [];
  const ignoreFolders = [
    "node_modules",
    ".git",
    "dist",
    "out",
    "build",
    ".vscode",
  ];

  // files that define architecture
  const highPriorityFiles = [
    "package.json",
    "dockerfile",
    "docker-compose.yml",
    "tsconfig.json",
    "app.ts",
    "server.ts",
    "main.ts",
    "index.ts",
  ];

  function walk(dir: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!ignoreFolders.includes(entry.name)) {
          walk(fullPath);
        }
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        const isPriority = highPriorityFiles.includes(entry.name.toLowerCase());

        if ([".ts", ".js", ".tsx", ".json"].includes(ext) || isPriority) {
          try {
            let content = fs.readFileSync(fullPath, "utf-8");

            const limit = isPriority ? 2000 : 500;

            if (content.length > limit) {
              content =
                content.substring(0, limit) +
                `\n... (truncated, ${content.length - limit} chars remaining)`;
            }

            const relativePath = path.relative(rootPath, fullPath);
            summaries.push(`### File: ${relativePath}\n${content}`);
          } catch (e) {
            console.warn(`Could not read file ${fullPath}`);
          }
        }
      }
    }
  }

  walk(rootPath);

  return summaries.sort((a, b) => {
    const aVal = highPriorityFiles.some((f) => a.toLowerCase().includes(f))
      ? 1
      : 0;
    const bVal = highPriorityFiles.some((f) => b.toLowerCase().includes(f))
      ? 1
      : 0;
    return bVal - aVal;
  });
}

function summarizeForDecisions(chunks: string[]): string {
  return chunks.slice(0, 10).join("\n\n");
}

export function activate(context: vscode.ExtensionContext) {
  const disposable = vscode.commands.registerCommand(
    "first-extension.selectFolder",
    async () => {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || folders.length === 0) {
        vscode.window.showErrorMessage("No folder open!");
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
          try {
            progress.report({ message: "Analyzing project files..." });

            // analyze
            const analysisChunks = await analyzeProject(rootPath);
            if (analysisChunks.length === 0) {
              vscode.window.showWarningMessage(
                "No source files found to analyze.",
              );
              return;
            }

            const projectSummary = summarizeForDecisions(analysisChunks);

            progress.report({
              message: "Identifying key architectural decisions...",
            });

            // extract decisions
            const decisions = await extractTopDecisions(projectSummary);

            if (decisions.length === 0) {
              vscode.window.showWarningMessage(
                "No architectural decisions detected.",
              );
              return;
            }

            const outputDir = path.join(rootPath, "docs", "decisions");
            if (!fs.existsSync(outputDir)) {
              fs.mkdirSync(outputDir, { recursive: true });
            }

            // generate ADRs
            for (let i = 0; i < decisions.length; i++) {
              const decisionTitle = decisions[i];

              progress.report({
                message: `Generating ADR ${i + 1}/${decisions.length}: ${decisionTitle}`,
              });

              const adrMarkdown = await generateADR(
                `Decision to document: ${decisionTitle}\n\nProject context:\n${projectSummary}`,
                i,
              );

              if (!adrMarkdown) continue;

              const adrFileName = `ADR-${String(i + 1).padStart(3, "0")}.md`;
              const adrFilePath = path.join(outputDir, adrFileName);

              fs.writeFileSync(adrFilePath, adrMarkdown, "utf8");

              const uri = vscode.Uri.file(adrFilePath);
              await vscode.commands.executeCommand("markdown.showPreview", uri);

              if (i < decisions.length - 1) {
                await new Promise((resolve) => setTimeout(resolve, 4000));
              }
            }

            vscode.window.showInformationMessage(
              `ADR generation completed (${decisions.length} ADRs created).`,
            );
          } catch (error: any) {
            console.error("ADR generation workflow failed:", error);
            vscode.window.showErrorMessage(
              `ADR generation failed: ${error.message || "Unknown error"}`,
            );
          }
        },
      );
    },
  );

  context.subscriptions.push(disposable);
}

export function deactivate() {}
