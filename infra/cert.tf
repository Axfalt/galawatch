# HTTPS certificate for CloudFront, covering domain_name and redirect_domain_names. The validation CNAMEs of the
# names in the Route 53 zone are created in dns.tf; the others (see the cert_validation_records output) are added
# by hand at their DNS provider.
resource "aws_acm_certificate" "site" {
  provider                  = aws.us_east_1
  domain_name               = var.domain_name
  subject_alternative_names = var.redirect_domain_names
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# Waits until the certificate is issued, i.e. until every validation CNAME is visible.
resource "aws_acm_certificate_validation" "site" {
  provider        = aws.us_east_1
  certificate_arn = aws_acm_certificate.site.arn
  depends_on      = [aws_route53_record.cert_validation]

  timeouts {
    create = "2h"
  }
}
