variable "region" {
  description = "AWS region for the site bucket (Paris)."
  type        = string
  default     = "eu-west-3"
}

variable "domain_name" {
  description = "Public host name of the site."
  type        = string
  default     = "galawatch.chaton.ninja"
}

variable "budget_email" {
  description = "Address that receives the monthly cost alerts."
  type        = string
}

variable "budget_limit_usd" {
  description = "Monthly budget that triggers the alerts."
  type        = string
  default     = "1"
}
