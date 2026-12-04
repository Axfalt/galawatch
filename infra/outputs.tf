output "cert_validation_records" {
  description = "Add these CNAME records at the DNS provider to validate the certificate."
  value = [for o in aws_acm_certificate.site.domain_validation_options : {
    name  = o.resource_record_name
    type  = o.resource_record_type
    value = o.resource_record_value
  }]
}

output "bucket_name" {
  value = aws_s3_bucket.site.id
}

output "region" {
  value = var.region
}

output "distribution_id" {
  value = aws_cloudfront_distribution.site.id
}

output "distribution_domain_name" {
  description = "Point a CNAME for the site's host name at this."
  value       = aws_cloudfront_distribution.site.domain_name
}

output "api_function_url" {
  description = "The Lambda's own URL (refuses calls that do not come through CloudFront)."
  value       = aws_lambda_function_url.api.function_url
}

output "api_table" {
  value = aws_dynamodb_table.api.name
}
