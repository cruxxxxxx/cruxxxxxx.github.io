# ── DNS (Cloudflare) ─────────────────────────────────────
# Only additions: the root MX/SPF records stay iCloud's.

# Easy DKIM: three CNAMEs to SES's signing keys
resource "cloudflare_record" "dkim" {
  count = 3

  zone_id = var.cloudflare_zone_id
  name    = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}._domainkey"
  type    = "CNAME"
  content = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"
  proxied = false
  ttl     = 1
  comment = "SES DKIM (newsletter, terraform)"
}

# Custom MAIL FROM: bounces come back to SES through this subdomain
resource "cloudflare_record" "mail_from_mx" {
  zone_id  = var.cloudflare_zone_id
  name     = var.mail_from_subdomain
  type     = "MX"
  content  = "feedback-smtp.${var.aws_region}.amazonses.com"
  priority = 10
  ttl      = 1
  comment  = "SES MAIL FROM (newsletter, terraform)"
}

resource "cloudflare_record" "mail_from_spf" {
  zone_id = var.cloudflare_zone_id
  name    = var.mail_from_subdomain
  type    = "TXT"
  content = "\"v=spf1 include:amazonses.com ~all\""
  ttl     = 1
  comment = "SES MAIL FROM (newsletter, terraform)"
}
