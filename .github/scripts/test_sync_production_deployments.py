import json
import os
import subprocess
import unittest
from unittest.mock import patch

import sync_production_deployments as sync

CURRENT_SHA = "a" * 40
OLD_SHA = "b" * 40
SUCCESS_STATUS = {
    "state": "success",
    "description": "Live on AWS Amplify Gen3: 4t1rlba9bq",
}


def amplify_deployment(sha, status, created_at=1):
    return {
        "DeploymentId": "4t1rlba9bq",
        "Status": status,
        "CreatedAt": created_at,
        "SourceConfig": {"GitSource": {"CommitId": sha}},
    }


def github_deployment(deployment_id, sha, environment="Production"):
    return {"id": deployment_id, "sha": sha, "environment": environment}


class WaitForDeploymentTests(unittest.TestCase):
    @patch.object(sync, "sleep")
    @patch.object(sync, "list_amplify_deployments")
    def test_waits_for_the_exact_commit(self, list_deployments, sleep):
        list_deployments.side_effect = [
            [amplify_deployment(OLD_SHA, "SUCCEEDED")],
            [amplify_deployment(CURRENT_SHA, "IN_PROGRESS", 2)],
            [amplify_deployment(CURRENT_SHA, "SUCCEEDED", 2)],
        ]

        self.assertEqual(sync.wait_for_deployment(CURRENT_SHA), "4t1rlba9bq")
        self.assertEqual(sleep.call_count, 2)

    @patch.object(sync, "list_amplify_deployments")
    def test_failed_deployment_never_syncs_github(self, list_deployments):
        list_deployments.return_value = [amplify_deployment(CURRENT_SHA, "FAILED")]

        with patch.object(sync, "sync_deployments") as sync_github:
            with self.assertRaisesRegex(RuntimeError, "FAILED"):
                sync.main(CURRENT_SHA)
        sync_github.assert_not_called()

    @patch.object(sync, "list_amplify_deployments")
    def test_old_rerun_skips_when_a_newer_deployment_succeeded(self, list_deployments):
        list_deployments.return_value = [
            amplify_deployment(CURRENT_SHA, "SUCCEEDED"),
            amplify_deployment(OLD_SHA, "SUCCEEDED", 2),
        ]

        with patch.object(sync, "sync_deployments") as sync_github:
            sync.main(CURRENT_SHA)
        sync_github.assert_not_called()

    @patch.object(sync, "sleep")
    @patch.object(sync, "list_amplify_deployments", return_value=[])
    def test_times_out_without_a_matching_deployment(self, list_deployments, sleep):
        with self.assertRaisesRegex(RuntimeError, "Timed out"):
            sync.wait_for_deployment(CURRENT_SHA, attempts=2)
        sleep.assert_called_once()


class GitHubDeploymentTests(unittest.TestCase):
    @patch.object(sync, "github")
    def test_publishes_success_before_deleting_old_production_only(self, github):
        github.side_effect = [
            [
                [github_deployment(1, OLD_SHA)],
                [github_deployment(9, OLD_SHA, "Preview")],
            ],
            github_deployment(2, CURRENT_SHA),
            {"state": "success"},
            [{"state": "success"}],
            {"state": "inactive"},
            None,
        ]

        sync.sync_deployments(CURRENT_SHA, "4t1rlba9bq")

        self.assertEqual(
            [(args[0], args[1]) for args, kwargs in github.call_args_list],
            [
                ("GET", "deployments?environment=Production&per_page=100"),
                ("POST", "deployments"),
                ("POST", "deployments/2/statuses"),
                ("GET", "deployments/1/statuses?per_page=1"),
                ("POST", "deployments/1/statuses"),
                ("DELETE", "deployments/1"),
            ],
        )
        self.assertEqual(github.call_args_list[2].kwargs["payload"]["state"], "success")
        self.assertEqual(
            github.call_args_list[4].kwargs["payload"]["state"], "inactive"
        )

    @patch.object(sync, "github")
    def test_retry_keeps_current_record_and_cleans_up_duplicate(self, github):
        github.side_effect = [
            [[github_deployment(3, CURRENT_SHA), github_deployment(2, CURRENT_SHA)]],
            [SUCCESS_STATUS],
            {"state": "inactive"},
            None,
        ]

        sync.sync_deployments(CURRENT_SHA, "4t1rlba9bq")

        self.assertNotIn(
            ("POST", "deployments"), [args for args, _ in github.call_args_list]
        )
        self.assertEqual(github.call_count, 4)
        github.assert_called_with("DELETE", "deployments/2")

    @patch.object(sync, "github")
    def test_failed_success_status_preserves_old_record(self, github):
        github.side_effect = [
            [[github_deployment(1, OLD_SHA)]],
            github_deployment(2, CURRENT_SHA),
            RuntimeError("status failed"),
        ]

        with self.assertRaisesRegex(RuntimeError, "status failed"):
            sync.sync_deployments(CURRENT_SHA, "4t1rlba9bq")
        self.assertEqual(github.call_count, 3)

    @patch.object(sync, "github")
    def test_existing_record_without_success_gets_the_success_status(self, github):
        github.side_effect = [
            [[github_deployment(1, CURRENT_SHA)]],
            [],
            {"state": "success"},
        ]

        sync.sync_deployments(CURRENT_SHA, "4t1rlba9bq")

        self.assertEqual(github.call_count, 3)
        self.assertEqual(github.call_args.args[:2], ("POST", "deployments/1/statuses"))

    @patch.object(sync, "github")
    def test_another_deploy_in_progress_or_newer_is_preserved(self, github):
        github.side_effect = [
            [
                [
                    github_deployment(3, OLD_SHA),
                    github_deployment(2, CURRENT_SHA),
                    github_deployment(1, OLD_SHA),
                ]
            ],
            [SUCCESS_STATUS],
            [{"state": "in_progress"}],
        ]

        sync.sync_deployments(CURRENT_SHA, "4t1rlba9bq")

        self.assertEqual([args[0] for args, _ in github.call_args_list], ["GET"] * 3)

    @patch.object(sync, "github")
    def test_removes_an_unfinished_record_left_by_an_earlier_workflow(self, github):
        abandoned = {**github_deployment(1, OLD_SHA), "task": "amplify-production-sync"}
        github.side_effect = [
            [[abandoned]],
            github_deployment(2, CURRENT_SHA),
            SUCCESS_STATUS,
            {"state": "inactive"},
            None,
        ]

        sync.sync_deployments(CURRENT_SHA, "4t1rlba9bq")

        self.assertEqual(github.call_count, 5)
        self.assertEqual(
            github.call_args_list[1].kwargs["payload"]["task"], abandoned["task"]
        )
        github.assert_called_with("DELETE", "deployments/1")

    @patch.object(sync, "github")
    def test_unconfirmed_success_status_preserves_old_record(self, github):
        github.side_effect = [
            [[github_deployment(1, OLD_SHA)]],
            github_deployment(2, CURRENT_SHA),
            {"state": "pending"},
        ]

        with self.assertRaisesRegex(RuntimeError, "did not confirm success"):
            sync.sync_deployments(CURRENT_SHA, "4t1rlba9bq")
        self.assertEqual(github.call_count, 3)


class ClientTests(unittest.TestCase):
    @patch.dict(os.environ, {"GITHUB_REPOSITORY": "nomedcode/HarmoniJiwa"})
    @patch.object(sync.subprocess, "run")
    def test_github_sends_json_to_gh_via_stdin(self, run):
        run.return_value = subprocess.CompletedProcess([], 0, stdout='{"id": 2}')

        self.assertEqual(
            sync.github("POST", "deployments", payload={"ref": CURRENT_SHA}), {"id": 2}
        )
        self.assertEqual(
            json.loads(run.call_args.kwargs["input"]), {"ref": CURRENT_SHA}
        )
        self.assertIn("repos/nomedcode/HarmoniJiwa/deployments", run.call_args.args[0])

    @patch.object(sync.subprocess, "run")
    def test_amplify_reads_the_cli_deployments_field(self, run):
        deployments = [amplify_deployment(CURRENT_SHA, "SUCCEEDED")]
        run.return_value = subprocess.CompletedProcess(
            [], 0, stdout=json.dumps({"Deployments": deployments})
        )

        self.assertEqual(sync.list_amplify_deployments(), deployments)
        self.assertIn("--no-cli-pager", run.call_args.args[0])

    @patch.object(sync.subprocess, "run")
    def test_failed_cli_call_does_not_parse_output(self, run):
        run.return_value = subprocess.CompletedProcess([], 1, stdout="invalid JSON")

        with self.assertRaisesRegex(RuntimeError, "aws exited with code 1"):
            sync.list_amplify_deployments()

    @patch.object(sync, "wait_for_deployment")
    def test_invalid_commit_is_rejected_before_network_access(self, wait):
        with self.assertRaisesRegex(ValueError, "commit SHA"):
            sync.main("main")
        wait.assert_not_called()


if __name__ == "__main__":
    unittest.main()
