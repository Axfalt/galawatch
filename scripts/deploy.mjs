// Uploads dist/ to the S3 bucket created by infra/ and refreshes CloudFront.
// Run after `npm run build` (the npm "deploy" script does both). Needs AWS credentials (`aws login`).
//
// Upload order matters: hashed assets first, then images, then index.html, then cleanup,
// so a visitor never gets an index.html pointing at files that are not there yet.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const fail = (msg) => { console.error('deploy: ' + msg); process.exit(1); };
if (!fs.existsSync('dist/index.html')) fail('dist/index.html not found, run `npm run build` first');

let out;
try {
  out = JSON.parse(execFileSync('terraform', ['-chdir=infra', 'output', '-json'], { encoding: 'utf8' }));
} catch {
  fail('could not read the Terraform outputs (run `terraform apply` in infra/ first)');
}
const get = (k) => out[k]?.value ?? fail(`Terraform output "${k}" missing, run \`terraform apply\` in infra/`);
const bucket = `s3://${get('bucket_name')}`;
const region = get('region');
const distribution = get('distribution_id');

const aws = (...args) => {
  console.log('> aws ' + args.join(' '));
  execFileSync('aws', [...args, '--region', region], { stdio: 'inherit' });
};

aws('s3', 'sync', 'dist/assets', `${bucket}/assets`, '--cache-control', 'public, max-age=31536000, immutable');
aws('s3', 'sync', 'dist/game', `${bucket}/game`, '--cache-control', 'public, max-age=86400');
aws('s3', 'cp', 'dist/index.html', `${bucket}/index.html`, '--cache-control', 'no-cache', '--content-type', 'text/html; charset=utf-8');
// Removes files no longer in dist/ (and uploads any other root file, e.g. a favicon).
aws('s3', 'sync', 'dist', bucket, '--delete', '--size-only');
aws('cloudfront', 'create-invalidation', '--distribution-id', distribution, '--paths', '/index.html', '--output', 'text', '--query', 'Invalidation.Status');

console.log(`deploy: done, https://${out.distribution_domain_name?.value ?? ''} (and your domain)`);
