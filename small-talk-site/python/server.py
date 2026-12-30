"""A complete chat site. The answers come from the AI that each user already has. Connections are stored in a database.

    pip install starlette uvicorn websockets "anyowl @ git+https://github.com/limulidae/AnyOwl#subdirectory=clients/python"
    python server.py

Your own site needs these parts: Store, OwlSite, the route at /owl, and the four /api calls. Here every user is the same
person. Replace `me` with your own sign-in.
"""

import json
import os
import sqlite3
from pathlib import Path

import uvicorn
from starlette.applications import Starlette
from starlette.responses import FileResponse, JSONResponse, Response, StreamingResponse
from starlette.routing import Mount, Route, WebSocketRoute
from starlette.staticfiles import StaticFiles

from anyowl.site import OwlError, OwlSite

PORT = int(os.environ.get("PORT", 7794))
PAGE = Path(__file__).parent.parent / "page"


class Store:
    """Stores connections and codes in your database. It stores only digests, never the codes or tokens themselves."""

    def __init__(self, path):
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.execute("create table if not exists owl_codes (digest text primary key, link text not null)")
        self.db.execute("create table if not exists owl_tokens (digest text primary key, account text not null, link text not null)")

    async def put_code(self, digest, link):
        self.db.execute("insert into owl_codes values (?, ?)", (digest, json.dumps(link)))

    async def take_code(self, digest):  # Read and delete in one step, because a code works only once.
        row = self.db.execute("delete from owl_codes where digest = ? returning link", (digest,)).fetchone()
        return row and json.loads(row[0])

    async def put_token(self, digest, link):
        self.db.execute("insert into owl_tokens values (?, ?, ?)", (digest, link["account"], json.dumps(link)))

    async def get_token(self, digest):
        row = self.db.execute("select link from owl_tokens where digest = ?", (digest,)).fetchone()
        return row and json.loads(row[0])

    async def drop_token(self, digest):
        self.db.execute("delete from owl_tokens where digest = ?", (digest,))

    async def list_tokens(self, account):
        rows = self.db.execute("select digest, link from owl_tokens where account = ?", (account,)).fetchall()
        return [{"digest": digest, **json.loads(link)} for digest, link in rows]


owl = OwlSite(
    app="Small talk",
    about="A small chat, to show how it is done.",
    url=os.environ.get("OWL_URL", f"http://127.0.0.1:{PORT}/owl"),  # On a public site: https://your.site/owl
    store=Store(os.environ.get("DATABASE", ":memory:")),
)


def me(request):
    return "you@demo"


async def about_me(request):
    s = await owl.status(me(request))
    return JSONResponse({"linked": s["linked"], "refused": s["refused"], "status": s if s["on"] else None})


async def link(request):
    made = await owl.link(me(request))
    return JSONResponse({"code": made["code"], "site": made["site"], "open": made["open"]})


def how(q):
    return {"system": "You are a friendly partner in a small chat. Answer briefly.", **({"after": q["after"]} if q.get("after") else {"remember": True})}


async def soon(request):  # The user began to write.
    await owl.ai(me(request)).soon(**how(await request.json()))
    return Response(status_code=204)


async def ask(request):
    q = await request.json()

    async def lines():  # When the user closes the page, this ends and the question is stopped.
        try:
            async for event in owl.ai(me(request)).events(q["text"], id=q["id"], **how(q)):
                yield json.dumps(event) + "\n"
        except OwlError as e:
            yield json.dumps({"type": "error", "code": e.code, "message": e.message, "fix": e.fix}) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson")


async def stop(request):
    await owl.stop(me(request), (await request.json())["id"])
    return Response(status_code=204)


def own(handler):
    """Refuses requests that come from the pages of other sites."""

    async def f(request):
        if request.headers.get("sec-fetch-site", "same-origin") != "same-origin":
            return Response(status_code=403)
        return await handler(request)

    return f


app = Starlette(routes=[
    Route("/api/me", about_me),
    Route("/api/link", own(link), methods=["POST"]),
    Route("/api/soon", own(soon), methods=["POST"]),
    Route("/api/ask", own(ask), methods=["POST"]),
    Route("/api/stop", own(stop), methods=["POST"]),
    WebSocketRoute("/owl", owl),
    Route("/", lambda _: FileResponse(PAGE / "index.html")),
    Mount("/", StaticFiles(directory=PAGE)),
])

if __name__ == "__main__":
    print(f"http://127.0.0.1:{PORT}", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning", timeout_graceful_shutdown=5)
