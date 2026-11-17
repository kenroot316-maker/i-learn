variable "aws_region" {
  description = "Primary AWS region — ap-southeast-1 (Singapore) for Philippine data residency under RA 10173 (docs/04 §9, docs/05 §6)."
  type        = string
  default     = "ap-southeast-1"
}

variable "environment" {
  description = "Deployment environment name (dev / staging / prod)."
  type        = string
  default     = "dev"
}

variable "project" {
  description = "Project tag applied to all resources."
  type        = string
  default     = "aass"
}
