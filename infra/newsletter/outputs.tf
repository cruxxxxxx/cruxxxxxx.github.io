output "api_url" {
  description = "Signup API (also written to src/data/newsletter.json)"
  value       = aws_lambda_function_url.api.function_url
}

output "worker_function" {
  description = "Invoked by bin/newsletter.mjs to send an issue"
  value       = aws_lambda_function.worker.function_name
}

output "table" {
  value = aws_dynamodb_table.subscribers.name
}
