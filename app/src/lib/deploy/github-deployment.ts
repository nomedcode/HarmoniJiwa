export const REPO = "nomedcode/HarmoniJiwa";
export const SITE_URL = "https://harmonijiwa.faiq.codes";

/** GitHub rejects deployment status descriptions longer than this. */
const MAX_DESCRIPTION = 140;

/** Why deploying is unsafe right now, or null. */
export function treeProblem(porcelain: string, head: string, originMain: string): string | null {
  if (porcelain.trim() !== "") {
    return "Working tree has uncommitted changes. Commit them first: the deploy uploads files, not a commit.";
  }
  const h = head.trim();
  const o = originMain.trim();
  if (h !== o) return `HEAD ${h.slice(0, 7)} is not origin/main ${o.slice(0, 7)}. Deploy only what is on main.`;
  return null;
}

export interface DeploymentRequest {
  ref: string;
  environment: "Production";
  description: string;
  auto_merge: false;
  required_contexts: string[];
  production_environment: true;
}

/** Body for POST /repos/{REPO}/deployments. */
export function deploymentRequest(sha: string): DeploymentRequest {
  return {
    ref: sha.trim(),
    environment: "Production",
    description: "AWS Amplify Gen3 production deployment",
    auto_merge: false,
    required_contexts: [],
    production_environment: true,
  };
}

export interface StatusRequest {
  state: "success" | "failure" | "error" | "in_progress";
  description: string;
  environment_url?: string;
}

type DeployOutput = { DeploymentId?: string; Status?: string; DomainName?: string; Aliases?: { Url?: string }[] };

/** Parses the deploy command's JSON stdout; null when it is not a JSON object. */
function parseOutput(stdout: string): DeployOutput | null {
  try {
    const value: unknown = JSON.parse(stdout);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as DeployOutput) : null;
  } catch {
    return null;
  }
}

function cap(description: string): string {
  return description.length > MAX_DESCRIPTION ? description.slice(0, MAX_DESCRIPTION) : description;
}

/** Body for POST /repos/{REPO}/deployments/{id}/statuses, from the deploy command's result. */
export function statusRequest(stdout: string, exitCode: number): StatusRequest {
  const out = parseOutput(stdout);
  if (!out) {
    return exitCode !== 0
      ? { state: "failure", description: cap(`Amplify deploy failed (exit ${exitCode})`) }
      : { state: "error", description: "Deploy finished but its output could not be read" };
  }
  const id = out.DeploymentId ?? "unknown";
  if (exitCode !== 0) return { state: "failure", description: cap(`Amplify deploy ${id} failed (exit ${exitCode})`) };
  if (out.Status === "SUCCEEDED") {
    return { state: "success", description: cap(`Live on AWS Amplify Gen3: ${id}`), environment_url: SITE_URL };
  }
  return { state: "in_progress", description: cap(`Amplify deploy ${id} is ${out.Status ?? "UNKNOWN"}`) };
}

/** One safe line for the terminal: never includes EnvironmentVariables or anything else. */
export function summarize(stdout: string): string {
  const out = parseOutput(stdout);
  if (!out) return "(deploy output was not JSON)";
  const url = out.Aliases?.[0]?.Url ?? out.DomainName ?? "";
  return `${out.DeploymentId ?? "?"} ${out.Status ?? "?"} ${url}`.trim();
}
