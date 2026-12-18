"""Prueba de integración con dispositivos simulados en Edge."""
import json
from contextlib import ExitStack
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


def verificar(page):
    for i, modo in enumerate([0] * 6 + [1, 2, 3]):
        page.select_option("#mode", index=modo)
        page.click("#start")
        page.wait_for_function("!busy", timeout=15000)
        assert page.evaluate("!!pending()"), page.inner_text("#status")
        assert page.is_disabled("#start")
        assert page.evaluate("!!pending().features.audio") == (modo != 2)
        if modo:
            assert page.evaluate("faces.includes(pending().guess)")
        if modo == 1:
            prediccion = page.inner_text("#prediction")
            page.reload()
            page.wait_for_selector("#faces button")
            assert prediccion == page.inner_text("#prediction")
        if modo == 3:
            page.click("#empty")
        else:
            page.locator("#faces button").nth(i % 6).click()
        page.wait_for_function("!busy")

    assert page.inner_text("#score").startswith("1 de 10")
    with page.expect_download() as archivo:
        page.click("#exportData")
    filas = json.loads(archivo.value.path().read_text(encoding="utf8"))
    assert len(filas) == 9
    assert all(f["recorded"] <= f["finished"] for f in filas)
    assert "audio" not in filas[7]["features"]
    assert filas[8]["hit"] is None
    assert filas[6]["hit"] == (filas[6]["guess"] == filas[6]["actual"])
    print("Flujo completo verificado con 9 grabaciones simuladas.")


if __name__ == "__main__":
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).parent / "web"))
    with ExitStack() as stack:
        server = stack.enter_context(ThreadingHTTPServer(("127.0.0.1", 0), handler))
        p = stack.enter_context(sync_playwright())
        thread = Thread(target=server.serve_forever)
        thread.start()
        stack.callback(thread.join)
        stack.callback(server.shutdown)
        browser = p.chromium.launch(channel="msedge", args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"
        ])
        page = browser.new_page()
        page.goto(f"http://127.0.0.1:{server.server_port}")
        verificar(page)
        browser.close()
