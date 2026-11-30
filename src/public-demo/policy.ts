/**
 * The content security policy for the public pages. Cloudflare adds its Web Analytics script to every
 * HTML page on the domain. The script comes from its own host and reports to /cdn-cgi/rum on this one.
 * A page has both the header and the meta tag, and a browser enforces both, so they must agree.
 */
export function pagePolicy(formAction: "'self'" | "'none'", styles = "'self'"): string {
  return `default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src ${styles}; img-src 'self'; `
    + `connect-src 'self'; form-action ${formAction}; base-uri 'none'`;
}

/** The app at /web carries its styles in the page. */
export const appPolicy = `${pagePolicy("'self'", "'self' 'unsafe-inline'")}; frame-ancestors 'none'`;
