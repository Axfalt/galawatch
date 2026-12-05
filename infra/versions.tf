terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
  # State lives in S3 (versioned, private, created by hand), locked with a lock file next to it.
  backend "s3" {
    bucket       = "galawatch-tfstate-619296196814"
    key          = "galawatch/terraform.tfstate"
    region       = "eu-west-3"
    encrypt      = true
    use_lockfile = true
  }
}

# Everything lives in Paris...
provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "galawatch" }
  }
}

# ...except the CloudFront certificate, which AWS requires in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = { Project = "galawatch" }
  }
}
