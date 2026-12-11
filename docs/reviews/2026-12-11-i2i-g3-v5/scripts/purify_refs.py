import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, time
from PIL import Image

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

V2 = HOME / 'hidden_files/probe-imgs-v2'
V2.mkdir(exist_ok=True)
G1 = HOME / 'files/pilot-g1'

def compress(src, dst, width=810):
    im = Image.open(src).convert('RGB')
    im = im.resize((width, int(im.height * width / im.width)))
    im.save(dst, quality=85)
    return dst

def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(p).read_bytes()).decode()

def gen(model, refs, prompt, dest):
    if dest.exists():
        try:
            Image.open(dest).load()
            print(f'{dest.name}: already valid, skip')
            return True
        except Exception:
            dest.unlink()
    content = [{"image": b64(p)} for p in refs] + [{"text": prompt}]
    body = {"model": model,
            "input": {"messages": [{"role": "user", "content": content}]},
            "parameters": {"size": "720*1280", "n": 1, "watermark": False}}
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST',
                                 headers={'Content-Type': 'application/json',
                                          'Authorization': f'Bearer {api_key}'})
    out = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=900) as resp:
                out = json.loads(resp.read())
            break
        except urllib.error.HTTPError as e:
            print(f'{dest.name}: HTTP {e.code}', e.read()[:300])
            return False
        except Exception as e:
            print(f'{dest.name}: attempt {attempt} conn error: {type(e).__name__}')
            time.sleep(10)
    if out is None:
        print(f'{dest.name}: FAILED')
        return False
    print(f'{dest.name}: usage={out.get("usage")}')
    img_url = None
    for ch in (out.get('output') or {}).get('choices') or []:
        for part in (ch.get('message') or {}).get('content') or []:
            if part.get('type') == 'image':
                img_url = part.get('image')
    if not img_url:
        print(f'{dest.name}: NO IMAGE')
        return False
    for attempt in range(12):
        subprocess.run(['curl', '-sL', '-C', '-', '--max-time', '120', '-o', str(dest), img_url])
        try:
            Image.open(dest).load()
            print(f'{dest.name}: SAVED {dest.stat().st_size}')
            return True
        except Exception:
            pass
    print(f'{dest.name}: DOWNLOAD FAILED')
    return False

# --- compress originals ---
lw = compress(G1 / '10-linwan-makeup-round2.png', V2 / 'linwan-src.jpg')
ck = compress(G1 / '11-chenkai-makeup-round2.png', V2 / 'chenkai-src.jpg')
# --- flip the mirrored cafe anchor (zero-cost local op) ---
cafe = Image.open(HOME / 'hidden_files/probe-imgs/ref3.jpg').transpose(Image.FLIP_LEFT_RIGHT)
cafe.save(V2 / 'ref-cafe-flipped.jpg', quality=88)
print('ref-cafe-flipped.jpg saved')

# --- purify character refs on the PRO pool (separate 50 free) ---
gen('wan2.7-image-pro', [lw],
    "编辑这张照片：把背景替换为干净的浅灰色纯色背景，移除她肩上的米白色包带，移除画面里桌面上的咖啡杯。"
    "人物本人的长相、发型、表情和米白色高领针织衫必须保持完全不变，半身人像构图不变。真人写实照片。",
    V2 / 'ref-linwan-clean.png')
gen('wan2.7-image-pro', [ck],
    "编辑这张照片：把背景替换为干净的浅灰色纯色背景。"
    "人物本人的长相、发型、表情、深灰色西装外套和蓝色牛仔衬衫必须保持完全不变，半身人像构图不变。真人写实照片。",
    V2 / 'ref-chenkai-clean.png')
print('DONE')
