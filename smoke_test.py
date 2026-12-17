"""Offline regression tests. Never contact the configured environments."""
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from app import main


def test_platform():
    with tempfile.TemporaryDirectory() as tmp, patch.object(main, "DB", Path(tmp)/"test.db"):
        client = TestClient(main.app)
        assert client.get("/").status_code == 200
        cases = client.get("/api/catalog").json()["cases"]
        assert len(cases) == 123 and len({c["group"] for c in cases}) == 18
        assert sum(c["safe"] for c in cases) == 70
        assert all(c["method"] == "GET" and "创建" not in c["name"] for c in cases if c["safe"])
        post = lambda n, **kw: client.post(f"/api/run/{n}", json=kw)
        assert post(531316631).status_code == 409
        assert post(531316632).status_code == 422
        assert post(531316632, env="prod").status_code == 409
        assert post(next(c["id"] for c in cases if c["name"] == "创建测试订单")).status_code == 409
        examples = {"array": "[1]", "object": "{}", "boolean": "true", "integer": "1", "number": "1.1", "null": "null"}

        async def fake(self, method, url, **kwargs):
            assert method == c["method"] and "{" not in url
            if c["id"] == 531316632:
                assert kwargs["headers"]["token"] == "private"
            return response

        with patch.object(httpx.AsyncClient, "request", fake):
            for c in cases:
                values = {}
                for f in c["fields"]:
                    kind = f["type"]
                    values[f["loc"]+"."+f["name"]] = examples.get(kind if isinstance(kind,str) else kind[0], "sample")
                payload = dict.fromkeys(c["keys"])
                payload.update(code=c["code"], data={"token":"private"})
                response = httpx.Response(c["status"], json=payload) if c["code"] is not None else httpx.Response(200, content=b"PK\x03\x04")
                result = post(c["id"], confirmed=True, token="private", values=values).json()
                assert result.get("ok"), (c["name"], result)
                assert "private" not in str(result["body"])
            c = main.CASES[531316632]
            response = httpx.Response(200, json={"code":401,"message":"invalid","data":None})
            assert not post(c["id"], token="private").json()["ok"]
            history = client.get("/api/runs").json()
            assert len(history) == 100 and "private" not in json.dumps(history)


if __name__ == "__main__":
    test_platform()
    print("OK: 123 offline cases, guards, assertions and history")
