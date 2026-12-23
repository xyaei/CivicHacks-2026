import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routes import analytics, blockchain
from app.routes import chat
from app.routes import tts
from app.routes import auth, judges
from app.cache import CacheHeaders

app = FastAPI(title="JusticeHack Bail Analytics API")


class StripApiPrefix:
    """Serve every route under /api too.

    The frontend calls /api/analytics/... . Locally the Vite proxy strips /api; on Vercel
    requests arrive with it, so the same routes work either way.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            path = scope.get("path", "")
            if path == "/api" or path.startswith("/api/"):
                scope = dict(scope)
                scope["path"] = path[4:] or "/"
                scope["raw_path"] = scope["path"].encode()
        await self.app(scope, receive, send)


# CORS: allow common dev origins (Vite often uses 5173; also 3000 and 127.0.0.1)
app.add_middleware(
    CORSMiddleware,
    # On Vercel the frontend and API share one domain, so no extra origin is needed.
    # Add others (comma separated) with CORS_ORIGINS.
    allow_origins=[
        "http://localhost:3000",
        "http://localhost:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:5173",
        *[o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()],
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Existing analytics routes
app.include_router(analytics.router)
app.include_router(blockchain.router)

# Chat and TTS
app.include_router(chat.router)
app.include_router(tts.router)

# Judge accounts and judge lookup
app.include_router(auth.router)
app.include_router(judges.router)

@app.get("/")
def root():
    return {"message": "Welcome to the Bail Analytics API. Use /analytics/* endpoints."}

# Public data answers may be kept by Vercel's CDN for a while (see app/cache.py).
app.add_middleware(CacheHeaders)

# Added last so it runs first, before routing and CORS.
app.add_middleware(StripApiPrefix)
