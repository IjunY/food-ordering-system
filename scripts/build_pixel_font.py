"""Cuts the pixel font of the student pages (Cubic 11) into two small web fonts.

    uv run --no-project --with fonttools --with brotli \\
        python scripts/build_pixel_font.py <path to Cubic_11.ttf>

The whole font is 2.8 MB. Browsers get:

- cubic-11-core.woff2: every character in the app's own texts and in the seeded menu;
  used on every student page
- cubic-11-more.woff2: the other common Traditional Chinese characters (Big5 level 1);
  loaded only by a page that uses one, e.g. a dish a vendor added

Run it again only to move new characters into the first file: a character missing there
still shows, it just takes the second download. The font comes from
https://github.com/ACh-K/Cubic-11 (free licence, see frontend/fonts/LICENSE.txt).
"""

import json
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = ROOT / "frontend" / "fonts"
CSS = ROOT / "frontend" / "css" / "student.css"


def app_text() -> set[str]:
    menu = json.loads((ROOT / "scripts/nthu_menu.json").read_text(encoding="utf-8"))
    names = [
        text
        for row in (*menu["vendors"], *menu["items"])
        for key, text in row.items()
        if key.startswith(("name_", "item_name_", "category_"))
    ]
    for file in (ROOT / "frontend/i18n").glob("*.json"):
        names += json.loads(file.read_text(encoding="utf-8")).values()
    return set("".join(names)) | {chr(c) for c in range(0x20, 0x7F)}


def big5_level_1() -> set[str]:
    codes = (
        bytes([high, low])
        for high in range(0xA4, 0xC7)
        for low in (*range(0x40, 0x7F), *range(0xA1, 0xFF))
    )
    chars = {code.decode("big5", "ignore") for code in codes}
    return {c for c in chars if len(c) == 1}


def ranges(chars: set[str]) -> str:
    """The characters as a CSS unicode-range."""
    out: list[list[int]] = []
    for code in sorted(map(ord, chars)):
        if out and code == out[-1][1] + 1:
            out[-1][1] = code
        else:
            out.append([code, code])
    return ",".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in out)


def write(source: str, name: str, chars: set[str]) -> None:
    options = subset.Options(flavor="woff2", layout_features=[], hinting=False)
    font = subset.load_font(source, options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=[ord(c) for c in chars])
    subsetter.subset(font)
    subset.save_font(font, str(FONTS / name), options)
    print(
        f"{name}: {len(chars)} characters, {(FONTS / name).stat().st_size // 1024} KB"
    )


def main() -> None:
    source = sys.argv[1]
    has = {chr(code) for code in TTFont(source).getBestCmap()}
    core = app_text() & has
    more = (big5_level_1() & has) - core
    write(source, "cubic-11-core.woff2", core)
    write(source, "cubic-11-more.woff2", more)
    # Of two faces with the same character, browsers take the later one. So the second
    # file can claim every Chinese character, and is only loaded for those that are not
    # in the first
    faces = "".join(
        f'@font-face{{font-family:"Cubic 11";src:url("../fonts/{name}") format("woff2");'
        f"font-display:swap;unicode-range:{where}}}\n"
        for name, where in (
            ("cubic-11-more.woff2", "U+3000-30FF,U+4E00-9FFF,U+FF00-FFEF"),
            ("cubic-11-core.woff2", ranges(core)),
        )
    )
    css = CSS.read_text(encoding="utf-8")
    css = re.sub(
        r"(/\* pixel-font:start[^\n]*\n).*?(/\* pixel-font:end)",
        lambda m: m[1] + faces + m[2],
        css,
        flags=re.DOTALL,
    )
    CSS.write_text(css, encoding="utf-8")


if __name__ == "__main__":
    main()
