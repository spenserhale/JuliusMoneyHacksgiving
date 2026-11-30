const clouds = {
  ollama: { base_api_url: "https://ollama.com", description: "Julius Money Ollama Cloud" },
  typesafe: { base_api_url: "https://api.typesafe.ai", description: "Julius Money TypeSafe" },
} as const;

export function cloudConnector(kind: "ollama" | "typesafe", sprite: string, token: string): {
  name: string;
  base_api_url: string;
  access_token: string;
  auth_method: "header";
  auth_header_prefix: "Bearer";
  description: string;
  access_policy: { name_prefix: string };
} {
  return {
    name: `${kind}-${sprite}`,
    base_api_url: clouds[kind].base_api_url,
    access_token: token,
    auth_method: "header",
    auth_header_prefix: "Bearer",
    description: clouds[kind].description,
    access_policy: { name_prefix: sprite },
  };
}
