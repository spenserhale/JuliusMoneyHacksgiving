/**
 * The content security policy for the public pages. Cloudflare adds its Web Analytics script to every
 * HTML page on the domain. The script comes from its own host and reports to /cdn-cgi/rum on this one.
 * A page has both the header and the meta tag, and a browser enforces both, so they must agree.
 */
export function pagePolicy(formAction: "'self'" | "'none'"): string {
  return "default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self'; "
    + `connect-src 'self'; form-action ${formAction}; base-uri 'none'`;
}
