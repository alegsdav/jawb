# Security headers without a script CSP

Every response gets the headers in `next.config.ts`, but no script or style Content-Security-Policy. Next injects inline scripts, so a script CSP needs per-request nonces, and that breakage risk isn't worth it here. Framing is still blocked: `frame-ancestors 'none'`, plus `X-Frame-Options: DENY` for older browsers, stops clickjacking.
