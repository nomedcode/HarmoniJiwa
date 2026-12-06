/**
 * Deploys app/ to the production environment and records it as a GitHub
 * Deployment, so the repo's Production environment shows what is live.
 *
 *   cd app
 *   npm run deploy:production -- --dry-run   # checks only; posts and deploys nothing
 *   npm run deploy:production
 *
 * The deploy uploads files, not a commit, so it runs only from a clean tree at
 * origin/main: that is the one commit the record can vouch for. Needs
 * `gh auth login` and AWS credentials. A raw `aws amplifygen3 deploy` or a
 * rollback does not update GitHub.
 */
import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { existsSync } from "node:fs";
import {
  REPO,
  deploymentRequest,
  statusRequest,
  summarize,
  treeProblem,
} from "../src/lib/deploy/github-deployment";

function fail(message: string): never {
  console.error(`deploy-production: ${message}`);
  process.exit(1);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function run(command: string, args: string[], options: SpawnSyncOptions = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) fail(`${command} could not start: ${result.error.message}`);
  return { status: result.status ?? 1, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
}

function must(command: string, args: string[]): string {
  const result = run(command, args);
  if (result.status !== 0) fail(`${command} ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

function ghPost(path: string, body: object): { id?: number } {
  const result = run("gh", ["api", `repos/${REPO}/${path}`, "--method", "POST", "--input", "-"], {
    input: JSON.stringify(body),
  });
  if (result.status !== 0) throw new Error(result.stderr.trim() || `gh api ${path} exited ${result.status}`);
  return JSON.parse(result.stdout) as { id?: number };
}

function main() {
  const dryRun = process.argv.includes("--dry-run");
  // The deploy uploads the current directory; anywhere but app/ ships the wrong files.
  if (!existsSync("amplify.jsonc")) fail("run this from app/ (no amplify.jsonc here)");

  must("git", ["fetch", "--quiet", "origin", "main"]);
  const head = must("git", ["rev-parse", "HEAD"]);
  const problem = treeProblem(must("git", ["status", "--porcelain"]), head, must("git", ["rev-parse", "origin/main"]));
  if (problem) fail(problem);
  must("gh", ["auth", "status"]);

  const deployment = deploymentRequest(head);
  if (dryRun) {
    console.log(`would create a ${deployment.environment} deployment of ${deployment.ref.slice(0, 7)} on ${REPO}`);
    console.log("would run: aws amplifygen3 deploy --env production --output json");
    return;
  }

  let id: number | undefined;
  try {
    id = ghPost("deployments", deployment).id;
    if (!id) throw new Error("GitHub returned no deployment id");
    ghPost(`deployments/${id}/statuses`, { state: "in_progress", description: "Deploying to AWS Amplify Gen3" });
  } catch (error) {
    fail(`nothing deployed, GitHub record failed: ${messageOf(error)}`);
  }

  // Progress goes to the terminal (stderr); stdout is the deployment JSON, which
  // lists environment variables, so it is only ever summarized.
  const deploy = run("aws", ["amplifygen3", "deploy", "--env", "production", "--output", "json"], {
    stdio: ["inherit", "pipe", "inherit"],
  });
  console.log(summarize(deploy.stdout));

  const status = statusRequest(deploy.stdout, deploy.status);
  try {
    ghPost(`deployments/${id}/statuses`, status);
    console.log(`GitHub deployment ${id}: ${status.state}`);
  } catch (error) {
    console.error(`deploy-production: GitHub deployment ${id} still shows in_progress: ${messageOf(error)}`);
  }
  process.exit(deploy.status);
}

main();
