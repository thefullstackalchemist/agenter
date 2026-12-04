# Security policy

Agenters runs locally and handles sensitive material (agent transcripts, commands, file paths), so we take
security reports seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Report privately through GitHub:
**Security → Report a vulnerability** on this repository (a private security advisory).

Include what you found, how to reproduce it, and the impact. We aim to acknowledge reports within a few
days and will credit you in the fix unless you prefer otherwise.

## Scope

In scope: the daemon (127.0.0.1 server, token checks, host checks), the hook script, settings changes the
installers make, redaction of secrets, the desktop app, and the CLI.
