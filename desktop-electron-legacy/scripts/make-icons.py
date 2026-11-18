"""Build a multi-size Windows .ico from the existing 512px ninja mark."""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'build' / 'icon.png'
SIZES = [(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64), (128, 128), (256, 256)]


def main() -> None:
    img = Image.open(SRC).convert('RGBA')
    width, height = img.size
    if width != height:
        side = min(width, height)
        left = (width - side) // 2
        top = (height - side) // 2
        img = img.crop((left, top, left + side, top + side))

    ico = ROOT / 'build' / 'icon.ico'
    img.save(ico, format='ICO', sizes=SIZES)
    (ROOT / 'resources' / 'icon.ico').write_bytes(ico.read_bytes())
    img.resize((256, 256), Image.Resampling.LANCZOS).save(ROOT / 'resources' / 'icon.png', format='PNG')
    print(f'Wrote {ico} ({ico.stat().st_size} bytes) and resources/icon.ico')


if __name__ == '__main__':
    main()
