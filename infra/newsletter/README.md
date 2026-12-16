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
| Cloudflare Turnstile | bot check on the signup form; the API checks every token |
| AWS budget | emails `alert_email` when the account's monthly spend passes $10 |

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
export CLOUDFLARE_API_TOKEN="$(security find-generic-password -s cloudflare-dns-hypnotize -w)"
# (a Cloudflare token with Zone → DNS → Edit on hypnotize.works and
#  Account → Turnstile → Edit, kept in the Keychain)
cat > terraform.tfvars <<'VARS'
cloudflare_zone_id    = "…"
cloudflare_account_id = "…"
VARS
terraform init
terraform apply
```

Apply also writes the API address into `src/data/newsletter.json`. Commit
that file: the signup form only shows once it holds an address.

**State lives in S3**: `s3://hypnotize-terraform-state/newsletter.tfstate`
(private, versioned, encrypted). It holds the link-signing secret. The
bucket was made by hand, once, since Terraform can't keep its state in a
bucket it creates itself:

```sh
aws s3api create-bucket --bucket hypnotize-terraform-state --region us-east-2 \
  --create-bucket-configuration LocationConstraint=us-east-2 --object-ownership BucketOwnerEnforced
aws s3api put-public-access-block --bucket hypnotize-terraform-state --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-versioning --bucket hypnotize-terraform-state --versioning-configuration Status=Enabled
```

An older state is one `aws s3api list-object-versions` away if an apply
goes wrong.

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
