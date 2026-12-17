import json
import os
import re
import sqlite3
from contextlib import closing
import time
from pathlib import Path
from typing import Literal
from urllib.parse import quote

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "mini.db"
CASES = {c["id"]: c for c in json.loads((ROOT / "app/catalog.json").read_text("utf8"))}
ENV = {"test": os.getenv("MINI_TEST_URL", "https://z.megashot.cn:9022"),
       "prod": os.getenv("MINI_PROD_URL", "https://z.megashot.cn")}
app = FastAPI(title="云导播 · 小程序接口测试")
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])


class Run(BaseModel):
    env: Literal["test", "prod"] = "test"
    values: dict[str, str] = Field(default_factory=dict)
    token: str = ""
    confirmed: bool = False


@app.get("/")
def index():
    return FileResponse(ROOT / "web/index.html")


@app.get("/scenarios.js")
def scenarios():
    return FileResponse(ROOT / "web/scenarios.js", media_type="text/javascript")


@app.get("/api/catalog")
def catalog():
    return {"cases": list(CASES.values()), "env": ENV}


def history(result=None):
    DB.parent.mkdir(exist_ok=True)
    with closing(sqlite3.connect(DB)) as conn, conn:
        conn.execute("CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, summary TEXT)")
        if result:
            summary = {k: result[k] for k in ("case", "env", "time", "ok", "ms", "status", "checks")}
            conn.execute("INSERT INTO runs(summary) VALUES (?)", (json.dumps(summary),))
            conn.execute("DELETE FROM runs WHERE id <= (SELECT MAX(id)-100 FROM runs)")
        else:
            return [json.loads(r[0]) for r in conn.execute("SELECT summary FROM runs ORDER BY id DESC")]


@app.get("/api/runs")
def runs():
    return history()


def convert(raw, kind):
    if isinstance(kind, list):
        kind = kind[0]
    if kind == "integer":
        return int(raw)
    if kind in ("array", "object", "boolean", "number", "null"):
        value = json.loads(raw)
        expected = {"array": (list,), "object": (dict,), "boolean": (bool,), "number": (float, int)}
        if kind in expected and type(value) not in expected[kind]:
            raise ValueError
        json.dumps(value, allow_nan=False)
        return value
    return raw


def prepare(c, run):
    path = c["path"]
    parts = {"query": {}, "body": {}, "header": {"Accept-Language": "zh-CN"}}
    for field in c["fields"]:
        loc, name = field["loc"], field["name"]
        raw = run.token if (loc, name) == ("header", "token") else run.values.get(f"{loc}.{name}", "")
        if not raw.strip():
            if field["required"]:
                raise HTTPException(422, f"请填写 {name}")
            continue
        try:
            value = convert(raw, field["type"])
            if loc == "path":
                if raw in (".", "..") or "/" in raw or "\\" in raw:
                    raise ValueError
                path = path.replace("{"+name+"}", quote(str(value), safe=""))
            else:
                if loc == "header" and not re.fullmatch("[!-~]+", raw):
                    raise ValueError
                if loc == "query" and name == "city_id" and raw.startswith("["):
                    name, value = "city_id[]", convert(raw, "array")
                parts[loc][name] = value
        except ValueError:
            raise HTTPException(422, f"{name} 格式错误，需要 {field['type']}")
    return ENV[run.env].rstrip("/") + path, parts


def mask(data, token):
    if isinstance(data, dict):
        return {k: "***" if re.search("token|openid|phone|password|secret|signature|auth_code|session_key", k, re.I)
                else mask(v, token) for k, v in data.items()}
    if isinstance(data, list):
        return [mask(v, token) for v in data]
    return data.replace(token, "***") if token and isinstance(data, str) else data


@app.post("/api/run/{case_id}")
async def execute(case_id: int, run: Run):
    c = CASES.get(case_id)
    if not c:
        raise HTTPException(404, "用例不存在")
    if (not c["safe"] or run.env == "prod") and not run.confirmed:
        raise HTTPException(409, "请确认执行")
    url, parts = prepare(c, run)
    start = time.monotonic()
    checks, status, body, new_token = {}, None, None, ""
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.request(c["method"], url, headers=parts["header"],
                                            params=parts["query"], json=parts["body"] or None)
        status = response.status_code
        checks[f"HTTP {c['status']}"] = status == c["status"]
        if c["code"] is None:
            checks["Excel 文件签名"] = response.content.startswith((b"PK\x03\x04", b"\xd0\xcf\x11\xe0"))
            body = f"{len(response.content)} 字节"
        else:
            try:
                body = response.json()
                json.dumps(body, allow_nan=False)
            except ValueError:
                body = "非有效 JSON 响应"
            obj = body if isinstance(body, dict) else {}
            checks[f"code = {c['code']}"] = obj.get("code") == c["code"]
            for key in c["keys"]:
                checks[f"包含 {key}"] = key in obj
            if c["path"] in ("/api/v1/login", "/api/v1/refresh-token", "/api/v1/test/generate-token"):
                data = obj.get("data")
                token = data.get("token") if isinstance(data, dict) else None
                checks["返回 token"] = isinstance(token, str) and bool(token)
                if all(checks.values()):
                    new_token = token
    except httpx.HTTPError as exc:
        checks[f"请求失败 · {type(exc).__name__}"] = False
    result = dict(case=case_id, env=run.env, time=int(time.time()), ok=all(checks.values()),
                  ms=round(1000*(time.monotonic()-start)), status=status, checks=checks,
                  body=mask(body, run.token), token=new_token)
    history(result)
    return result
