const pattern = /^\p{L}[\p{L}\p{M}'’. -]{0,39}$/u;

/**
 * What Julius calls the owner. It goes into a system prompt and onto pages, so it has to be a name:
 * up to 40 letters, with the spaces and punctuation names use. Undefined for anything else.
 */
export function callName(value: string | null | undefined): string | undefined {
  const name = value?.normalize("NFC").trim().replace(/ {2,}/g, " ");
  return name && pattern.test(name) ? name : undefined;
}
