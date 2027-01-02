# AnyOwl sample apps

These apps show what an app can do with AnyOwl. They must work with whatever AI the person has, including AIs that do not exist yet.

## AI/model agnostic — no exceptions

- Never hardcode an AI or model name (no "Grok Build", "Claude Code", model ids, or lists of them) in code, UI text, or fallbacks.
- Never branch on a provider/AI id (no `if id == "anthropic"`, no switch on AI names). Which AI it is must not change how the app behaves.
- Never assume effort levels, capabilities, or pricing. If AnyOwl's status does not say it, the app does not know it.
- Everything shown about an AI — its name, its models, whether it is ready, the default, and whether this app may choose it — comes from AnyOwl's status response, printed as given. The product name is defined by AnyOwl's adapter/provider, never mapped or renamed here.
- An AI is greyed out in the chooser exactly when status does not mark it choosable for this app (`choose`), for any AI alike. Do not special-case paid/key AIs by id; AnyOwl decides and says so in status.
- If a name or label looks wrong, fix it in AnyOwl (the adapter/provider definition), not with a mapping here.
