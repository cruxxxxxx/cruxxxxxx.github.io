# Newsletter for hypnotize.works: signups in DynamoDB, mail through SES from
# newsletter@hypnotize.works, DNS records in Cloudflare. See README.md.

terraform {
  required_version = ">= 1.5"

  # Private, versioned bucket made by hand (aws s3api, see README.md), not
  # here: state can't live in a bucket this config would create.
  backend "s3" {
    bucket  = "hypnotize-terraform-state"
    key     = "newsletter.tfstate"
    region  = "us-east-2"
    encrypt = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.40"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.6"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
    local = {
      source  = "hashicorp/local"
      version = "~> 2.5"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      project = "hypnotize-newsletter"
    }
  }
}

# reads CLOUDFLARE_API_TOKEN from the environment
provider "cloudflare" {}

locals {
  name             = "hypnotize-newsletter"
  mail_from_domain = "${var.mail_from_subdomain}.${var.domain}"
}

# Signs confirm and unsubscribe links (HMAC), so the table needs no tokens.
# Lives in the Lambda environment and in the local state file.
resource "random_password" "link_secret" {
  length  = 48
  special = false
}

# ── subscribers ──────────────────────────────────────────

# one item per address: email, status (pending | confirmed | unsubscribed |
# bounced | complained), and when it last changed
resource "aws_dynamodb_table" "subscribers" {
  name         = "${local.name}-subscribers"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "email"

  attribute {
    name = "email"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

# The site reads the API address and the Turnstile site key (public) from
# here at build time.
resource "local_file" "site_config" {
  filename = "${path.module}/../../src/data/newsletter.json"
  content = "${jsonencode({
    endpoint         = trimsuffix(aws_lambda_function_url.api.function_url, "/")
    turnstileSiteKey = cloudflare_turnstile_widget.newsletter.id
  })}\n"
}
