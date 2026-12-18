"""Prueba los modelos en el mismo motor JS que usa el navegador."""
from pathlib import Path

from playwright.sync_api import sync_playwright


def verificar_modelos(page):
    page.add_script_tag(path=str(Path(__file__).parent / "web" / "models.js"))
    samples = [
        dict(features=dict(video=[5 - i, 1], motion=[i, 1]), actual=face,
             initialFace=2 if face == 3 else None)
        for i, face in enumerate([4, 3, 3, 4, 1, 6])
    ]

    def predict(initial, rows=samples, audio=None):
        return page.evaluate(
            "([face, rows, audio]) => predictAll({video:[0,1], motion:[0,1], audio}, face, rows)",
            [initial, rows, audio],
        )

    predictions = predict(2)
    assert {k: v["guess"] for k, v in predictions.items()} == dict(A=6, B=3, C=4, D=3)
    for model in predictions.values():
        p = model["probabilities"]
        assert len(p) == 6 and min(p) > 0 and abs(sum(p) - 1) < 1e-10
        assert p[model["guess"] - 1] == max(p)
    for initial in (None, 5):
        result = predict(initial)
        assert result["D"] == dict(result["C"], usedAudio=False)
    assert predict(2, samples + [dict(actual=None)]) == predictions
    assert all(model["guess"] == 4 for model in predict(None, samples[:1]).values())
    for i, row in enumerate(samples):
        row["features"]["audio"] = [i] if i < 4 else [i, 1]
    assert predict(2, audio=[5]) == predictions
    samples[5]["features"]["audio"] = [5]
    assert predict(2) == predictions
    augmented = predict(2, audio=[5])
    assert augmented["D"]["usedAudio"]
    assert all(augmented[k] == predictions[k] for k in "ABC")
    for i, votes in enumerate([0, 0, 2, 2, 0, 1]):
        base = predictions["D"]["probabilities"][i]
        expected = (2 * base + (1 + votes) / 11) / 3
        assert abs(augmented["D"]["probabilities"][i] - expected) < 1e-10


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        verificar_modelos(browser.new_page())
        browser.close()
        print("Modelos A, B, C y D verificados")
