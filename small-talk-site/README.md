# Small talk as a website

A complete small chat site. The server is there in six languages, and all of them show the same [page](page).

They listen at `127.0.0.1` on `PORT`. They treat every user as the same person. The page needs only these requests:

| | |
| --- | --- |
| `GET /api/me` | `{"linked": true, "status": {…}}`: the last `status` of the person's computer while it is connected, otherwise `null` |
| `POST /api/link` | `{"code", "site", "open"}`: a new code, the WebSocket address of the site, and the address that opens AnyOwl (`anyowl://link?…`) |
| `POST /api/ask` | `{"id", "text", "after"}` returns one event per line, as AnyOwl sends them (`application/x-ndjson`) |
| `POST /api/soon` | `{"after"}`: the user began to write. The answer then begins sooner. The page does without it, if the server does not know it. |
| `POST /api/stop` | `{"id"}` stops the question |

A phone app can use the same requests with the same server.

When the person who asked closes the page, the question is stopped. To use a sample in your own site, replace `me` with your sign-in, and replace the map of tokens with your database.
