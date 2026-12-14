# Newsletter infrastructure

Self-hosted email list for hypnotize.works, all in Terraform:

| Piece | What it does |
|---|---|
| DynamoDB `hypnotize-newsletter-subscribers` | one item per address, with its status |
| Lambda `hypnotize-newsletter-api` (public URL) | subscribe, confirm, unsubscribe |
| Lambda `hypnotize-newsletter-worker` | sends an issue; marks bounces and complaints |
| SES identity `hypnotize.works` | sends from newsletter@hypnotize.works with DKIM |
| SNS `hypnotize-newsletter-feedback` | SES bounces and complaints → worker |
| Cloudflare DNS | 3 DKIM CNAMEs, and MX + SPF on `bounce.hypnotize.works` |

The root MX and SPF records stay iCloud's, so replies still land in iCloud.

## Flow

1. Someone enters their address on the blog → `POST /subscribe` → saved as
   `pending`, and a confirmation email goes out.
2. The confirmation email links to `/newsletter/confirm/?e=…&t=…` on the
   site, and that page calls `POST /confirm` → `confirmed`.
3. `site newsletter send newsletters/x.md` → the worker mails every
   `confirmed` address, each with its own unsubscribe link and one-click
   `List-Unsubscribe` header.
4. Unsubscribe link → `/newsletter/unsubscribe/` → `unsubscribed`. A
   permanent bounce or a spam complaint → `bounced` / `complained`. Nobody
   in those states is mailed again.

Links are signed with an HMAC (`random_password.link_secret`), so the table
stores no tokens.

## Apply

```sh
cd infra/newsletter
export CLOUDFLARE_API_TOKEN=…   # token with Zone → DNS → Edit on hypnotize.works
echo 'cloudflare_zone_id = "…"' > terraform.tfvars
terraform init
terraform apply
```

Apply also writes the API address into `src/data/newsletter.json`. Commit
that file: the signup form only shows once it holds an address.

**State is local** (`terraform.tfstate`, gitignored). It holds the
link-signing secret, so back it up. If you lose it, the resources are still
there, but Terraform no longer knows about them.

## SES sandbox

New SES accounts can only send to verified addresses. Any address at
hypnotize.works counts as verified, so testing to `mike@hypnotize.works`
works straight away. To mail real subscribers, request production access
once (AWS reviews it, usually within a day):

```sh
aws sesv2 put-account-details --region us-east-2 \
  --production-access-enabled \
  --mail-type MARKETING \
  --website-url https://hypnotize.works \
  --contact-language EN \
  --use-case-description "Opt-in newsletter for hypnotize.works ..."
```

## Sending an issue

```sh
site newsletter count
site newsletter send newsletters/2026-12-first.md --test mike@hypnotize.works
site newsletter send newsletters/2026-12-first.md
```
