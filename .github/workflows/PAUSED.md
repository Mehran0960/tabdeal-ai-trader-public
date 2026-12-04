# Automation suspended — 2026-12-04

All GitHub Actions workflow definitions were removed from the default branch to stop scheduled and event-triggered automation while the project is transferred and reviewed.

- Source code, research records, D1/KV resources, Worker code, and Git history were preserved.
- The pre-suspension state is preserved on branch: `automation-backup/pre-suspension-2026-12-04`.
- Restore workflows only after reviewing credentials, quotas, schedules, runtime bindings, and safety gates. Restore from the backup branch or revert the suspension commit.
- This repository is paused. No scheduled polling, strategy research, Paper workflows, or account audits should be expected to run from this default branch.
