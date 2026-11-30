import { isIP } from "node:net";

export const judgeOrigin = "https://hacksgiving.julius.money";
export const proxySecretHeader = "X-Judge-Proxy-Secret";
export const proxyAddressHeader = "X-Judge-Client-IP";
export const formType = "application/x-www-form-urlencoded";
export const maxFormBytes = 16_384;

export function validProxySecret(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= 32 && secret.length <= 256 && !/[^A-Za-z0-9_-]/.test(secret);
}

export function visitorAddress(value: string | null): string | undefined {
  switch (isIP(value ?? "")) {
    case 4: return value!;
    case 6: {
      if (value!.includes("%")) return undefined;
      const normalized = new URL(`http://[${value}]/`).hostname.slice(1, -1);
      const mapped = normalized.match(/^::ffff:([a-f0-9]+):([a-f0-9]+)$/);
      if (!mapped) return normalized;
      const high = parseInt(mapped[1]!, 16);
      const low = parseInt(mapped[2]!, 16);
      return [high >> 8, high & 255, low >> 8, low & 255].join(".");
    }
  }
}
