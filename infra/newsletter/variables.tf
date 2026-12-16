variable "aws_region" {
  description = "Region for SES, Lambda and DynamoDB (the video bucket is in us-east-2 too)"
  type        = string
  default     = "us-east-2"
}

variable "domain" {
  description = "Domain the newsletter sends from"
  type        = string
  default     = "hypnotize.works"
}

variable "from_address" {
  description = "From line of every newsletter and confirmation email"
  type        = string
  default     = "hypnotize.works <newsletter@hypnotize.works>"
}

variable "reply_to_address" {
  description = "Where subscribers' replies go (an iCloud address)"
  type        = string
  default     = "newsletter@hypnotize.works"
}

variable "site_url" {
  description = "The site: its /newsletter pages confirm and unsubscribe"
  type        = string
  default     = "https://hypnotize.works"
}

variable "allowed_origins" {
  description = "Pages allowed to call the signup API from the browser"
  type        = list(string)
  default     = ["https://hypnotize.works", "http://localhost:4321"]
}

variable "mail_from_subdomain" {
  description = "Custom MAIL FROM subdomain: bounces go here, and its own SPF record leaves the root one (iCloud) untouched"
  type        = string
  default     = "bounce"
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID of the domain (dashboard → the domain → Overview, right column)"
  type        = string
}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID, for the Turnstile widget (dashboard → the domain → Overview, right column, under the zone ID)"
  type        = string
}

variable "alert_email" {
  description = "Who hears from the AWS budget when spending runs over"
  type        = string
  default     = "mike@hypnotize.works"
}

variable "monthly_budget_usd" {
  description = "Monthly AWS spend (whole account) that sets off an alert email"
  type        = string
  default     = "10"
}
