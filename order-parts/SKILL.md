---
name: mirdain-order-parts
description: Order 3D printed parts from Mirdain Systems. Use when the user wants Mirdain to print models (STL, 3MF or OBJ), wants a price estimate for printing, or asks to place a print order.
---

# Ordering parts from Mirdain

Mirdain prints parts in its farm for prototypes and production batches. You order through the
Mirdain Orders MCP server, which prices models and sends orders to Mirdain's team.

## 1. Connect the MCP server

Skip this if the `mirdain-orders` tools (`list_materials`, `create_upload`, `estimate_part`,
`submit_order`) are already available.

- URL: `https://api.mirdainsystems.com/api/v1/mcp/`
- Transport: Streamable HTTP, no authentication

Claude Code:

```bash
claude mcp add --transport http mirdain-orders https://api.mirdainsystems.com/api/v1/mcp/
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.mirdain-orders]
url = "https://api.mirdainsystems.com/api/v1/mcp/"
```

Other clients: add a Streamable HTTP MCP server with the URL above.

Newly added servers usually load in a new session. If you cannot add it or reload yourself, give the
user the command above and ask them to restart, then continue.

## 2. Order

1. `list_materials` for material IDs and colors. Current materials: PLA (`bambu-h2d-0-4-pla-standard-r1`), PETG (`bambu-h2d-0-4-petg-standard-r1`), ABS (`bambu-h2d-0-4-abs-standard-r1`), TPU (`bambu-h2d-0-4-tpu-standard-r1`), TPU 85A (`bambu-h2d-0-4-tpu-85a-standard-r1`), Prusament PCCF (`bambu-h2d-0-4-prusament-pccf-standard-r1`), Fiberon PA6-GF25 (`bambu-h2d-0-4-fiberon-pa6-gf25-standard-r1`).
2. For each model, `create_upload` with its local path, then run the returned `command` in a shell. It
   uploads the file straight to storage; do not read the file into the conversation.
3. Optionally `estimate_part` with the `upload_key`, material and quantity. Estimates take a few
   seconds. Status "review" means the team will quote that part by hand.
4. Confirm the parts, materials, colors, quantities and estimated prices with the user, and ask for
   their name and email (company, deadline and notes are optional).
5. `submit_order`. Share the returned order ID. The user receives an email receipt, and the team
   follows up by email with a final quote.

Limits: STL, 3MF or OBJ; up to 10 parts per order and 100 MB per file; quantity 1 to 999. Upload
commands expire after an hour and upload keys after 24 hours, so create a new upload if one fails.
