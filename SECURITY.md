# Security

EMT-Lite asks for an Octopus or EDF API key, or an EDF email and password, so its security is the
point of it. The page has no server. It swaps the key or password for a short-lived token at once and
does not keep either, and its Content-Security-Policy lets it connect only to the suppliers' APIs,
`api.oegb-kraken.energy` (Octopus) and `api.edfgb-kraken.energy` (EDF), and to Octopus's app API,
`api.backend.octopus.energy`, which an Octopus sign-in's token (never the key) asks for the Octoplus
events the account joined. See
[docs/design.md](docs/design.md) §2 and §4, and [docs/suppliers-design.md](docs/suppliers-design.md).

## Reporting a vulnerability

Please report privately, through GitHub's
[private vulnerability reporting](https://github.com/RGx01/EMT-lite/security/advisories/new),
not in a public issue. Include what an attacker could do and the steps to show it. **Do not
include a real API key or password, even your own:** revoke any key you have exposed, in your Octopus
account under *Personal details → API access*, and change any password you have exposed.

You will get a reply within a week. Things worth reporting:

- any way the key, the password, the token or the refresh token can reach a host other than the supplier's own above
- script injection into the page
- a header or CSP weakness on <https://emt-lite.pages.dev/>
- anything stored on the device that should not be, or that "Sign out" does not remove

## Supported versions

Only what is live at <https://emt-lite.pages.dev/> (the `main` branch).
