# Cloudflare firewall

Custom firewall rules for hypnotize.works (`main.tf`). Right now, one: block
the paths scanners probe for (`/.env`, `/.git/…`, `wp-*`, `*.php`, `*.sql`,
backups, keys). The site is static, so these always 404; blocked here they
never reach GitHub Pages.

This config owns the zone's whole custom-rules list: add rules here, not in
the dashboard, or the next apply removes them.

## Apply

```sh
cd infra/cloudflare
export CLOUDFLARE_API_TOKEN="$(security find-generic-password -s cloudflare-dns-hypnotize -w)"
# (the same token as infra/newsletter, which also needs Zone → Zone WAF → Edit)
echo 'cloudflare_zone_id = "…"' > terraform.tfvars
terraform init
terraform apply
```

State: `s3://hypnotize-terraform-state/cloudflare.tfstate`.

Check it: `curl -sI https://hypnotize.works/.env` answers 403 (Cloudflare)
instead of 404 (GitHub).
