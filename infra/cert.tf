# HTTPS certificate for CloudFront. The DNS of the domain is not on Route 53, so the
# validation CNAME (see the cert_validation_records output) is added by hand.
resource "aws_acm_certificate" "site" {
  provider          = aws.us_east_1
  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# Waits until the certificate is issued, i.e. until the CNAME is visible.
resource "aws_acm_certificate_validation" "site" {
  provider        = aws.us_east_1
  certificate_arn = aws_acm_certificate.site.arn

  timeouts {
    create = "2h"
  }
}
