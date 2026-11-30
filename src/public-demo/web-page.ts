import { demoName } from "../demo-person";
import { docsUrl, escapeHtml } from "../page";
import { pagePolicy } from "./policy";

const footer = `<footer class="landing-footer wrap"><a class="brand" href="https://julius.money/">Julius Money</a><a href="${docsUrl}">Documentation <span aria-hidden="true">↗</span></a></footer>`;

function page(title: string, content: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${pagePolicy("'self'")}">
  <meta name="referrer" content="same-origin">
  <meta name="robots" content="noindex">
  <title>${title} · Julius Money</title>
  <link rel="icon" href="/favicon.png" type="image/png">
  <link rel="stylesheet" href="/demo.css">
</head>
<body>
  <header class="masthead">
    <nav class="wrap" aria-label="Julius Money">
      <a class="brand" href="/">Julius Money</a>
      <a href="/">Back to the walkthrough</a>
    </nav>
  </header>
  <main class="wrap">
${content}
  </main>
  ${footer}
</body>
</html>`;
}

/** Password page in front of a visitor's copy of the app. */
export function renderWebGate(error?: string): string {
  return page("Open the demo", `    <header class="intro">
      <div>
        <p class="kicker">Web demo</p>
        <h1>Welcome, ${demoName}.</h1>
        <p class="lede">You are trying Julius as ${demoName}, a fictional person. The shared password opens the inbox, chat, and catch-up. You get your own copy, and you can reset it inside.</p>
      </div>
      <img src="/julius.png" alt="" width="256" height="256">
    </header>
    ${error ? `<p class="web-error" role="alert">${escapeHtml(error)}</p>` : ""}
    <section id="password-hint" aria-labelledby="password-hint-title">
      <h3 id="password-hint-title">Need the password?</h3>
      <ol>
        <li>Hint: What is the name of the hackathon? One word, capital H.</li>
        <li>Or look at my x.com post for the password.</li>
      </ol>
    </section>
    <form class="web-question" method="post" action="/web/login">
      <label for="password">Demo password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" aria-describedby="password-hint" required maxlength="200">
      <button type="submit">Open the demo</button>
    </form>`);
}

/** Says why the demo cannot open right now. */
export function renderWebNotice(text: string): string {
  return page("Web demo", `    <header class="intro">
      <div>
        <p class="kicker">Web demo</p>
        <h1>Not right now.</h1>
      </div>
      <img src="/julius.png" alt="" width="256" height="256">
    </header>
    <p class="web-error" role="alert">${escapeHtml(text)} <a href="/web">Try again</a>.</p>`);
}
