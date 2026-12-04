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
