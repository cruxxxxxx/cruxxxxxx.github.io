# ── abuse protection ─────────────────────────────────────
# The signup API is public and every signup sends an email, so a script
# could make SES mail thousands of strangers: spam to them, a hit to the SES
# sending reputation, a bill for us. Turnstile stops scripts at the form;
# the budget is the alarm if anything gets through anyway.
#
# (No reserved concurrency on the API: the account's whole Lambda limit is
# 10, and AWS keeps all 10 unreserved. That limit already caps it.)

# Cloudflare's CAPTCHA replacement: usually invisible, a checkbox only when
# a visitor looks like a bot. The site key is public (the form uses it);
# the secret stays in the API Lambda, which checks every signup's token.
resource "cloudflare_turnstile_widget" "newsletter" {
  account_id = var.cloudflare_account_id
  name       = "hypnotize.works newsletter"
  domains    = [var.domain, "localhost"]
  mode       = "managed"
}

resource "aws_budgets_budget" "monthly" {
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = var.monthly_budget_usd
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # the whole account, not just this project: anything running away counts
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}
