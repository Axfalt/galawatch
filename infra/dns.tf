# The domain is registered at OVH, but its DNS is delegated to this Route 53 zone (set the zone's name_servers
# output as the domain's DNS servers at OVH). Route 53 is needed because the apex cannot be a CNAME: an alias
# record points it at CloudFront instead. About $0.50/month; alias queries to CloudFront are free.
resource "aws_route53_zone" "site" {
  name = var.domain_name
}

locals {
  site_hosts = concat([var.domain_name], var.redirect_domain_names)
  # the host names whose records live in the zone (the apex and its subdomains)
  zone_hosts = [for d in local.site_hosts : d if d == var.domain_name || endswith(d, ".${var.domain_name}")]
}

resource "aws_route53_record" "cert_validation" {
  for_each = {
    for o in aws_acm_certificate.site.domain_validation_options : o.domain_name => o
    if contains(local.zone_hosts, o.domain_name)
  }
  zone_id         = aws_route53_zone.site.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

# gala.watch and www.gala.watch -> CloudFront, in IPv4 and IPv6
resource "aws_route53_record" "site" {
  for_each = { for p in setproduct(local.zone_hosts, ["A", "AAAA"]) : "${p[0]} ${p[1]}" => p }
  zone_id  = aws_route53_zone.site.zone_id
  name     = each.value[0]
  type     = each.value[1]

  alias {
    name                   = aws_cloudfront_distribution.site.domain_name
    zone_id                = aws_cloudfront_distribution.site.hosted_zone_id
    evaluate_target_health = false
  }
}

# Every host other than domain_name gets a 301 to it, so the session cookie and the MyHordes login live on one
# host. Only the site pages: /api/* is left alone. The query string is dropped.
resource "aws_cloudfront_function" "canonical_host" {
  name    = "galawatch-canonical-host"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-EOT
    function handler(event) {
      var request = event.request;
      var host = request.headers.host ? request.headers.host.value : '';
      if (host === ${jsonencode(var.domain_name)}) return request;
      return {
        statusCode: 301,
        statusDescription: 'Moved Permanently',
        headers: { location: { value: 'https://' + ${jsonencode(var.domain_name)} + request.uri } },
      };
    }
  EOT
}
