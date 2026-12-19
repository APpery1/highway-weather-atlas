"""Build the Toy archive from Vite output without changing the normal web build."""

from hashlib import sha256
from html.parser import HTMLParser
from urllib.request import urlopen
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
OUTPUT = ROOT / "release" / "highway-toy.zip"
SDK_URL = "https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js"
SDK_HASH = "ea14187c000b37a8d56cbe5f978612014819325b72ba0e3729bb054e97cc1342"
SDK_FILE = ROOT / "node_modules/.cache/toy-sdk.js"
# Static formats retained by Toy, excluding source maps.
EXTENSIONS = set("""
.html .htm .css .js .json .wasm .webmanifest .txt .data .md .csv .tsv .xml .lrc .ini .pdf
.png .jpg .jpeg .gif .svg .webp .avif .ico .woff2 .woff .ttf .eot .otf
.mp3 .wav .ogg .m4a .mp4 .webm .mov .atlas .ani .part .nani .unityweb .pck .sog .bin .dat
.glb .hdr .cconb .skel .dbbin .resj .resjson .csf .mix .hva .vxl
""".split())


class PageCheck(HTMLParser):
    """Both game pages live at the archive root under /toy/<slug>/."""

    def __init__(self, page, files):
        super().__init__()
        self.page = page
        self.files = files

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key not in ("src", "href", "xlink:href") or not value:
                continue
            ref = value.strip()
            if ref.startswith(("#", "data:")):
                continue
            url = urlsplit(ref)
            path = PurePosixPath(unquote(url.path))
            if (url.scheme or url.netloc or ref.startswith("/") or ".." in path.parts
                    or path.as_posix() not in self.files):
                raise SystemExit(f"Toy: invalid or missing reference in {self.page}: {ref}")


def validate(filename):
    with ZipFile(filename) as archive:
        files = set(archive.namelist())
        if len(files) != len(archive.infolist()) or len(files) > 10_000:
            raise SystemExit("Toy: duplicate names or more than 10,000 files")
        if len(files) > 2_000:
            print("Toy: consider combining assets to keep the game under 2,000 files")
        if archive.getinfo("index.html").file_size > 1024 * 1024:
            raise SystemExit("Toy: index.html exceeds the 1 MB uncompressed entry limit")
        for page in ("index.html", "classic-2d.html"):
            parser = PageCheck(page, files)
            parser.feed(archive.read(page).decode("utf-8"))
            parser.close()
        broken = archive.testzip()
        if broken:
            raise SystemExit(f"Toy: corrupt ZIP entry: {broken}")


def toy_sdk():
    # Never depend on a CDN during play or silently ship a new SDK revision.
    if SDK_FILE.exists():
        sdk = SDK_FILE.read_bytes()
    else:
        with urlopen(SDK_URL, timeout=25) as response:
            sdk = response.read()
    if sha256(sdk).hexdigest() != SDK_HASH:
        raise SystemExit("Toy: unexpected SDK hash; verify the official SDK before updating SDK_HASH")
    if not SDK_FILE.exists():
        SDK_FILE.parent.mkdir(parents=True, exist_ok=True)
        SDK_FILE.write_bytes(sdk)
    return sdk


def package():
    for page in ("index.html", "classic-2d.html"):
        path = DIST / page
        if not path.is_file() or not path.stat().st_size:
            raise SystemExit(f"Toy: missing or empty dist/{page}; run npm run build:toy")

    # Toy does not host the personal site or guarantee directory index redirects.
    classic = (DIST / "classic-2d.html").read_text(encoding="utf-8")
    classic = classic.replace('href="../#work"', 'href="./index.html"')
    classic = classic.replace('href="./"', 'href="./index.html"')
    classic = classic.replace("返回个人网站", "返回 3D 游戏")

    index = (DIST / "index.html").read_text(encoding="utf-8")
    if any(page.count("</head>") != 1 for page in (index, classic)):
        raise SystemExit("Toy: expected a single </head> per page")
    sdk_script = '<script src="./assets/toy-sdk.js"></script>\n  </head>'
    index = index.replace("</head>", sdk_script)
    classic = classic.replace("</head>", sdk_script)
    OUTPUT.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=OUTPUT.parent) as folder:
        candidate = Path(folder) / OUTPUT.name
        with ZipFile(candidate, "w", compression=ZIP_DEFLATED) as archive:
            archive.writestr("assets/toy-sdk.js", toy_sdk())
            archive.write(ROOT / "src/platform/container.js", "assets/toy-container.js")
            archive.writestr("index.html", index)
            archive.writestr("classic-2d.html", classic)
            for asset in sorted((DIST / "assets").rglob("*")):
                name = asset.relative_to(DIST)
                if not asset.is_file() or asset.suffix.lower() == ".map":
                    continue
                if any(part.startswith(".") or part in ("src", "node_modules") for part in name.parts):
                    continue
                if asset.suffix.lower() not in EXTENSIONS or DIST not in asset.resolve().parents:
                    raise SystemExit(f"Toy: unsupported asset: {name}")
                archive.write(asset, name.as_posix())
            archive.write(ROOT / "node_modules/three/LICENSE", "assets/three-license.txt")
        validate(candidate)
        candidate.replace(OUTPUT)
    print(f"Toy ZIP: {OUTPUT.relative_to(ROOT)} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    package()
