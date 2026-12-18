"""Prueba de integración en Edge aislado. Requiere iniciar.py en el puerto 8765."""
import tarfile

from playwright.sync_api import expect, sync_playwright


def verificar_camara(page):
    page.wait_for_function("""() => {
        const video = document.querySelector('#preview')
        return video.srcObject?.getVideoTracks()[0]?.readyState === 'live'
            && video.videoWidth > 0 && !video.paused
    }""")
    expect(page.locator("#preview")).to_be_visible()
    return page.evaluate("document.querySelector('#preview').srcObject.getVideoTracks()[0].id")


def verificar_borrador(page, guardadas):
    expect(page.locator("#confirm")).to_be_enabled(timeout=15000)
    expect(page.locator("#confirm")).to_be_visible(timeout=15000)
    expect(page.locator("#retake")).to_be_visible()
    expect(page.locator("#log tr")).to_have_count(guardadas)
    assert page.evaluate("rows.length") == guardadas
    assert page.evaluate("!pending()")
    verificar_camara(page)


def probar(page):
    errores = []
    solicitudes = []
    page.on("pageerror", lambda e: errores.append(str(e)))
    page.set_default_timeout(20000)
    page.goto("http://127.0.0.1:8765/")
    pista = verificar_camara(page)
    page.select_option("#initial", "1")

    def simular_error(route):
        solicitudes.append(route.request.url)
        route.fulfill(status=422, json={"error": "simulado"})

    page.route("**/analyze", simular_error)
    page.click("#start")
    verificar_borrador(page, 0)
    assert verificar_camara(page) == pista
    page.click("#retake")
    expect(page.locator("#confirm")).to_be_hidden()
    expect(page.locator("#log tr")).to_have_count(0)
    assert verificar_camara(page) == pista

    # La segunda toma sobrevive a una recarga sin entrar en la bitácora.
    page.select_option("#initial", "1")
    page.click("#start")
    verificar_borrador(page, 0)
    page.reload()
    verificar_borrador(page, 0)
    assert not solicitudes

    page.click("#confirm")
    page.wait_for_selector("#retry:enabled")
    assert len(solicitudes) == 1
    expect(page.locator("#log tr")).to_have_count(1)
    page.reload()
    page.wait_for_selector("#retry:enabled")
    page.unroute("**/analyze")
    page.click("#retry")
    page.click("#faces button")
    page.wait_for_function("completed('training').length===1")
    verificar_camara(page)
    with page.expect_download() as download:
        page.click("#archive")
    with tarfile.open(download.value.path()) as archive:
        assert len(archive.getnames()) == 2
        nombre = next(n for n in archive.getnames() if n.startswith("tirada-"))
        clip = archive.extractfile(nombre).read()

    page.evaluate("""async () => {
        const first=rows[0]
        for(let i=1;i<4;i++) await commit({...first,id:i+1,initialFace:1,actual:1+i%6})
        render()
    }""")
    assert page.is_disabled("#mode option[value=test]")
    page.evaluate("""async () => {
        const first=rows[0]
        await commit({...first,id:5,phase:null,reviewFeatures:{motion:first.features.motion,video:first.features.video},actual:6})
        render()
    }""")
    page.reload()
    page.wait_for_function("document.querySelector('#mode').value==='test'")
    verificar_camara(page)
    page.select_option("#initial", "3")
    page.click("#start")
    verificar_borrador(page, 5)
    assert not page.inner_text("#prediction")
    page.click("#confirm")
    page.wait_for_selector("#faces button:enabled")
    assert page.inner_text("#prediction").startswith("D")
    page.reload()
    page.wait_for_selector("#faces button:enabled")
    assert page.evaluate("Object.keys(rows.at(-1).predictions).length") == 4
    page.click("#faces button")
    page.wait_for_function("completed('test').length===1")
    assert page.evaluate("rows.at(-1).sampleIds.length===5 && !rows.at(-1).predictions.D.usedAudio")

    page.select_option("#mode", "training")
    page.select_option("#initial", "1")
    page.set_input_files("#upload", {
        "name": nombre,
        "mimeType": "video/webm" if nombre.endswith(".webm") else "video/mp4",
        "buffer": clip,
    })
    verificar_borrador(page, 6)
    page.click("#confirm")
    page.click("#faces button")
    page.wait_for_function("calibration().length===6")
    assert page.evaluate("rows[5].sampleIds.length===5")
    original = page.evaluate("JSON.stringify(rows[5].predictions)")
    page.click("#promote")
    page.wait_for_function("calibration().length===7")
    expect(page.locator("#promote")).to_be_disabled()
    assert page.evaluate("JSON.stringify(rows[5].predictions)") == original
    assert page.evaluate("completed('test').length===1 && rows[5].sampleIds.length===5")
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.click("#resetSession")
    expect(page.locator("#log tr")).to_have_count(7)
    page.once("dialog", lambda dialog: dialog.accept())
    page.click("#resetSession")
    page.wait_for_function("db && rows.length===0 && calibration().length===0")
    expect(page.locator("#mode option[value=test]")).to_be_disabled()
    page.select_option("#session","dado-oculto")
    page.wait_for_function("db && rows.length===7 && calibration().length===7")
    assert page.evaluate("JSON.stringify(rows[5].predictions)") == original
    assert not errores, errores
    print("OK: cámara, borradores, repetición, confirmación, recuperación, TAR, pruebas e importación")


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge", args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
        ])
        try:
            probar(browser.new_page())
        finally:
            browser.close()

