import sqlite3, json, base64, urllib.request, urllib.error, pathlib, subprocess, time
from PIL import Image

HOME = pathlib.Path.home() / 'workspace/goals/3d-3d-studio-capability-pipeline'
ROOT = HOME / 'files/suisui-drama-studio'
db = sqlite3.connect(ROOT / 'data/suisui.sqlite3')
api_key, base_url = db.execute("SELECT api_key, base_url FROM ai_service_configs WHERE id=2").fetchone()
url = base_url.rstrip('/') + '/api/v1/services/aigc/multimodal-generation/generation'

V2 = HOME / 'hidden_files/probe-imgs-v2'
OUT = HOME / 'files/pilot-g1'

def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(pathlib.Path(p).read_bytes()).decode()

def gen(model, refs, prompt, dest):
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
        except Exception:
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

gen('wan2.7-image',
    [V2 / 'linwan-clean.jpg', V2 / 'chenkai-clean.jpg', V2 / 'ref-cafe-flipped.jpg'],
    "图1是林晚定妆照，图2是陈恺定妆照，图3是咖啡馆空景（落地窗在画面右侧、玻璃店门在左侧、吧台在远端）。"
    "生成真人写实电影剧照，竖屏构图，斜45度双人中近景：画面下缘切在桌面高度，只取桌面以上的部分，"
    "不出现地板、不出现任何人的腿、不出现站立的人。"
    "两人都坐着：林晚坐在靠窗桌子的远端座位，陈恺坐在她正对面的近端座位，两人隔桌面对面，落地窗在两人同一侧（画面右侧）。"
    "陈恺坐着上身后仰、一只手抬起在空中随意比划，神情得意自负、正夸夸其谈；林晚坐着平静地看着他，神情淡然。"
    "林晚面前的桌面上放一只白色瓷咖啡杯配杯碟，桌面其余干净，画面里只有这一张桌子。"
    "林晚（长直黑发，米白高领针织衫、浅蓝直筒牛仔裤、米白板鞋，身上没有任何包）；"
    "陈恺（短黑发侧分，深灰西装外套、蓝色牛仔衬衫、黑色西裤、黑色皮鞋）。"
    "两人的脸必须分别与图1、图2是同一个人。午后阳光斜照进店内。",
    OUT / 'frame2-v5-master2.png')
print('DONE')
