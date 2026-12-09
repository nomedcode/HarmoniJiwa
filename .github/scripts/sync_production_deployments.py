"""Mirror the successful Amplify production deployment in GitHub."""

import json
import os
import re
import subprocess
from time import sleep

ENVIRONMENT = "Production"
SITE_URL = "https://harmonijiwa.faiq.codes"
SYNC_TASK = "amplify-production-sync"
FAILED_STATUSES = {"FAILED", "CANCELLED", "EXPIRED"}
PENDING_GITHUB_STATUSES = {"queued", "pending", "in_progress"}


def command_json(command, *, payload=None):
    result = subprocess.run(
        command,
        input=json.dumps(payload) if payload is not None else None,
        capture_output=True,
        encoding="utf-8",
        timeout=30,
        check=False,
    )
    if result.returncode:
        raise RuntimeError(f"{command[0]} exited with code {result.returncode}")
    return json.loads(result.stdout) if result.stdout.strip() else None


def list_amplify_deployments():
    response = command_json(
        [
            "aws",
            "amplifygen3-api",
            "list-deployments-for-environment",
            "--app-name",
            "harmonijiwa",
            "--environment-name",
            "production",
            "--output",
            "json",
            "--no-cli-pager",
            "--cli-connect-timeout",
            "5",
            "--cli-read-timeout",
            "10",
        ]
    )
    return response["Deployments"]


def wait_for_deployment(sha, *, attempts=60):
    for attempt in range(attempts):
        deployments = sorted(
            list_amplify_deployments(),
            key=lambda deployment: deployment["CreatedAt"],
            reverse=True,
        )
        for index, deployment in enumerate(deployments):
            git_source = deployment.get("SourceConfig", {}).get("GitSource", {})
            if git_source.get("CommitId") != sha:
                continue
            status = deployment["Status"]
            if status in FAILED_STATUSES:
                raise RuntimeError(f"Amplify deployment for {sha[:7]}: {status}")
            if any(item["Status"] == "SUCCEEDED" for item in deployments[:index]):
                print(
                    f"Skipping {sha[:7]} because a newer Amplify deployment succeeded."
                )
                return None
            if status == "SUCCEEDED":
                return deployment["DeploymentId"]
            break
        if attempt + 1 < attempts:
            sleep(10)
    raise RuntimeError(f"Timed out waiting for Amplify to deploy {sha[:7]}")


def github(method, endpoint, *, payload=None, paginate=False):
    repo = os.environ["GITHUB_REPOSITORY"]
    command = ["gh", "api", "--method", method, f"repos/{repo}/{endpoint}"]
    if paginate:
        command.extend(["--paginate", "--slurp"])
    if payload is not None:
        command.extend(["--input", "-"])
    return command_json(command, payload=payload)


def set_status(deployment_id, state, **fields):
    response = github(
        "POST",
        f"deployments/{deployment_id}/statuses",
        payload={"state": state, "auto_inactive": False, **fields},
    )
    if response["state"] != state:
        raise RuntimeError(
            f"GitHub did not confirm {state} for deployment {deployment_id}"
        )


def latest_github_status(deployment_id):
    statuses = github("GET", f"deployments/{deployment_id}/statuses?per_page=1")
    return statuses[0] if statuses else {}


def sync_deployments(sha, amplify_id):
    pages = github(
        "GET", f"deployments?environment={ENVIRONMENT}&per_page=100", paginate=True
    )
    records = [
        entry for page in pages for entry in page if entry["environment"] == ENVIRONMENT
    ]
    current = max(
        (entry for entry in records if entry["sha"] == sha),
        key=lambda entry: entry["id"],
        default=None,
    )
    status = {}
    if current is None:
        current = github(
            "POST",
            "deployments",
            payload={
                "ref": sha,
                "environment": ENVIRONMENT,
                "task": SYNC_TASK,
                "description": "AWS Amplify Gen3 production deployment",
                "auto_merge": False,
                "required_contexts": [],
                "production_environment": True,
            },
        )
        if current["sha"] != sha or current["environment"] != ENVIRONMENT:
            raise RuntimeError(
                "GitHub created a deployment for an unexpected commit or environment"
            )
    else:
        status = latest_github_status(current["id"])

    keep_id = current["id"]
    description = f"Live on AWS Amplify Gen3: {amplify_id}"
    if status.get("state") != "success" or status.get("description") != description:
        set_status(
            keep_id, "success", description=description, environment_url=SITE_URL
        )

    for entry in records:
        old_id = entry["id"]
        if old_id == keep_id:
            continue
        if old_id > keep_id:
            print(f"Keeping newer GitHub production record {old_id}.")
            continue
        if entry["sha"] != sha and entry.get("task") != SYNC_TASK:
            previous_status = latest_github_status(old_id).get("state")
            if not previous_status or previous_status in PENDING_GITHUB_STATUSES:
                print(f"Keeping GitHub production record {old_id} while it is pending.")
                continue
        set_status(old_id, "inactive")
        github("DELETE", f"deployments/{old_id}")
        print(f"Removed old GitHub production deployment {old_id}.")
    print(f"GitHub production deployment {keep_id} records {sha[:7]}.")


def main(sha):
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Expected a full Git commit SHA")
    amplify_id = wait_for_deployment(sha)
    if amplify_id is not None:
        sync_deployments(sha, amplify_id)


if __name__ == "__main__":
    try:
        main(os.environ["GITHUB_SHA"])
    except (RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        raise SystemExit(str(error)) from None
