# Skill Gateway private plugin

The plugin connects to `https://skills.inhouse.works/mcp`. It reads the bearer key and Cloudflare Access token from `~/.config/skills-mcp/api_key` and `~/.config/skills-mcp/cf_access`.

Codex uses a local stdio bridge because its plugin HTTP schema does not accept the required authorization header. The bridge forwards requests to the hosted server. The legacy `.mcp.json` uses a headers helper from the installed plugin cache.

Add this repository as a Codex marketplace, install Skill Gateway, and start a new chat. The plugin duplicates the hosted `skills-inhouse` MCP entry when both are enabled.
