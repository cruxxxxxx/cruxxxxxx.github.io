# ── functions ────────────────────────────────────────────
# api:    public function URL; subscribe, confirm, unsubscribe
# worker: no URL; sends an issue (invoked by bin/newsletter.mjs) and handles
#         SES bounces and complaints (invoked by SNS)

data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = "${path.module}/lambda"
  output_path = "${path.module}/.build/lambda.zip"
}

locals {
  lambda_environment = {
    TABLE_NAME   = aws_dynamodb_table.subscribers.name
    LINK_SECRET  = random_password.link_secret.result
    FROM_ADDRESS = var.from_address
    REPLY_TO     = var.reply_to_address
    SITE_URL     = var.site_url
    CONFIG_SET   = aws_sesv2_configuration_set.newsletter.configuration_set_name
  }
}

resource "aws_lambda_function" "api" {
  function_name    = "${local.name}-api"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "api.handler"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  timeout          = 10
  memory_size      = 256

  environment {
    variables = merge(local.lambda_environment, {
      # checks the Turnstile token every signup carries (protection.tf)
      TURNSTILE_SECRET = cloudflare_turnstile_widget.newsletter.secret
    })
  }
}

resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "NONE"

  # Function URL answers CORS itself, so the code never sets these headers
  cors {
    allow_origins = var.allowed_origins
    allow_methods = ["POST"]
    allow_headers = ["content-type"]
    max_age       = 86400
  }
}

# Public URL: AWS needs both grants (since Oct 2025); the second only counts
# when the call comes through the URL, so nobody can invoke it directly
resource "aws_lambda_permission" "api_url_public" {
  statement_id           = "AllowPublicFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.api.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "api_url_invoke" {
  statement_id             = "AllowInvokeThroughFunctionUrl"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.api.function_name
  principal                = "*"
  invoked_via_function_url = true
}

resource "aws_lambda_function" "worker" {
  function_name    = "${local.name}-worker"
  role             = aws_iam_role.worker.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "worker.handler"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  # one issue goes out in a single invocation, paced to the SES send rate
  timeout     = 900
  memory_size = 256

  environment {
    variables = merge(local.lambda_environment, {
      # one-click unsubscribe (List-Unsubscribe-Post) must POST somewhere live
      API_URL = trimsuffix(aws_lambda_function_url.api.function_url, "/")
    })
  }
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${aws_lambda_function.api.function_name}"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_group" "worker" {
  name              = "/aws/lambda/${aws_lambda_function.worker.function_name}"
  retention_in_days = 30
}

# ── permissions ──────────────────────────────────────────

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

locals {
  send_email_resources = [
    aws_sesv2_email_identity.domain.arn,
    aws_sesv2_configuration_set.newsletter.arn,
  ]
}

resource "aws_iam_role" "api" {
  name               = "${local.name}-api"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "api_logs" {
  role       = aws_iam_role.api.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "api" {
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.subscribers.arn
      },
      {
        Effect   = "Allow"
        Action   = "ses:SendEmail"
        Resource = local.send_email_resources
      },
    ]
  })
}

resource "aws_iam_role" "worker" {
  name               = "${local.name}-worker"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "worker_logs" {
  role       = aws_iam_role.worker.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "worker" {
  role = aws_iam_role.worker.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["dynamodb:Scan", "dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.subscribers.arn
      },
      {
        Effect   = "Allow"
        Action   = "ses:SendEmail"
        Resource = local.send_email_resources
      },
      {
        Effect   = "Allow"
        Action   = "ses:GetAccount"
        Resource = "*"
      },
    ]
  })
}
