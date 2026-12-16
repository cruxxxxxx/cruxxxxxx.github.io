# Cloudflare settings for hypnotize.works that aren't part of any one
# feature: firewall rules. See README.md.

terraform {
  required_version = ">= 1.5"

  # same hand-made bucket as infra/newsletter, its own key
  backend "s3" {
    bucket  = "hypnotize-terraform-state"
    key     = "cloudflare.tfstate"
    region  = "us-east-2"
    encrypt = true
  }

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.40"
    }
  }
}

# reads CLOUDFLARE_API_TOKEN from the environment
provider "cloudflare" {}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID of hypnotize.works (dashboard → the domain → Overview, right column)"
  type        = string
}

# The site is static files on GitHub Pages, so none of these exist and every
# one of them 404s anyway. Scanners ask for them by the hundred a day; this
# turns them away at Cloudflare instead, so they never reach GitHub and drop
# out of the traffic numbers.
#
# The zone's custom firewall rules are one ruleset: this file owns all of
# them, and a rule added in the dashboard is overwritten on the next apply.
resource "cloudflare_ruleset" "firewall" {
  zone_id     = var.cloudflare_zone_id
  name        = "hypnotize.works firewall"
  description = "Custom rules, managed by infra/cloudflare"
  kind        = "zone"
  phase       = "http_request_firewall_custom"

  rules {
    description = "Block scanner probes"
    action      = "block"
    enabled     = true
    expression = join(" or ", [
      # hidden files and folders: /.env, /.git/config, /api/.env, /.ssh/…
      "(http.request.uri.path contains \"/.\" and not starts_with(http.request.uri.path, \"/.well-known/\"))",
      # WordPress, which this site has never been
      "http.request.uri.path contains \"/wp-\"",
      # source and server code, backups, databases, logs, config and keys:
      # nothing the site serves (html, js, css, images, video, audio, fonts,
      # xml, txt, json, md)
      "http.request.uri.path.extension in {${join(" ", formatlist("\"%s\"", local.blocked_extensions))}}",
    ])
  }
}

locals {
  blocked_extensions = [
    "php", "asp", "aspx", "axd", "jsp", "cgi",
    "py", "rb", "sh", "ts",
    "sql", "sqlite", "db", "bak", "backup", "old", "orig", "swp",
    "zip", "gz", "tar", "rar", "7z",
    "env", "ini", "conf", "config", "properties", "toml", "yml", "yaml",
    "tfstate", "tfvars", "log",
    "pem", "key", "netrc",
  ]
}
