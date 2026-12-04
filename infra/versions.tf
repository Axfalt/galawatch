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
  # State is local (infra/terraform.tfstate, gitignored).
  # To move it to S3 later: add a backend "s3" block and run `terraform init -migrate-state`.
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
