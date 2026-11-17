terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# ---------------------------------------------------------------------------
# P0 TODO — production topology per docs/04 §9 (this file is a skeleton; the
# scaffold runs locally via docker-compose.yml at the repo root):
#
#   1. Networking:  VPC (2 AZ, public+private subnets), endpoints
#   2. Data:        RDS PostgreSQL 16 (Multi-AZ, encryption via KMS, private),
#                   ElastiCache Redis, S3 bucket for documents (versioned)
#   3. Compute:     ECS Fargate cluster + task definitions (api, web, workers)
#                   behind ALB + ACM certificates; or EKS per docs/04 §7
#   4. Identity:    Keycloak on ECS (realm-per-organization), or managed OIDC
#   5. Messaging:   NATS on ECS initially; MSK (Kafka) is the scale path
#   6. BI:          Metabase container on ECS reading the warehouse schema
#   7. Observability: OpenTelemetry Collector → Grafana/Loki/Tempo (or
#                   Amazon Managed Prometheus/Grafana)
#   8. State:       remote S3 backend + DynamoDB lock before any real apply
#
# Data residency: keep everything in ap-southeast-1 (docs/05 §6, RA 10173).
# ---------------------------------------------------------------------------
