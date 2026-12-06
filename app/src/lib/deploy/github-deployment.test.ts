// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  REPO,
  SITE_URL,
  deploymentRequest,
  statusRequest,
  summarize,
  treeProblem,
} from "@/lib/deploy/github-deployment";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

describe("constants", () => {
  it("pins the repo and site", () => {
    expect(REPO).toBe("nomedcode/HarmoniJiwa");
    expect(SITE_URL).toBe("https://harmonijiwa.faiq.codes");
  });
});

describe("treeProblem", () => {
  it("flags uncommitted changes", () => {
    expect(treeProblem(" M app/x.ts\n", SHA_A, SHA_A)).toBe(
      "Working tree has uncommitted changes. Commit them first: the deploy uploads files, not a commit.",
    );
  });

  it("flags HEAD that is not origin/main", () => {
    expect(treeProblem("", SHA_A, SHA_B)).toBe(
      `HEAD ${SHA_A.slice(0, 7)} is not origin/main ${SHA_B.slice(0, 7)}. Deploy only what is on main.`,
    );
  });

  it("reports the dirty tree first when both apply", () => {
    expect(treeProblem("?? new.ts", SHA_A, SHA_B)).toMatch(/^Working tree has uncommitted changes/);
  });

  it("returns null when clean and aligned, ignoring trailing newlines", () => {
    expect(treeProblem("\n", `${SHA_A}\n`, `${SHA_A}\r\n`)).toBeNull();
  });
});

describe("deploymentRequest", () => {
  it("builds a production deployment request for the trimmed sha", () => {
    expect(deploymentRequest(`${SHA_A}\n`)).toEqual({
      ref: SHA_A,
      environment: "Production",
      description: "AWS Amplify Gen3 production deployment",
      auto_merge: false,
      required_contexts: [],
      production_environment: true,
    });
  });
});

describe("statusRequest", () => {
  it("fails with no id when output is unparseable and exit is non-zero", () => {
    expect(statusRequest("boom", 2)).toEqual({ state: "failure", description: "Amplify deploy failed (exit 2)" });
  });

  it("errors when output is unparseable but exit is zero", () => {
    expect(statusRequest("", 0)).toEqual({
      state: "error",
      description: "Deploy finished but its output could not be read",
    });
  });

  it("treats non-object JSON as unparseable", () => {
    expect(statusRequest("null", 0).state).toBe("error");
    expect(statusRequest("[1]", 1).description).toBe("Amplify deploy failed (exit 1)");
  });

  it("fails with the id when exit is non-zero", () => {
    expect(statusRequest('{"DeploymentId":"d-1","Status":"SUCCEEDED"}', 1)).toEqual({
      state: "failure",
      description: "Amplify deploy d-1 failed (exit 1)",
    });
  });

  it("uses 'unknown' when the id is missing on failure", () => {
    expect(statusRequest("{}", 3).description).toBe("Amplify deploy unknown failed (exit 3)");
  });

  it("succeeds with the site url when SUCCEEDED", () => {
    expect(statusRequest('{"DeploymentId":"d-1","Status":"SUCCEEDED"}', 0)).toEqual({
      state: "success",
      description: "Live on AWS Amplify Gen3: d-1",
      environment_url: SITE_URL,
    });
  });

  it("is in_progress for other statuses, without environment_url", () => {
    const result = statusRequest('{"DeploymentId":"d-2","Status":"IN_PROGRESS"}', 0);
    expect(result).toEqual({ state: "in_progress", description: "Amplify deploy d-2 is IN_PROGRESS" });
    expect(result).not.toHaveProperty("environment_url");
  });

  it("falls back to UNKNOWN status and unknown id", () => {
    expect(statusRequest("{}", 0).description).toBe("Amplify deploy unknown is UNKNOWN");
  });

  it("caps descriptions at 140 characters", () => {
    const long = "x".repeat(500);
    const result = statusRequest(JSON.stringify({ DeploymentId: long, Status: "SUCCEEDED" }), 0);
    expect(result.description.length).toBeLessThanOrEqual(140);
    expect(statusRequest(JSON.stringify({ DeploymentId: long }), 1).description.length).toBeLessThanOrEqual(140);
    expect(statusRequest(JSON.stringify({ DeploymentId: long, Status: "PENDING" }), 0).description.length).toBeLessThanOrEqual(140);
  });
});

describe("summarize", () => {
  it("prefers the first alias url", () => {
    const out = JSON.stringify({
      DeploymentId: "d-1",
      Status: "SUCCEEDED",
      Aliases: [{ Url: "https://alias.example" }, { Url: "https://other.example" }],
      DomainName: "domain.example",
    });
    expect(summarize(out)).toBe("d-1 SUCCEEDED https://alias.example");
  });

  it("falls back to DomainName", () => {
    expect(summarize('{"DeploymentId":"d-1","Status":"SUCCEEDED","DomainName":"domain.example"}')).toBe(
      "d-1 SUCCEEDED domain.example",
    );
  });

  it("trims the trailing space when there is no url and uses ? placeholders", () => {
    expect(summarize('{"DeploymentId":"d-1","Status":"SUCCEEDED"}')).toBe("d-1 SUCCEEDED");
    expect(summarize("{}")).toBe("? ?");
  });

  it("handles unparseable output", () => {
    expect(summarize("not json")).toBe("(deploy output was not JSON)");
  });

  it("never leaks EnvironmentVariables", () => {
    const out = JSON.stringify({
      DeploymentId: "d-1",
      Status: "SUCCEEDED",
      DomainName: "domain.example",
      EnvironmentVariables: { AZURE_OPENAI_API_KEY: "sk-test-secret" },
    });
    const line = summarize(out);
    expect(line).not.toContain("sk-test-secret");
    expect(line).not.toContain("EnvironmentVariables");
  });
});
