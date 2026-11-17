# infra/terraform — AASS Cloud Skeleton

Skeleton for the Phase 0/1 cloud build (see `main.tf` for the full topology
TODO list). The scaffold itself runs locally with `docker-compose.yml` at the
repo root — no cloud account needed.

## Why ap-southeast-1

Philippine data residency expectations under RA 10173 (docs/05 §6): primary
region `ap-southeast-1` (Singapore), with the DR plan in docs/05 §16.

## Before any real apply

1. Create remote state: S3 bucket + DynamoDB lock table; add a `backend "s3"` block.
2. Populate `terraform.tfvars` (environment, region).
3. `terraform init && terraform plan` — review before `apply`.
