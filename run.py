import json
import os
import socket
from http.client import HTTPConnection, HTTPException


def is_platform(host, port):
    conn = HTTPConnection(host, port, timeout=2)
    try:
        conn.request("GET", "/openapi.json")
        response = conn.getresponse()
        if response.status != 200:
            return False
        spec = json.loads(response.read(1024 * 1024))
        return spec["info"]["title"] == "云导播 · 小程序接口测试" and "/api/catalog" in spec["paths"]
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        return False
    finally:
        conn.close()


if __name__ == "__main__":
    host = "127.0.0.1"
    try:
        port = int(os.getenv("MINI_PORT", "8001"))
        if not 1 <= port <= 65535:
            raise ValueError
    except ValueError:
        raise SystemExit("MINI_PORT 必须是 1 到 65535 之间的整数")
    with socket.socket() as probe:
        probe.settimeout(1)
        occupied = probe.connect_ex((host, port)) == 0
    if occupied:
        if is_platform(host, port):
            print(f"小程序接口测试平台已在运行，请直接打开 http://{host}:{port}")
            raise SystemExit(0)
        raise SystemExit(f"端口 {port} 已被占用，未能确认是本平台。可设置 MINI_PORT 更换端口。")

    import uvicorn

    uvicorn.run("app.main:app", host=host, port=port, reload=False)
