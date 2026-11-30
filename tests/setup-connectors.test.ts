import { expect, test } from "bun:test";
import { cloudConnector } from "../src/setup-connectors";

test("ollama cloud connector names the sprite and points at ollama.com", () => {
  expect(cloudConnector("ollama", "julius-demo", "sk-test")).toEqual({
    name: "ollama-julius-demo",
    base_api_url: "https://ollama.com",
    access_token: "sk-test",
    auth_method: "header",
    auth_header_prefix: "Bearer",
    description: "Julius Money Ollama Cloud",
    access_policy: { name_prefix: "julius-demo" },
  });
});

test("typesafe cloud connector names the sprite and points at api.typesafe.ai", () => {
  expect(cloudConnector("typesafe", "julius-demo", "ts-test")).toEqual({
    name: "typesafe-julius-demo",
    base_api_url: "https://api.typesafe.ai",
    access_token: "ts-test",
    auth_method: "header",
    auth_header_prefix: "Bearer",
    description: "Julius Money TypeSafe",
    access_policy: { name_prefix: "julius-demo" },
  });
});
