"""dist/ 빌드 결과를 HTML 파일 하나로 합친다 (JS·CSS 인라인).

사용법:  npm run build && python3 scripts/single.py <출력.html>
결과 파일 하나만 있으면 어디에 올려도(또는 더블클릭으로 열어도) 게임이 실행된다.
"""
import pathlib
import re
import sys

root = pathlib.Path(__file__).resolve().parent.parent
dist = root / "dist"
html = (dist / "index.html").read_text(encoding="utf-8")

js_files = list((dist / "assets").glob("index-*.js"))
css_files = list((dist / "assets").glob("index-*.css"))
assert len(js_files) == 1 and len(css_files) == 1, "dist/assets 에 index-*.js / index-*.css 가 하나씩 있어야 합니다"
js = js_files[0].read_text(encoding="utf-8").replace("</script", "<\\/script")
css = css_files[0].read_text(encoding="utf-8")

# Vite 가 넣은 외부 참조 태그 제거
html = re.sub(r'<script type="module" crossorigin src="[^"]+"></script>\s*', "", html)
html = re.sub(r'<link rel="stylesheet" crossorigin href="[^"]+">\s*', "", html)
body = re.search(r"<body>(.*)</body>", html, re.S).group(1).strip()

out = f"""<title>아스테라 연대기</title>
<style>
/* 게임은 단일 다크 테마로 고정 */
:root {{ color-scheme: dark; --bg: #0b0a09; }}
body {{ background: var(--bg); }}
{css}
</style>
{body}
<script type="module">
{js}
</script>
"""
dst = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else root / "dist" / "astera-single.html")
dst.write_text(out, encoding="utf-8")
print(f"{dst}  {dst.stat().st_size / 1024:.0f} KB")
